import { Types, type ClientSession } from 'mongoose';
import { AppError } from '../middleware/error.js';
import { TransactionModel } from '../models/Transaction.js';
import { WalletModel } from '../models/Wallet.js';
import { adjustWalletBalances } from './walletLedger.js';

type LoanWalletEntry = {
  userId: string; loanId: string; operation: string; kind: 'borrow' | 'lend';
  person: string; amount: number; date: string; note: string; walletId?: string | null;
};

export async function removeLoanWalletEntry(userId: string, loanId: string, operation: string, session: ClientSession) {
  const owner = new Types.ObjectId(userId);
  const entry = await TransactionModel.findOne({ userId: owner, loanId, loanOperation: operation }).session(session);
  if (!entry) return;
  await adjustWalletBalances(owner, entry, null, session, true);
  await entry.deleteOne({ session });
}

export async function saveLoanWalletEntry(input: LoanWalletEntry, session: ClientSession) {
  if (!input.walletId) return removeLoanWalletEntry(input.userId, input.loanId, input.operation, session);
  const userId = new Types.ObjectId(input.userId);
  const key = { userId, loanId: input.loanId, loanOperation: input.operation };
  const previous = await TransactionModel.findOne(key).session(session);

  const walletId = new Types.ObjectId(input.walletId);
  // An archived wallet can keep an existing entry. Selecting a different wallet requires an active VND wallet.
  if (!previous?.walletId?.equals(walletId) && !await WalletModel.exists({ _id: walletId, userId, active: true, currency: 'VND' }).session(session)) {
    throw new AppError(403, 'Vui lòng chọn một ví VND đang hoạt động thuộc tài khoản của bạn.', 'WALLET_FORBIDDEN');
  }
  const repayment = input.operation.startsWith('payment:');
  const type = (input.kind === 'borrow') !== repayment ? 'income' : 'expense';
  const movement = { walletId, type, amountMinor: Math.round(input.amount * 100) };
  await adjustWalletBalances(userId, previous, movement, session, true);

  const label = repayment ? (type === 'income' ? 'Thu hồi nợ' : 'Trả nợ')
    : input.operation === 'principal' ? (type === 'income' ? 'Đi vay' : 'Cho mượn')
      : (type === 'income' ? 'Vay thêm' : 'Cho mượn thêm');
  const fields = {
    ...movement, categoryId: 'loan',
    note: [`${label} · ${input.person}`, input.note].filter(Boolean).join(' · ').slice(0, 500),
    transactionDate: new Date(`${input.date}T00:00:00Z`), dateKey: input.date, transactionTime: '00:00:00',
    source: 'manual',
  };
  if (previous) {
    previous.set(fields);
    previous.revision = (previous.revision ?? 0) + 1;
    await previous.save({ session });
  } else {
    await TransactionModel.create([{ ...key, ...fields, idempotencyKey: `loan:${input.loanId}:${input.operation}` }], { session });
  }
}

export async function removeLoanWalletEntries(userId: string, loanId: string, session: ClientSession) {
  const owner = new Types.ObjectId(userId);
  const entries = await TransactionModel.find({ userId: owner, loanId }).session(session);
  for (const entry of entries) await adjustWalletBalances(owner, entry, null, session, true);
  if (entries.length) await TransactionModel.deleteMany({ userId: owner, loanId }, { session });
}
