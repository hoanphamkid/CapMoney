import type { ClientSession, Types } from 'mongoose';
import { AppError } from '../middleware/error.js';
import { WalletModel } from '../models/Wallet.js';

export const walletDelta = (type: string, amount: number) => type === 'income' ? amount : -amount;
type WalletMovement = { type: string; amountMinor: number; walletId?: Types.ObjectId | null; toWalletId?: Types.ObjectId | null };

export async function adjustWalletBalances(
  userId: Types.ObjectId, previous: WalletMovement | null, next: WalletMovement | null, session: ClientSession,
  requireCoveredDebits = previous?.type === 'transfer' || next?.type === 'transfer',
) {
  const changes = new Map<string, number>();
  const add = (walletId: Types.ObjectId | null | undefined, amount: number) => {
    if (walletId) changes.set(String(walletId), (changes.get(String(walletId)) ?? 0) + amount);
  };
  const collect = (movement: WalletMovement, sign: number) => {
    add(movement.walletId, sign * walletDelta(movement.type, movement.amountMinor));
    if (movement.type === 'transfer') add(movement.toWalletId, sign * movement.amountMinor);
  };
  if (previous) collect(previous, -1);
  if (next) collect(next, 1);

  for (const [walletId, change] of [...changes].sort(([a], [b]) => a.localeCompare(b))) {
    if (!change) continue;
    const needsBalance = requireCoveredDebits && change < 0;
    const isNextWallet = next && (walletId === String(next.walletId) || walletId === String(next.toWalletId));
    const result = await WalletModel.updateOne({
      _id: walletId, userId, ...(isNextWallet ? { active: true } : {}),
      ...(needsBalance ? { balanceMinor: { $gte: -change } } : {}),
    }, { $inc: { balanceMinor: change } }, { session });
    if (!result.matchedCount) {
      if (needsBalance) throw new AppError(400, 'Số dư ví không đủ để thực hiện thay đổi.', 'INSUFFICIENT_BALANCE');
      throw new AppError(403, 'Không tìm thấy ví hợp lệ để cập nhật giao dịch.', 'WALLET_FORBIDDEN');
    }
  }
}
