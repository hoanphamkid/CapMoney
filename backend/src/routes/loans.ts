import { Router, json } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/error.js';
import { LoanModel, loanAmount, loanCreateInput, loanId, loanInput, loanKey, loanPhotoInput, loanWalletInput, maxLoanAmount, maxLoanPhotos, paymentEditInput, publicLoan } from '../models/Loan.js';
import { TransactionModel } from '../models/Transaction.js';
import { removeLoanWalletEntries, removeLoanWalletEntry, saveLoanWalletEntry } from '../services/loanWallet.js';

const photoMetadataOnly = '-photos.jpeg';

export const loansRouter = Router();
loansRouter.use(requireAuth);
loansRouter.use((_request, response, next) => { response.setHeader('Cache-Control', 'no-store'); next(); });
loansRouter.use(json({ limit: '3mb' }));

function validateDates(input: z.infer<typeof loanInput>) {
  if (input.dueOn && input.dueOn < input.openedOn) {
    throw new AppError(400, 'Hạn trả phải từ ngày phát sinh trở đi.', 'LOAN_INVALID_DUE_DATE');
  }
}

loansRouter.get('/', async (request, response) => {
  const rows = await LoanModel.find({ userId: request.user!.id }).select(photoMetadataOnly).sort({ openedOn: -1, _id: -1 }).lean();
  response.json({ loans: rows.map(publicLoan) });
});

loansRouter.post('/', async (request, response) => {
  const { id, photos, ...input } = loanCreateInput.parse(request.body);
  validateDates(input);
  const key = loanKey(request.user!.id, id);
  let row;
  try {
    row = await LoanModel.db.transaction(async session => {
      const current = await LoanModel.findOne(key).select(photoMetadataOnly).session(session).lean();
      if (current) return current;
      const [created] = await LoanModel.create([{ ...key, ...input, photos }], { session });
      if (input.walletId) await saveLoanWalletEntry({
        ...input, userId: key.userId, loanId: id, operation: 'principal', date: input.openedOn,
      }, session);
      return created.toObject();
    });
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    row = await LoanModel.findOne(key).select(photoMetadataOnly).lean();
    if (!row) throw error;
  }
  response.status(201).json({ loan: publicLoan(row) });
});

loansRouter.patch('/:id', async (request, response) => {
  const key = loanKey(request.user!.id, loanId.parse(request.params.id));
  const { expectedAmount, walletId, ...input } = loanInput.extend({ expectedAmount: loanAmount.optional() }).parse(request.body);
  validateDates(input);
  const row = await LoanModel.db.transaction(async session => {
    const current = await LoanModel.findOne(key).session(session);
    if (!current) throw new AppError(404, 'Không tìm thấy khoản vay/mượn.', 'LOAN_NOT_FOUND');
    if (expectedAmount !== undefined && current.amount !== expectedAmount) {
      throw new AppError(409, 'Số tiền gốc đã thay đổi. Hãy tải lại khoản vay/mượn rồi thử lại.', 'LOAN_AMOUNT_CONFLICT');
    }
    const principal = input.amount - (current.additionTotal ?? 0);
    if (principal <= 0 || current.paid > input.amount || (current.paid > 0 && current.kind !== input.kind)
      || current.payments.some(payment => payment.date < input.openedOn)) {
      throw new AppError(409, 'Thông tin mới không khớp với lịch sử cộng nợ hoặc thanh toán.', 'LOAN_PAYMENT_CONFLICT');
    }
    const nextWallet = walletId === undefined ? current.walletId : walletId;
    await saveLoanWalletEntry({
      ...input, amount: principal, walletId: nextWallet,
      userId: key.userId, loanId: key.entryId, operation: 'principal', date: input.openedOn,
    }, session);
    if (input.kind !== current.kind) {
      const additions = await TransactionModel.find({ userId: key.userId, loanId: key.entryId, loanOperation: /^addition:/ }).session(session);
      for (const addition of additions) {
        await saveLoanWalletEntry({
          userId: key.userId, loanId: key.entryId, operation: addition.loanOperation!, kind: input.kind,
          person: input.person, note: '', amount: addition.amountMinor / 100, date: addition.dateKey, walletId: String(addition.walletId),
        }, session);
      }
    }
    current.set({ ...input, walletId: nextWallet ?? undefined });
    await current.save({ session });
    return current.toObject();
  });
  response.json({ loan: publicLoan(row) });
});

