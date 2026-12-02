import type { RequestHandler } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AppError, logger } from '../middleware/error.js';
import { WalletModel } from '../models/Wallet.js';
import { TransactionModel } from '../models/Transaction.js';
import { requireActiveReceiptOwner } from '../services/receiptAccess.js';
import { deletePrivateImage, publicTransactionImageUrl, readPrivateImage, savePrivateImage } from '../services/storageService.js';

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
    imageUrl: publicTransactionImageUrl(row),
    imageMimeType: row.imageMimeType ?? null,
    createdAt: row.createdAt,
  };
}
function delta(type: string, amount: number) { return type === 'income' ? amount : -amount; }
async function ensureWallets(userId: mongoose.Types.ObjectId, walletId: mongoose.Types.ObjectId | undefined, toWalletId?: mongoose.Types.ObjectId) { const ids = [walletId, toWalletId].filter(Boolean); if (ids.length && await WalletModel.countDocuments({ _id: { $in: ids }, userId, active: true }) !== ids.length) throw new AppError(403, 'Ví không thuộc tài khoản của bạn', 'WALLET_FORBIDDEN'); }

export const listWallets: RequestHandler = async (request, response) => { const rows = await WalletModel.find({ userId: request.user!.id, active: true }).sort({ createdAt: 1 }).lean(); response.json({ wallets: rows.map(row => ({ id: String(row._id), name: row.name, type: row.type, balance: row.balanceMinor / 100, balanceMinor: row.balanceMinor, currency: row.currency, color: row.color })) }); };
export const createWallet: RequestHandler = async (request, response) => { const input = walletSchema.parse(request.body); const row = await WalletModel.create({ userId: request.user!.id, name: input.name, type: input.type, balanceMinor: Math.round(input.openingBalance * 100), currency: input.currency.toUpperCase(), color: input.color }); response.status(201).json({ wallet: { id: String(row._id), name: row.name, type: row.type, balance: row.balanceMinor / 100, balanceMinor: row.balanceMinor, currency: row.currency, color: row.color } }); };
export const updateWallet: RequestHandler = async (request, response) => { const input = walletUpdateSchema.parse(request.body); const row = await WalletModel.findOneAndUpdate({ _id: request.params.id, userId: request.user!.id, active: true }, { $set: input }, { new: true, runValidators: true }); if (!row) throw new AppError(404, 'Không tìm thấy ví', 'WALLET_NOT_FOUND'); response.json({ wallet: { id: String(row._id), name: row.name, type: row.type, balance: row.balanceMinor / 100, balanceMinor: row.balanceMinor, currency: row.currency, color: row.color } }); };
export const deleteWallet: RequestHandler = async (request, response) => { const wallet = await WalletModel.findOne({ _id: request.params.id, userId: request.user!.id, active: true }); if (!wallet) throw new AppError(404, 'Không tìm thấy ví', 'WALLET_NOT_FOUND'); const related = await TransactionModel.exists({ userId: request.user!.id, $or: [{ walletId: wallet._id }, { toWalletId: wallet._id }] }); if (related) throw new AppError(409, 'Ví đã có giao dịch, hãy lưu trữ thay vì xóa', 'WALLET_HAS_TRANSACTIONS'); wallet.active = false; await wallet.save(); response.status(204).send(); };
export const archiveWallet: RequestHandler = async (request, response) => { const wallet = await WalletModel.findOneAndUpdate({ _id: request.params.id, userId: request.user!.id, active: true }, { $set: { active: false } }, { new: true }); if (!wallet) throw new AppError(404, 'Không tìm thấy ví', 'WALLET_NOT_FOUND'); response.status(204).send(); };

const transactionPageSchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  cursor: z.union([z.literal('start'), z.string().regex(/^[a-f\d]{24}$/i)]),
}).refine(({ from, to }) => from <= to, { message: 'Ngày kết thúc phải từ ngày bắt đầu trở đi.' });

