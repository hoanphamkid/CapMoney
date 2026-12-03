import type { RequestHandler } from 'express';
import mongoose, { type ClientSession, type Types } from 'mongoose';
import { z } from 'zod';
import { AppError, logger } from '../middleware/error.js';
import { WalletModel } from '../models/Wallet.js';
import { TransactionModel } from '../models/Transaction.js';
import { requireActiveReceiptOwner } from '../services/receiptAccess.js';
import { deletePrivateImage, publicTransactionImageUrl, readPrivateImage, savePrivateImage } from '../services/storageService.js';
import { adjustWalletBalances, walletDelta } from '../services/walletLedger.js';

const walletSchema = z.object({ name: z.string().trim().min(1).max(80), type: z.enum(['cash', 'bank', 'savings', 'e_wallet', 'credit', 'custom']).default('cash'), openingBalance: z.coerce.number().min(0).default(0), currency: z.string().length(3).default('VND'), color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#163e36') });
const walletUpdateSchema = z.object({
  name: walletSchema.shape.name.optional(),
  type: walletSchema.shape.type.unwrap().optional(),
  currency: walletSchema.shape.currency.unwrap().optional(),
  color: walletSchema.shape.color.unwrap().optional(),
});
const transactionSchema = z.object({
  type: z.enum(['income', 'expense', 'transfer']),
  amount: z.coerce.number().positive().max(1_000_000_000_000),
  note: z.string().trim().max(500).default(''),
  categoryId: z.string().trim().max(60).default('other'),
  walletId: z.string().optional().or(z.literal('')),
  toWalletId: z.string().optional().or(z.literal('')),
  transactionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  transactionTime: z.string().max(20).optional(),
  source: z.enum(['manual', 'camera', 'webhook_mbbank']).default('manual'),
  currency: z.string().length(3).default('VND'),
  idempotencyKey: z.string().max(120).optional(),
  expectedRevision: z.coerce.number().int().nonnegative().optional(),
  imageOrigin: z.literal('ai').optional(),
  imageUrl: z.string().trim().url().max(2000).refine(value => /^https?:\/\//i.test(value), 'Ảnh phải là đường dẫn http(s).').optional().or(z.literal('')),
});

function id(value: string | undefined) { return value && mongoose.isValidObjectId(value) ? new mongoose.Types.ObjectId(value) : undefined; }
function toPublic(row: any) {
  const timeStr = row.transactionTime ?? (row.transactionDate ? new Date(row.transactionDate).toTimeString().slice(0, 8) : null);
  return {
    id: String(row._id),
    type: row.type,
    amount: row.amountMinor / 100,
    amountMinor: row.amountMinor,
    note: row.note ?? '',
    categoryId: row.categoryId ?? 'other',
    walletId: row.walletId ? String(row.walletId) : '',
    toWalletId: row.toWalletId ? String(row.toWalletId) : '',
    transactionDate: row.transactionDate,
    dateKey: row.dateKey,
    transactionTime: timeStr,
    source: row.source ?? 'manual',
    status: row.status,
    revision: row.revision ?? 0,
    loanId: row.loanId,
    imageUrl: publicTransactionImageUrl(row),
    imageMimeType: row.imageMimeType ?? null,
    imageOrigin: row.imageKey ? row.imageOrigin : undefined,
    createdAt: row.createdAt,
  };
}
async function ensureWallets(userId: Types.ObjectId, walletId: Types.ObjectId | undefined, toWalletId?: Types.ObjectId, session?: ClientSession) {
  const ids = [walletId, toWalletId].filter(Boolean);
  if (ids.length && await WalletModel.countDocuments({ _id: { $in: ids }, userId, active: true }).session(session ?? null) !== ids.length) {
    throw new AppError(403, 'Ví không thuộc tài khoản của bạn', 'WALLET_FORBIDDEN');
  }
}

function verifyTransactionRevision(revision: number | undefined, expected: number | undefined) {
  if (expected !== undefined && (revision ?? 0) !== expected) {
    throw new AppError(409, 'Giao dịch đã thay đổi trên thiết bị khác. Hãy tải lại rồi thử lại.', 'TRANSACTION_CONFLICT');
  }
}

export const listWallets: RequestHandler = async (request, response) => { const rows = await WalletModel.find({ userId: request.user!.id, active: true }).sort({ createdAt: 1 }).lean(); response.json({ wallets: rows.map(row => ({ id: String(row._id), name: row.name, type: row.type, balance: row.balanceMinor / 100, balanceMinor: row.balanceMinor, currency: row.currency, color: row.color })) }); };
export const createWallet: RequestHandler = async (request, response) => { const input = walletSchema.parse(request.body); const row = await WalletModel.create({ userId: request.user!.id, name: input.name, type: input.type, balanceMinor: Math.round(input.openingBalance * 100), currency: input.currency.toUpperCase(), color: input.color }); response.status(201).json({ wallet: { id: String(row._id), name: row.name, type: row.type, balance: row.balanceMinor / 100, balanceMinor: row.balanceMinor, currency: row.currency, color: row.color } }); };
export const updateWallet: RequestHandler = async (request, response) => { const input = walletUpdateSchema.parse(request.body); const row = await WalletModel.findOneAndUpdate({ _id: request.params.id, userId: request.user!.id, active: true }, { $set: input }, { new: true, runValidators: true }); if (!row) throw new AppError(404, 'Không tìm thấy ví', 'WALLET_NOT_FOUND'); response.json({ wallet: { id: String(row._id), name: row.name, type: row.type, balance: row.balanceMinor / 100, balanceMinor: row.balanceMinor, currency: row.currency, color: row.color } }); };
export const deleteWallet: RequestHandler = async (request, response) => { const wallet = await WalletModel.findOne({ _id: request.params.id, userId: request.user!.id, active: true }); if (!wallet) throw new AppError(404, 'Không tìm thấy ví', 'WALLET_NOT_FOUND'); const related = await TransactionModel.exists({ userId: request.user!.id, $or: [{ walletId: wallet._id }, { toWalletId: wallet._id }] }); if (related) throw new AppError(409, 'Ví đã có giao dịch, hãy lưu trữ thay vì xóa', 'WALLET_HAS_TRANSACTIONS'); wallet.active = false; await wallet.save(); response.status(204).send(); };
export const archiveWallet: RequestHandler = async (request, response) => { const wallet = await WalletModel.findOneAndUpdate({ _id: request.params.id, userId: request.user!.id, active: true }, { $set: { active: false } }, { new: true }); if (!wallet) throw new AppError(404, 'Không tìm thấy ví', 'WALLET_NOT_FOUND'); response.status(204).send(); };

const transactionRange = {
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  walletId: z.string().optional(),
};
const validRange = ({ from, to }: { from?: string; to?: string }) => !from || !to || from <= to;
const transactionPageSchema = z.object({
  ...transactionRange,
  cursor: z.union([z.literal('start'), z.string().regex(/^[a-f\d]{24}$/i)]),
}).refine(validRange, { message: 'Ngày kết thúc phải từ ngày bắt đầu trở đi.' });

function transactionScope(userId: string, { from, to, walletId }: { from?: unknown; to?: unknown; walletId?: unknown }) {
  const query: Record<string, unknown> = { userId: new mongoose.Types.ObjectId(userId) };
  if (typeof from === 'string' || typeof to === 'string') query.dateKey = {
    ...(typeof from === 'string' && { $gte: from }),
    ...(typeof to === 'string' && { $lte: to }),
  };
  if (typeof walletId === 'string' && mongoose.isValidObjectId(walletId)) {
    const wallet = new mongoose.Types.ObjectId(walletId);
    query.$or = [{ walletId: wallet }, { toWalletId: wallet }];
  }
  return query;
}

export const listTransactions: RequestHandler = async (request, response) => {
  const { cursor } = request.query;
  const query = transactionScope(request.user!.id, request.query);
  const pageSize = 500;
  if (cursor === undefined) {
    const rows = await TransactionModel.find(query).sort({ transactionDate: -1 }).limit(pageSize).lean();
    response.json({ transactions: rows.map(toPublic) });
    return;
  }

  const page = transactionPageSchema.parse(request.query);
  if (page.cursor !== 'start') query._id = { $lt: page.cursor };
  const rows = await TransactionModel.find(query).sort({ _id: -1 }).limit(pageSize + 1).lean();
  response.json({
    transactions: rows.slice(0, pageSize).map(toPublic),
    nextCursor: rows.length > pageSize ? String(rows[pageSize - 1]._id) : null,
  });
};

const statsInput = z.object({
  ...transactionRange,
  type: z.enum(['income', 'expense', 'transfer']).optional(),
  category: z.string().max(60).optional(),
  review: z.enum(['no-photo', 'uncategorized']).optional(),
  search: z.string().trim().max(500).optional(),
  searchCategories: z.string().max(500).optional(),
  searchMode: z.enum(['calendar', 'ledger']).optional(),
}).refine(validRange, { message: 'Ngày kết thúc phải từ ngày bắt đầu trở đi.' });
const beautyIds = ['beauty', 'skincare', 'makeup', 'haircare', 'bodycare', 'fragrance', 'nails'];
const categoryFilter = (ids: string[]) => ({ categoryId: { $in: ids.flatMap(value => value === 'beauty' ? beautyIds : [value]) } });
const missingPhoto = { $and: [{ imageKey: { $in: [null, ''] } }, { externalImageUrl: { $in: [null, ''] } }] };
const noCategory = { categoryId: { $in: [null, '', 'other'] } };
const nonTransfer = { type: { $ne: 'transfer' } };
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const accentGroups = [
  'aàáảãạăằắẳẵặâầấẩẫậ', 'eèéẻẽẹêềếểễệ', 'iìíỉĩị', 'oòóỏõọôồốổỗộơờớởỡợ',
  'uùúủũụưừứửữự', 'yỳýỷỹỵ', 'dđ',
];

function searchPattern(value: string, foldAccents: boolean) {
  if (!foldAccents) return escapeRegex(value);
  const normalized = value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/đ/g, 'd');
  return Array.from(normalized, char => {
    const group = accentGroups.find(letters => letters[0] === char);
    return group ? `[${group}]` : escapeRegex(char);
  }).join('');
}

export const transactionStats: RequestHandler = async (request, response) => {
  const input = statsInput.parse(request.query);
  const scope = transactionScope(request.user!.id, input);
  const filters: Record<string, unknown>[] = [scope];
  if (input.type) filters.push({ type: input.type });
  if (input.category) filters.push(categoryFilter([input.category]));
  if (input.review) filters.push(nonTransfer, input.review === 'no-photo' ? missingPhoto : noCategory);
  if (input.search) {
    const ledger = input.searchMode === 'ledger';
    const pattern = searchPattern(input.search, ledger);
    const test = { $regex: pattern, $options: 'i' };
    const alternatives: Record<string, unknown>[] = [{ note: test }];
    const categories = input.searchCategories?.split(',').filter(Boolean) ?? [];
    if (categories.length) alternatives.push(categoryFilter(categories));
    if (ledger) {
      const wallets = await WalletModel.find({ userId: scope.userId, name: test }).select('_id').lean();
      if (wallets.length) alternatives.push({ walletId: { $in: wallets.map(wallet => wallet._id) } });
      if (/^[\d.]+$/.test(input.search)) alternatives.push({
        $expr: { $regexMatch: { input: { $toString: { $divide: ['$amountMinor', 100] } }, regex: pattern } },
      });
    }
    filters.push({ $or: alternatives });
  }
  const daily = await TransactionModel.aggregate<{ _id: string; income: number; expense: number; count: number }>([
    { $match: { $and: filters } },
    { $group: {
      _id: '$dateKey',
      income: { $sum: { $cond: [{ $eq: ['$type', 'income'] }, '$amountMinor', 0] } },
      expense: { $sum: { $cond: [{ $eq: ['$type', 'expense'] }, '$amountMinor', 0] } },
      count: { $sum: 1 },
    } },
  ]);
  const totals = daily.reduce((sum, row) => ({
    income: sum.income + row.income, expense: sum.expense + row.expense, count: sum.count + row.count,
  }), { income: 0, expense: 0, count: 0 });
  const [noPhoto, uncategorized] = await Promise.all([
    TransactionModel.countDocuments({ $and: [scope, nonTransfer, missingPhoto] }),
    TransactionModel.countDocuments({ $and: [scope, nonTransfer, noCategory] }),
  ]);
  response.json({
    income: totals.income / 100, expense: totals.expense / 100, count: totals.count, noPhoto, uncategorized,
    days: Object.fromEntries(daily.map(row => [row._id, { income: row.income / 100, expense: row.expense / 100, count: row.count }])),
  });
};

export const getTransaction: RequestHandler = async (request, response) => {
  const transactionId = typeof request.params.id === 'string' ? id(request.params.id) : undefined;
  const row = transactionId && await TransactionModel.findOne({ _id: transactionId, userId: request.user!.id }).lean();
  if (!row) throw new AppError(404, 'Không tìm thấy giao dịch', 'TRANSACTION_NOT_FOUND');
  response.json({ transaction: toPublic(row) });
};

export const replaceTransactionImage: RequestHandler = async (request, response) => {
  const transactionId = typeof request.params.id === 'string' ? id(request.params.id) : undefined;
  if (!transactionId) throw new AppError(404, 'Không tìm thấy giao dịch', 'TRANSACTION_NOT_FOUND');
  const file = request.file;
  if (!file) throw new AppError(400, 'Vui lòng chọn ảnh hóa đơn.', 'IMAGE_REQUIRED');
  const imageKey = await savePrivateImage(file);
  let previous;
  try {
    previous = await mongoose.connection.transaction(async session => {
      await requireActiveReceiptOwner(request.user!.id, session);
      const transaction = await TransactionModel.findOneAndUpdate(
        { _id: transactionId, userId: request.user!.id, type: { $ne: 'transfer' }, loanId: { $exists: false } },
        { $set: { imageKey, imageMimeType: file.mimetype, imageSize: file.size }, $unset: { externalImageUrl: 1, imageOrigin: 1 }, $inc: { revision: 1 } },
        { returnDocument: 'before', session },
      ).select('imageKey').lean();
      if (!transaction) throw new AppError(404, 'Không tìm thấy giao dịch có thể gắn ảnh.', 'TRANSACTION_NOT_FOUND');
      return transaction;
    });
  } catch (error) {
    await deletePrivateImage(imageKey).catch(err => logger.warn({ err }, 'could not clean up unused transaction image'));
    throw error;
  }
  await deletePrivateImage(previous.imageKey).catch(err => logger.warn({ err }, 'could not clean up replaced transaction image'));
  response.json({ imageUrl: publicTransactionImageUrl({ _id: transactionId, imageKey }) });
};

export const createTransaction: RequestHandler = async (request, response) => {
  const input = transactionSchema.parse(request.body); const userId = new mongoose.Types.ObjectId(request.user!.id); const walletId = id(input.walletId); const toWalletId = id(input.toWalletId); const amountMinor = Math.round(input.amount * 100);
  if (input.type !== 'transfer' && !walletId) throw new AppError(400, 'Vui lòng chọn ví cho giao dịch', 'WALLET_REQUIRED');
  if (input.type === 'transfer' && (!walletId || !toWalletId || String(walletId) === String(toWalletId))) throw new AppError(400, 'Chuyển tiền cần hai ví khác nhau', 'TRANSFER_WALLETS_REQUIRED');
  await ensureWallets(userId, walletId, toWalletId);
  if (input.type === 'transfer') { const source = await WalletModel.findOne({ _id: walletId, userId, active: true }).lean(); if (!source || source.balanceMinor < amountMinor) throw new AppError(400, 'Số dư ví nguồn không đủ', 'INSUFFICIENT_BALANCE'); }
  if (input.idempotencyKey) { const existing = await TransactionModel.findOne({ userId, idempotencyKey: input.idempotencyKey }).lean(); if (existing) { response.status(200).json({ transaction: toPublic(existing) }); return; } }
  const file = request.file; const imageKey = file ? await savePrivateImage(file) : undefined;
  const timePart = input.transactionTime ? (input.transactionTime.length === 5 ? `${input.transactionTime}:00` : input.transactionTime) : new Date().toTimeString().slice(0, 8);
  const txDateTime = new Date(`${input.transactionDate}T${timePart}.000Z`);
  const imageOrigin = file ? input.imageOrigin : undefined;
  const finalSource = input.source !== 'manual' ? input.source : (file && !imageOrigin ? 'camera' : 'manual');
  const session = await mongoose.startSession();
  try {
    let created: any;
    await session.withTransaction(async () => {
      if (imageKey || input.imageUrl) await requireActiveReceiptOwner(userId, session);
      created = await TransactionModel.create([{
        userId,
        walletId,
        toWalletId,
        type: input.type,
        amountMinor,
        currency: input.currency.toUpperCase(),
        note: input.note,
        categoryId: input.categoryId,
        transactionDate: txDateTime,
        dateKey: input.transactionDate,
        transactionTime: timePart,
        source: finalSource,
        imageKey,
        externalImageUrl: file ? undefined : input.imageUrl || undefined,
        imageMimeType: file?.mimetype,
        imageSize: file?.size,
        imageOrigin,
        idempotencyKey: input.idempotencyKey,
      }], { session }).then(rows => rows[0]);
      if (walletId && input.type !== 'transfer') await WalletModel.updateOne({ _id: walletId }, { $inc: { balanceMinor: walletDelta(input.type, amountMinor) } }, { session });
      if (input.type === 'transfer') {
        const debited = await WalletModel.updateOne({ _id: walletId, userId, active: true, balanceMinor: { $gte: amountMinor } }, { $inc: { balanceMinor: -amountMinor } }, { session });
        if (!debited.matchedCount) throw new AppError(400, 'Số dư ví nguồn không đủ', 'INSUFFICIENT_BALANCE');
        const credited = await WalletModel.updateOne({ _id: toWalletId, userId, active: true }, { $inc: { balanceMinor: amountMinor } }, { session });
        if (!credited.matchedCount) throw new AppError(403, 'Ví nhận không còn hoạt động', 'WALLET_FORBIDDEN');
      }
    });
    response.status(201).json({ transaction: toPublic(created) });
  } catch (error) { await deletePrivateImage(imageKey); throw error; }
  finally { await session.endSession(); }
};

export const updateTransaction: RequestHandler = async (request, response) => {
  const input = transactionSchema.parse(request.body);
  const userId = new mongoose.Types.ObjectId(request.user!.id);
  const key = { _id: request.params.id, userId };
  const observed = await TransactionModel.findOne(key).select('revision').lean();
  if (!observed) throw new AppError(404, 'Không tìm thấy giao dịch', 'TRANSACTION_NOT_FOUND');
  const expectedRevision = input.expectedRevision ?? observed.revision ?? 0;
  verifyTransactionRevision(observed.revision, expectedRevision);
  const walletId = id(input.walletId);
  const toWalletId = id(input.toWalletId);
  const amountMinor = Math.round(input.amount * 100);
  if (input.type !== 'transfer' && !walletId) throw new AppError(400, 'Vui lòng chọn ví cho giao dịch', 'WALLET_REQUIRED');
  if (input.type === 'transfer' && (!walletId || !toWalletId || String(walletId) === String(toWalletId))) {
    throw new AppError(400, 'Chuyển tiền cần hai ví khác nhau', 'TRANSFER_WALLETS_REQUIRED');
  }
  const replacementKey = request.file ? await savePrivateImage(request.file) : undefined;
  const externalImageUrl = replacementKey ? undefined : input.imageUrl || undefined;
  let saved;
  try {
    saved = await mongoose.connection.transaction(async session => {
      const existing = await TransactionModel.findOne(key).session(session);
      if (!existing) throw new AppError(404, 'Không tìm thấy giao dịch', 'TRANSACTION_NOT_FOUND');
      if (existing.loanId) throw new AppError(409, 'Hãy sửa giao dịch này trong sổ vay mượn.', 'LOAN_TRANSACTION');
      verifyTransactionRevision(existing.revision, expectedRevision);
      await ensureWallets(userId, walletId, toWalletId, session);
      if (replacementKey || externalImageUrl) await requireActiveReceiptOwner(userId, session);
      await adjustWalletBalances(userId, existing, { type: input.type, amountMinor, walletId, toWalletId }, session);
      const oldImageKey = replacementKey || externalImageUrl ? existing.imageKey : undefined;
      const time = input.transactionTime || existing.transactionTime || new Date().toTimeString().slice(0, 8);
      const timePart = time.length === 5 ? `${time}:00` : time;
      Object.assign(existing, {
        walletId,
        toWalletId,
        type: input.type,
        amountMinor,
        note: input.note,
        categoryId: input.categoryId,
        currency: input.currency.toUpperCase(),
        transactionDate: new Date(`${input.transactionDate}T${timePart}.000Z`),
        dateKey: input.transactionDate,
        transactionTime: timePart,
        revision: expectedRevision + 1,
        ...(existing.source === 'webhook_mbbank' ? {} : input.source ? { source: input.source } : replacementKey ? { source: 'camera' } : {}),
        ...(replacementKey ? { imageKey: replacementKey, externalImageUrl: undefined, imageMimeType: request.file?.mimetype, imageSize: request.file?.size, imageOrigin: input.imageOrigin } : {}),
        ...(externalImageUrl ? { imageKey: undefined, externalImageUrl, imageMimeType: undefined, imageSize: undefined, imageOrigin: undefined } : {}),
      });
      await existing.save({ session });
      return { transaction: toPublic(existing), oldImageKey };
    });
  } catch (error) {
    await deletePrivateImage(replacementKey).catch(err => logger.warn({ err }, 'could not clean up unused transaction image'));
    throw error;
  }
  await deletePrivateImage(saved.oldImageKey).catch(err => logger.warn({ err }, 'could not clean up replaced transaction image'));
  response.json({ transaction: saved.transaction });
};

export const deleteTransaction: RequestHandler = async (request, response) => {
  const userId = new mongoose.Types.ObjectId(request.user!.id);
  const expectedRevision = transactionSchema.shape.expectedRevision.parse(request.query.expectedRevision);
  const imageKey = await mongoose.connection.transaction(async session => {
    const row = await TransactionModel.findOne({ _id: request.params.id, userId }).session(session);
    if (!row) throw new AppError(404, 'Không tìm thấy giao dịch', 'TRANSACTION_NOT_FOUND');
    if (row.loanId) throw new AppError(409, 'Hãy quản lý giao dịch này trong sổ vay mượn.', 'LOAN_TRANSACTION');
    verifyTransactionRevision(row.revision, expectedRevision);
    await adjustWalletBalances(userId, row, null, session);
    await row.deleteOne({ session });
    return row.imageKey;
  });
  await deletePrivateImage(imageKey).catch(err => logger.warn({ err }, 'could not clean up deleted transaction image'));
  response.status(204).send();
};

export const transactionImage: RequestHandler = async (request, response) => { const row = await TransactionModel.findOne({ _id: request.params.id, userId: request.user!.id }).lean(); if (!row?.imageKey) throw new AppError(404, 'Không tìm thấy ảnh giao dịch', 'IMAGE_NOT_FOUND'); response.type(row.imageMimeType ?? 'image/jpeg').send(await readPrivateImage(row.imageKey)); };