loansRouter.post('/:id/additions', async (request, response) => {
  const key = loanKey(request.user!.id, loanId.parse(request.params.id));
  const addition = z.object({ id: loanId, amount: loanAmount, walletId: loanWalletInput, date: z.iso.date().optional() }).parse(request.body);
  const result = await LoanModel.db.transaction(async session => {
    const loan = await LoanModel.findOne(key).session(session);
    if (!loan) throw new AppError(404, 'Không tìm thấy khoản vay/mượn.', 'LOAN_NOT_FOUND');
    if (loan.additionIds?.includes(addition.id)) return { loan: publicLoan(loan), created: false };
    if (loan.amount + addition.amount > maxLoanAmount) throw new AppError(409, 'Tổng số tiền gốc không được vượt quá 1.000.000.000.000 ₫.', 'LOAN_AMOUNT_LIMIT');
    if (addition.walletId) await saveLoanWalletEntry({
      ...addition, userId: key.userId, loanId: key.entryId, operation: 'addition:' + addition.id,
      kind: loan.kind, person: loan.person, note: '', date: addition.date ?? loan.openedOn,
    }, session);
    loan.amount += addition.amount;
    loan.additionTotal = (loan.additionTotal ?? 0) + addition.amount;
    loan.additionIds = [...(loan.additionIds ?? []), addition.id];
    await loan.save({ session });
    return { loan: publicLoan(loan), created: true };
  });
  response.status(result.created ? 201 : 200).json({ loan: result.loan });
});

async function savePayment(
  key: ReturnType<typeof loanKey>,
  id: string,
  input: z.infer<typeof paymentEditInput>,
  editing: boolean,
) {
  const { addPhotos, removePhotoIds, walletId, ...details } = input;
  const session = await LoanModel.startSession();
  try {
    return await session.withTransaction(async () => {
      const loan = await LoanModel.findOne(key).session(session);
      if (!loan) throw new AppError(404, 'Không tìm thấy khoản vay/mượn.', 'LOAN_NOT_FOUND');
      const paymentIndex = loan.payments.findIndex(item => item.id === id);
      const previous = loan.payments[paymentIndex];
      if (editing && !previous) throw new AppError(404, 'Không tìm thấy lần thanh toán.', 'LOAN_PAYMENT_NOT_FOUND');
      if (!editing && previous) return { loan: publicLoan(loan), created: false };

      const payment = { id, ...details, walletId: walletId === undefined ? previous?.walletId : walletId ?? undefined };
      const paid = loan.paid - (previous?.amount ?? 0) + payment.amount;
      if (payment.date < loan.openedOn || paid > loan.amount || (!editing && loan.payments.length >= 1000)) {
        throw new AppError(409, 'Kiểm tra ngày thanh toán và số tiền còn lại rồi thử lại.', 'LOAN_PAYMENT_CONFLICT');
      }

      if (addPhotos.length || removePhotoIds.length) {
        const photos = (loan.photos ?? []).filter(photo => photo.paymentId !== id || !removePhotoIds.includes(photo.id));
        for (const photo of addPhotos) {
          const existing = photos.find(item => item.id === photo.id);
          if (existing && (existing.paymentId !== id || existing.jpeg !== photo.jpeg)) {
            throw new AppError(409, 'Ảnh đính kèm bị trùng mã. Hãy chọn lại ảnh.', 'LOAN_PHOTO_CONFLICT');
          }
          if (!existing) photos.push({ ...photo, paymentId: id });
        }
        if (photos.length > maxLoanPhotos) {
          throw new AppError(409, `Mỗi khoản chỉ lưu tối đa ${maxLoanPhotos} ảnh.`, 'LOAN_PHOTO_LIMIT');
        }
        loan.photos = photos;
      }

      if (payment.walletId || previous?.walletId) await saveLoanWalletEntry({
        ...payment, userId: key.userId, loanId: key.entryId, operation: 'payment:' + id, kind: loan.kind, person: loan.person,
      }, session);
      if (editing) loan.payments.splice(paymentIndex, 1, payment);
      else loan.payments.unshift(payment);
      loan.paid = paid;
      await loan.save({ session });
      return { loan: publicLoan(loan), created: !editing };
    });
  } finally {
    await session.endSession();
  }
}

