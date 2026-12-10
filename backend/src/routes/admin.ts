import { Router } from 'express';
import mongoose, { Types } from 'mongoose';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { AppError, logger } from '../middleware/error.js';
import { deleteOlderSessions, SessionModel } from '../models/Session.js';
import { TransactionModel } from '../models/Transaction.js';
import { emailPasswordResetFields, UserModel } from '../models/User.js';
import { readPrivateImage } from '../services/storageService.js';
import { randomToken } from '../utils/crypto.js';
import { hashPassword } from '../utils/password.js';

const pageNumber = z.coerce.number().int().min(1).max(1_000_000).default(1);
const userSearch = z.object({ q: z.string().trim().max(100).default(''), page: pageNumber });
const expenseSearch = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  page: pageNumber,
}).refine(({ from, to }) => !from || !to || from <= to, { message: 'Ngày kết thúc phải từ ngày bắt đầu trở đi.' });
const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const confirmPasswordReset = z.object({ confirm: z.literal(true) });
const temporaryPasswordLifetimeMs = 24 * 60 * 60 * 1000;
const userPageSize = 20;
const expensePageSize = 30;
const visibleAccounts = { status: { $ne: 'deleted' } };
const withReceipt = { $or: [{ imageKey: { $gt: '' } }, { externalImageUrl: /^https?:\/\//i }] };

type UserIdentity = { _id: Types.ObjectId; name: string; email: string };
type ExpenseSummary = { currency: string; count: number; spentMinor: number };

function publicIdentity({ _id, name, email }: UserIdentity) {
  return { id: String(_id), name, email };
}

export const adminRouter = Router();
adminRouter.use((_request, response, next) => { response.set('Cache-Control', 'no-store'); next(); });
adminRouter.use(requireAuth, requireAdmin);

adminRouter.get('/users', async (request, response) => {
  const { q, page } = userSearch.parse(request.query);
  const literal = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const filter = { ...visibleAccounts, ...(q && { $or: [{ name: literal }, { email: literal }] }) };
  const [users, total] = await Promise.all([
    UserModel.find(filter).select('name email').sort({ name: 1, _id: 1 })
      .skip((page - 1) * userPageSize).limit(userPageSize).lean(),
    UserModel.countDocuments(filter),
  ]);
  response.json({ users: users.map(publicIdentity), total, pageSize: userPageSize });
});

adminRouter.get('/users/:userId/expenses', async (request, response) => {
  const userId = new Types.ObjectId(objectId.parse(request.params.userId));
  const { from, to, page } = expenseSearch.parse(request.query);
  const user = await UserModel.findOne({ _id: userId, ...visibleAccounts }).select('name email role status').lean();
  if (!user) throw new AppError(404, 'Không tìm thấy người dùng', 'USER_NOT_FOUND');

  const filter = {
    userId,
    type: 'expense',
    ...((from || to) && { dateKey: { ...(from && { $gte: from }), ...(to && { $lte: to }) } }),
  };
  const [rows, summary, hasReceipt] = await Promise.all([
    TransactionModel.find(filter).select('dateKey transactionTime note categoryId amountMinor currency status source imageKey externalImageUrl')
      .sort({ dateKey: -1, transactionTime: -1, _id: -1 }).skip((page - 1) * expensePageSize).limit(expensePageSize).lean(),
    TransactionModel.aggregate<ExpenseSummary>([
      { $match: filter },
      { $group: {
        _id: { $ifNull: ['$currency', 'VND'] },
        count: { $sum: 1 },
        spentMinor: { $sum: { $cond: [{ $eq: [{ $ifNull: ['$status', 'posted'] }, 'posted'] }, '$amountMinor', 0] } },
      } },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, currency: '$_id', count: 1, spentMinor: 1 } },
    ]),
    user.role !== 'admin' && TransactionModel.exists({ userId, ...withReceipt }),
  ]);
  response.json({
    user: publicIdentity(user),
    canDelete: user.role !== 'admin' && !hasReceipt,
    canResetPassword: user.role !== 'admin' && user.status === 'active',
    expenses: rows.map(({ _id, dateKey, transactionTime, note, categoryId, amountMinor, currency, status, source, imageKey, externalImageUrl }) => ({
      id: String(_id), dateKey, transactionTime, note: note ?? '', categoryId: categoryId ?? 'other',
      amountMinor, currency: currency ?? 'VND', status: status ?? 'posted', source: source ?? 'manual',
      receipt: imageKey ? { path: `/admin/users/${userId}/expenses/${_id}/image` }
        : externalImageUrl && /^https?:\/\//i.test(externalImageUrl) ? { url: externalImageUrl } : null,
    })),
    summary,
    total: summary.reduce((total, entry) => total + entry.count, 0),
    pageSize: expensePageSize,
  });
});

adminRouter.post('/users/:userId/password-reset', async (request, response) => {
  const userId = objectId.parse(request.params.userId);
  confirmPasswordReset.parse(request.body);
  const target = await UserModel.findOne({ _id: userId, ...visibleAccounts }).select('role status sessionVersion').lean();
  if (!target) throw new AppError(404, 'Không tìm thấy người dùng', 'USER_NOT_FOUND');
  if (target.role === 'admin') throw new AppError(403, 'Thao tác này chỉ áp dụng cho tài khoản người dùng.', 'ADMIN_ACCOUNT');
  if (target.status !== 'active') throw new AppError(409, 'Tài khoản đang bị khóa.', 'ACCOUNT_LOCKED');

  const temporaryPassword = randomToken(16);
  const passwordHash = await hashPassword(temporaryPassword);
  const expiresAt = new Date(Date.now() + temporaryPasswordLifetimeMs);
  const updated = await UserModel.findOneAndUpdate({
    _id: target._id,
    role: { $ne: 'admin' },
    status: 'active',
    sessionVersion: target.sessionVersion ?? { $exists: false },
  }, {
    $set: { passwordHash, temporaryPasswordExpiresAt: expiresAt },
    $unset: emailPasswordResetFields,
    $inc: { sessionVersion: 1 },
  }, { new: true }).select('sessionVersion').lean();
  if (!updated) throw new AppError(409, 'Tài khoản vừa thay đổi. Vui lòng thử lại.', 'ACCOUNT_CHANGED');

  const audit = { adminId: request.user!.id, targetUserId: userId };
  logger.info(audit, 'admin issued a temporary password');
  await deleteOlderSessions(updated._id, updated.sessionVersion).catch(() => logger.warn(audit, 'could not remove revoked sessions'));
  response.json({ temporaryPassword, expiresAt });
});

adminRouter.delete('/users/:userId', async (request, response) => {
  const userId = objectId.parse(request.params.userId);
  await mongoose.connection.transaction(async session => {
    const user = await UserModel.findById(userId).select('role status').session(session).lean();
    if (!user) throw new AppError(404, 'Không tìm thấy người dùng', 'USER_NOT_FOUND');
    if (user.role === 'admin') throw new AppError(403, 'Không thể xóa tài khoản quản trị viên.', 'ADMIN_ACCOUNT');
    if (user.status === 'deleted') return;
    if (await TransactionModel.exists({ userId, ...withReceipt }).session(session)) {
      throw new AppError(409, 'Tài khoản đã có ảnh bill.', 'ACCOUNT_HAS_RECEIPTS');
    }
    await UserModel.updateOne({ _id: userId }, { $set: { status: 'deleted' } }, { session });
    await SessionModel.deleteMany({ userId }, { session });
  });
  response.status(204).send();
});

adminRouter.get('/users/:userId/expenses/:expenseId/image', async (request, response) => {
  const userId = objectId.parse(request.params.userId);
  const expenseId = objectId.parse(request.params.expenseId);
  const expense = await TransactionModel.findOne({ _id: expenseId, userId, type: 'expense' })
    .select('imageKey imageMimeType').lean();
  if (!expense?.imageKey) throw new AppError(404, 'Không tìm thấy ảnh giao dịch', 'IMAGE_NOT_FOUND');

  const image = await readPrivateImage(expense.imageKey);
  response.set('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'");
  response.type(expense.imageMimeType ?? 'image/jpeg').send(image);
});
