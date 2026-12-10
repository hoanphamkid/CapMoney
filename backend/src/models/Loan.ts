import { model, Schema } from 'mongoose';
import { z } from 'zod';

export const loanId = z.string().uuid();
export const maxLoanAmount = 1_000_000_000_000;
export const loanAmount = z.number().int().positive().max(maxLoanAmount);
const date = z.iso.date();
const note = z.string().trim().max(500).default('');
export const loanWalletInput = z.string().regex(/^[a-f\d]{24}$/i).nullable().optional();

export const loanInput = z.object({
  kind: z.enum(['borrow', 'lend']),
  person: z.string().trim().min(1).max(100),
  amount: loanAmount,
  openedOn: date,
  dueOn: date.nullable(),
  note,
  walletId: loanWalletInput,
});

export const paymentInput = z.object({ id: loanId, amount: loanAmount, date, note, walletId: loanWalletInput });
export const maxLoanPhotos = 10;
export const loanPhotoInput = z.object({
  id: loanId,
  jpeg: z.base64().max(524_288).refine(value => value.startsWith('/9j/'), 'Ảnh JPEG không hợp lệ.'),
});
const storedLoanPhotoInput = loanPhotoInput.extend({ paymentId: loanId.optional() });
const photoList = z.array(storedLoanPhotoInput).max(maxLoanPhotos)
  .refine(photos => new Set(photos.map(photo => photo.id)).size === photos.length, 'Mã ảnh bị trùng.');
const photoUploads = z.array(loanPhotoInput.extend({ jpeg: loanPhotoInput.shape.jpeg.max(262_144) })).max(maxLoanPhotos)
  .refine(photos => new Set(photos.map(photo => photo.id)).size === photos.length, 'Mã ảnh bị trùng.').default([]);
export const loanCreateInput = loanInput.extend({ id: loanId, photos: photoUploads });
export const paymentEditInput = paymentInput.omit({ id: true }).extend({
  addPhotos: photoUploads,
  removePhotoIds: z.array(loanId).max(maxLoanPhotos).default([]),
});
export const loanSnapshot = loanInput.extend({
  id: loanId,
  payments: z.array(paymentInput).max(1000),
  photos: photoList.optional(),
  additionIds: z.array(loanId).optional(),
  additionTotal: loanAmount.optional(),
}).superRefine((loan, context) => {
  if (loan.dueOn && loan.dueOn < loan.openedOn) {
    context.addIssue({ code: 'custom', path: ['dueOn'], message: 'Hạn trả phải từ ngày phát sinh trở đi.' });
  }
  if ((loan.additionTotal ?? 0) >= loan.amount) {
    context.addIssue({ code: 'custom', path: ['amount'], message: 'Số tiền gốc phải lớn hơn tổng các lần cộng thêm.' });
  }
  const paymentIds = new Set(loan.payments.map(payment => payment.id));
  if (loan.payments.reduce((sum, payment) => sum + payment.amount, 0) > loan.amount
    || loan.payments.some(payment => payment.date < loan.openedOn)
    || paymentIds.size !== loan.payments.length) {
    context.addIssue({ code: 'custom', path: ['payments'], message: 'Lịch sử thanh toán chưa hợp lệ.' });
  }
  if (loan.photos?.some(photo => photo.paymentId && !paymentIds.has(photo.paymentId))) {
    context.addIssue({ code: 'custom', path: ['photos'], message: 'Ảnh đính kèm thiếu lần thanh toán tương ứng.' });
  }
});

type LoanSnapshot = z.infer<typeof loanSnapshot>;
type StoredLoan = Omit<LoanSnapshot, 'id'> & { _id: string; entryId: string; userId: string; paid: number };

const paymentSchema = new Schema<LoanSnapshot['payments'][number]>({
  id: { type: String, required: true },
  amount: { type: Number, required: true },
  date: { type: String, required: true },
  note: { type: String, default: '' },
  walletId: String,
}, { _id: false });

const photoSchema = new Schema<z.infer<typeof storedLoanPhotoInput>>({
  id: { type: String, required: true },
  jpeg: { type: String, required: true },
  paymentId: String,
}, { _id: false });

const schema = new Schema<StoredLoan>({
  _id: { type: String, required: true },
  userId: { type: String, required: true },
  entryId: { type: String, required: true },
  kind: { type: String, enum: ['borrow', 'lend'], required: true },
  person: { type: String, required: true },
  amount: { type: Number, required: true },
  openedOn: { type: String, required: true },
  dueOn: { type: String, default: null },
  note: { type: String, default: '' },
  paid: { type: Number, default: 0 },
  payments: { type: [paymentSchema], default: [] },
  photos: { type: [photoSchema], default: [] },
  additionIds: { type: [String], default: undefined },
  additionTotal: Number,
  walletId: String,
});
schema.index({ userId: 1, openedOn: -1 });

export const LoanModel = model('Loan', schema);

export function loanKey(userId: string, entryId: string) {
  return { _id: userId + ':' + entryId, userId, entryId };
}

export function publicLoan(loan: StoredLoan) {
  const { entryId, kind, person, amount, openedOn, dueOn, note, payments, photos, walletId } = loan;
  const attachments = (paymentId?: string) => {
    const selected = photos?.filter(photo => photo.paymentId === paymentId);
    return selected?.length ? selected.map(({ id }) => ({ id, url: `/api/loans/${entryId}/photos/${id}` })) : undefined;
  };
  return {
    id: entryId, kind, person, amount, openedOn, dueOn, note, walletId,
    payments: payments.map(payment => ({ id: payment.id, amount: payment.amount, date: payment.date, note: payment.note, walletId: payment.walletId, photos: attachments(payment.id) })),
    photos: attachments(),
  };
}

export function snapshotLoan(loan: StoredLoan): LoanSnapshot {
  const { entryId, kind, person, amount, openedOn, dueOn, note, payments, photos, additionIds, additionTotal, walletId } = loan;
  return { id: entryId, kind, person, amount, openedOn, dueOn, note, payments, photos: photos ?? [], additionIds, additionTotal, walletId };
}