loansRouter.post('/:id/payments', async (request, response) => {
  const key = loanKey(request.user!.id, loanId.parse(request.params.id));
  const { id, ...input } = paymentEditInput.extend({ id: loanId }).parse(request.body);
  const result = await savePayment(key, id, input, false);
  response.status(result.created ? 201 : 200).json({ loan: result.loan });
});

loansRouter.patch('/:id/payments/:paymentId', async (request, response) => {
  const key = loanKey(request.user!.id, loanId.parse(request.params.id));
  const id = loanId.parse(request.params.paymentId);
  const result = await savePayment(key, id, paymentEditInput.parse(request.body), true);
  response.json({ loan: result.loan });
});

loansRouter.delete('/:id/payments/:paymentId', async (request, response) => {
  const key = loanKey(request.user!.id, loanId.parse(request.params.id));
  const id = loanId.parse(request.params.paymentId);
  const row = await LoanModel.db.transaction(async session => {
    const loan = await LoanModel.findOne(key).session(session);
    if (!loan) throw new AppError(404, 'Không tìm thấy khoản vay/mượn.', 'LOAN_NOT_FOUND');
    const index = loan.payments.findIndex(payment => payment.id === id);
    if (index === -1) return publicLoan(loan);

    await removeLoanWalletEntry(key.userId, key.entryId, 'payment:' + id, session);
    loan.payments.splice(index, 1);
    loan.paid = loan.payments.reduce((sum, payment) => sum + payment.amount, 0);
    loan.photos = (loan.photos ?? []).filter(photo => photo.paymentId !== id);
    await loan.save({ session });
    return publicLoan(loan);
  });
  response.json({ loan: row });
});

loansRouter.delete('/:id', async (request, response) => {
  const key = loanKey(request.user!.id, loanId.parse(request.params.id));
  await LoanModel.db.transaction(async session => {
    const loan = await LoanModel.findOne(key).select('paid').session(session);
    if (!loan) return;
    if (loan.paid > 0) throw new AppError(409, 'Khoản này đã có lịch sử thanh toán.', 'LOAN_HAS_PAYMENTS');
    await removeLoanWalletEntries(key.userId, key.entryId, session);
    await loan.deleteOne({ session });
  });
  response.status(204).end();
});

loansRouter.post('/:id/photos', async (request, response) => {
  const key = loanKey(request.user!.id, loanId.parse(request.params.id));
  const photo = loanPhotoInput.parse(request.body);
  const row = await LoanModel.findOneAndUpdate({
    ...key,
    'photos.id': { $ne: photo.id },
    [`photos.${maxLoanPhotos - 1}`]: { $exists: false },
  }, { $push: { photos: photo } }, { new: true }).select(photoMetadataOnly).lean();
  if (row) {
    response.status(201).json({ loan: publicLoan(row) });
    return;
  }
  const current = await LoanModel.findOne(key).select(photoMetadataOnly).lean();
  if (!current) throw new AppError(404, 'Không tìm thấy khoản vay/mượn.', 'LOAN_NOT_FOUND');
  if (!current.photos?.some(item => item.id === photo.id)) {
    throw new AppError(409, `Mỗi khoản chỉ lưu tối đa ${maxLoanPhotos} ảnh.`, 'LOAN_PHOTO_LIMIT');
  }
  response.json({ loan: publicLoan(current) });
});

loansRouter.get('/:id/photos/:photoId', async (request, response) => {
  const key = loanKey(request.user!.id, loanId.parse(request.params.id));
  const photoId = loanId.parse(request.params.photoId);
  const row = await LoanModel.findOne({ ...key, 'photos.id': photoId }).select('photos.$').lean();
  const photo = row?.photos?.[0];
  if (!photo) throw new AppError(404, 'Không tìm thấy ảnh đính kèm.', 'LOAN_PHOTO_NOT_FOUND');
  response.type('image/jpeg').send(Buffer.from(photo.jpeg, 'base64'));
});

loansRouter.delete('/:id/photos/:photoId', async (request, response) => {
  const key = loanKey(request.user!.id, loanId.parse(request.params.id));
  const photoId = loanId.parse(request.params.photoId);
  const row = await LoanModel.findOneAndUpdate(key, { $pull: { photos: { id: photoId, paymentId: { $exists: false } } } }, { new: true })
    .select(photoMetadataOnly).lean();
  if (!row) throw new AppError(404, 'Không tìm thấy khoản vay/mượn.', 'LOAN_NOT_FOUND');
  response.json({ loan: publicLoan(row) });
});