export const listTransactions: RequestHandler = async (request, response) => {
  const { from, to, walletId, cursor } = request.query;
  const query: Record<string, unknown> = { userId: request.user!.id };
  const dateRange = {
    ...(typeof from === 'string' && { $gte: from }),
    ...(typeof to === 'string' && { $lte: to }),
  };
  if (typeof from === 'string' || typeof to === 'string') query.dateKey = dateRange;
  if (typeof walletId === 'string' && mongoose.isValidObjectId(walletId)) {
    query.$or = [{ walletId }, { toWalletId: walletId }];
  }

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
        { _id: transactionId, userId: request.user!.id, type: { $ne: 'transfer' } },
        { $set: { imageKey, imageMimeType: file.mimetype, imageSize: file.size }, $unset: { externalImageUrl: 1 } },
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
  const finalSource = input.source !== 'manual' ? input.source : (file ? 'camera' : 'manual');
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
        idempotencyKey: input.idempotencyKey,
      }], { session }).then(rows => rows[0]);
      if (walletId && input.type !== 'transfer') await WalletModel.updateOne({ _id: walletId }, { $inc: { balanceMinor: delta(input.type, amountMinor) } }, { session });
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
  const input = transactionSchema.parse(request.body); const existing = await TransactionModel.findOne({ _id: request.params.id, userId: request.user!.id }); if (!existing) throw new AppError(404, 'Không tìm thấy giao dịch', 'TRANSACTION_NOT_FOUND');
  const oldWallet = existing.walletId; const oldTo = existing.toWalletId; const oldAmount = existing.amountMinor; const oldType = existing.type; const walletId = id(input.walletId); const toWalletId = id(input.toWalletId); const amountMinor = Math.round(input.amount * 100); const userId = new mongoose.Types.ObjectId(request.user!.id);
  if (input.type !== 'transfer' && !walletId) throw new AppError(400, 'Vui lòng chọn ví cho giao dịch', 'WALLET_REQUIRED'); if (input.type === 'transfer' && (!walletId || !toWalletId || String(walletId) === String(toWalletId))) throw new AppError(400, 'Chuyển tiền cần hai ví khác nhau', 'TRANSFER_WALLETS_REQUIRED'); await ensureWallets(userId, walletId, toWalletId);
  const replacementKey = request.file ? await savePrivateImage(request.file) : undefined; const oldImageKey = existing.imageKey; const session = await mongoose.startSession();
  const externalImageUpdate = typeof input.imageUrl === 'string' && input.imageUrl.length > 0;
  const timePart = input.transactionTime ? (input.transactionTime.length === 5 ? `${input.transactionTime}:00` : input.transactionTime) : (existing.transactionTime || new Date().toTimeString().slice(0, 8));
  const txDateTime = new Date(`${input.transactionDate}T${timePart}.000Z`);
  try {
    await session.withTransaction(async () => {
      if (replacementKey || externalImageUpdate) await requireActiveReceiptOwner(userId, session);
      if (oldType !== 'transfer' && oldWallet) await WalletModel.updateOne({ _id: oldWallet }, { $inc: { balanceMinor: -delta(oldType, oldAmount) } }, { session });
      if (oldType === 'transfer') { await WalletModel.updateOne({ _id: oldWallet }, { $inc: { balanceMinor: oldAmount } }, { session }); await WalletModel.updateOne({ _id: oldTo }, { $inc: { balanceMinor: -oldAmount } }, { session }); }
      Object.assign(existing, {
        walletId,
        toWalletId,
        type: input.type,
        amountMinor,
        note: input.note,
        categoryId: input.categoryId,
        currency: input.currency.toUpperCase(),
        transactionDate: txDateTime,
        dateKey: input.transactionDate,
        transactionTime: timePart,
        ...(existing.source === 'webhook_mbbank' ? {} : input.source ? { source: input.source } : replacementKey ? { source: 'camera' } : {}),
        ...(replacementKey ? { imageKey: replacementKey, externalImageUrl: undefined, imageMimeType: request.file?.mimetype, imageSize: request.file?.size } : {}),
        ...(externalImageUpdate ? { imageKey: undefined, externalImageUrl: input.imageUrl, imageMimeType: undefined, imageSize: undefined } : {})
      });
      await existing.save({ session });
      if (input.type !== 'transfer' && walletId) await WalletModel.updateOne({ _id: walletId }, { $inc: { balanceMinor: delta(input.type, amountMinor) } }, { session });
      if (input.type === 'transfer') { await WalletModel.updateOne({ _id: walletId }, { $inc: { balanceMinor: -amountMinor } }, { session }); await WalletModel.updateOne({ _id: toWalletId }, { $inc: { balanceMinor: amountMinor } }, { session }); }
    });
  } catch (error) { await deletePrivateImage(replacementKey); session.endSession(); throw error; }
  session.endSession(); if (replacementKey || externalImageUpdate) await deletePrivateImage(oldImageKey); response.json({ transaction: toPublic(existing) });
};

export const deleteTransaction: RequestHandler = async (request, response) => { const row = await TransactionModel.findOne({ _id: request.params.id, userId: request.user!.id }); if (!row) throw new AppError(404, 'Không tìm thấy giao dịch', 'TRANSACTION_NOT_FOUND'); const session = await mongoose.startSession(); await session.withTransaction(async () => { if (row.type !== 'transfer' && row.walletId) await WalletModel.updateOne({ _id: row.walletId }, { $inc: { balanceMinor: -delta(row.type, row.amountMinor) } }, { session }); if (row.type === 'transfer') { await WalletModel.updateOne({ _id: row.walletId }, { $inc: { balanceMinor: row.amountMinor } }, { session }); await WalletModel.updateOne({ _id: row.toWalletId }, { $inc: { balanceMinor: -row.amountMinor } }, { session }); } await TransactionModel.deleteOne({ _id: row._id }, { session }); }); session.endSession(); await deletePrivateImage(row.imageKey); response.status(204).send(); };

export const transactionImage: RequestHandler = async (request, response) => { const row = await TransactionModel.findOne({ _id: request.params.id, userId: request.user!.id }).lean(); if (!row?.imageKey) throw new AppError(404, 'Không tìm thấy ảnh giao dịch', 'IMAGE_NOT_FOUND'); response.type(row.imageMimeType ?? 'image/jpeg').send(await readPrivateImage(row.imageKey)); };
