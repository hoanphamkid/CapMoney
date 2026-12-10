import { authenticatedRequest } from './api';

export type LoanKind = 'borrow' | 'lend';
export type LoanDetails = {
  kind: LoanKind;
  person: string;
  amount: number;
  openedOn: string;
  dueOn: string | null;
  note: string;
  walletId?: string | null;
};
export type LoanPhoto = { id: string; url: string };
export type LoanPayment = { id: string; amount: number; date: string; note: string; photos?: LoanPhoto[]; walletId?: string | null };
export type LoanPhotoUpload = { id: string; jpeg: string };
export type LoanPaymentInput = Omit<LoanPayment, 'photos'> & {
  addPhotos: LoanPhotoUpload[];
  removePhotoIds: string[];
};
export type Loan = LoanDetails & { id: string; payments: LoanPayment[]; photos?: LoanPhoto[] };
export const MAX_LOAN_AMOUNT = 1_000_000_000_000;
export const MAX_LOAN_PHOTOS = 10;
const MAX_JPEG_LENGTH = 524_288;
export const MAX_BATCH_JPEG_LENGTH = 262_144;
const loanDateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });

export function loanTodayKey() {
  return loanDateFormat.format(new Date());
}

export function outstanding(loan: Loan) {
  return loan.amount - loan.payments.reduce((total, payment) => total + payment.amount, 0);
}

export function countLoanPhotos(loan: Loan) {
  return (loan.photos?.length ?? 0) + loan.payments.reduce((sum, payment) => sum + (payment.photos?.length ?? 0), 0);
}

export const loansApi = {
  list: (signal?: AbortSignal) => authenticatedRequest<{ loans: Loan[] }>('/loans', { signal }),
  create: (id: string, details: LoanDetails, photos: LoanPhotoUpload[]) => authenticatedRequest<{ loan: Loan }>('/loans', {
    method: 'POST', body: JSON.stringify({ id, ...details, photos }),
  }),
  update: (id: string, details: LoanDetails, expectedAmount?: number) => authenticatedRequest<{ loan: Loan }>(`/loans/${id}`, {
    method: 'PATCH', body: JSON.stringify({ ...details, expectedAmount }),
  }),
  increase: (id: string, addition: { id: string; amount: number; date: string; walletId?: string | null }) => authenticatedRequest<{ loan: Loan }>(`/loans/${id}/additions`, {
    method: 'POST', body: JSON.stringify(addition),
  }),
  pay: (id: string, payment: LoanPaymentInput) => authenticatedRequest<{ loan: Loan }>(`/loans/${id}/payments`, {
    method: 'POST', body: JSON.stringify(payment),
  }),
  updatePayment: (id: string, { id: paymentId, ...payment }: LoanPaymentInput) => authenticatedRequest<{ loan: Loan }>(`/loans/${id}/payments/${paymentId}`, {
    method: 'PATCH', body: JSON.stringify(payment),
  }),
  removePayment: (id: string, paymentId: string) => authenticatedRequest<{ loan: Loan }>(`/loans/${id}/payments/${paymentId}`, {
    method: 'DELETE',
  }),
  addPhoto: (id: string, photo: LoanPhotoUpload) => authenticatedRequest<{ loan: Loan }>(`/loans/${id}/photos`, {
    method: 'POST', body: JSON.stringify(photo),
  }),
  removePhoto: (id: string, photoId: string) => authenticatedRequest<{ loan: Loan }>(`/loans/${id}/photos/${photoId}`, {
    method: 'DELETE',
  }),
  remove: (id: string) => authenticatedRequest<void>(`/loans/${id}`, { method: 'DELETE' }),
};

export async function encodeLoanPhoto(file: File, maxJpegLength = MAX_JPEG_LENGTH) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => {
      throw new Error('Không đọc được ảnh. Hãy thử chọn ảnh JPG, PNG hoặc WEBP.');
    });

    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Thiết bị chưa thể xử lý ảnh.');

    for (const maxDimension of [1600, 1200, 900, 720, 600]) {
      const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.83);
      const jpeg = dataUrl.slice('data:image/jpeg;base64,'.length);
      if (dataUrl.startsWith('data:image/jpeg;base64,') && jpeg.length <= maxJpegLength) return jpeg;
    }
    throw new Error('Ảnh vẫn quá lớn sau khi thu gọn. Hãy chọn ảnh nhỏ hơn.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
