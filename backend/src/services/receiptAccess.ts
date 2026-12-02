import type { ClientSession, Types } from 'mongoose';
import { AppError } from '../middleware/error.js';
import { UserModel } from '../models/User.js';

export async function requireActiveReceiptOwner(userId: string | Types.ObjectId, session: ClientSession) {
  // Share a write with account deletion so it cannot race with a new receipt.
  const owner = await UserModel.updateOne(
    { _id: userId, status: 'active' }, { $inc: { receiptWriteVersion: 1 } }, { session, timestamps: false },
  );
  if (!owner.matchedCount) throw new AppError(409, 'Tài khoản không còn hoạt động.', 'ACCOUNT_INACTIVE');
}
