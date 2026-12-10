import { ImagePlus, Trash2, X } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import { countLoanPhotos, encodeLoanPhoto, loansApi, MAX_BATCH_JPEG_LENGTH, MAX_LOAN_PHOTOS, type Loan, type LoanPhoto } from '../services/loansApi';

export function LoanPhotos({ loan, onChange, onBusy }: {
  loan: Loan;
  onChange: (loan: Loan) => void;
  onBusy: (busy: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const photos = loan.photos ?? [];
  const photoCount = countLoanPhotos(loan);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (!files.length || pending.current) return;
    const available = MAX_LOAN_PHOTOS - photoCount;
    if (files.length > available) {
      setError(`Bạn có thể thêm tối đa ${available} ảnh nữa.`);
      setProgress('');
      return;
    }

    pending.current = true;
    onBusy(true);
    setError('');
    let saved = 0;
    try {
      for (const [index, file] of files.entries()) {
        setProgress(`Đang lưu ảnh ${index + 1}/${files.length}…`);
        const jpeg = await encodeLoanPhoto(file);
        const result = await loansApi.addPhoto(loan.id, { id: crypto.randomUUID(), jpeg });
        onChange(result.loan);
        saved++;
      }
      setProgress(`Đã thêm ${saved} ảnh.`);
    } catch (caught) {
      setProgress(saved ? `Đã thêm ${saved}/${files.length} ảnh.` : '');
      const message = caught instanceof Error ? caught.message : 'Chưa tải được ảnh.';
      setError(`Ảnh ${saved + 1}/${files.length}: ${message}`);
    } finally {
      pending.current = false;
      onBusy(false);
    }
  }

  async function remove(photoId: string) {
    if (pending.current) return;
    pending.current = true;
    onBusy(true);
    setError('');
    setProgress('');
    try {
      const result = await loansApi.removePhoto(loan.id, photoId);
      onChange(result.loan);
      setProgress('Đã xóa ảnh.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Chưa xóa được ảnh.');
    } finally {
      pending.current = false;
      onBusy(false);
    }
  }

  return (
    <section className="loans-photos" aria-label="Ảnh đính kèm">
      <div className="loans-photos-head">
        <h3>Ảnh đính kèm <small>{photoCount}/{MAX_LOAN_PHOTOS}</small></h3>
        <input ref={input} type="file" accept="image/*" multiple hidden aria-label="Chọn nhiều ảnh đính kèm" onChange={event => void upload(event)} />
        <button className="loans-secondary" type="button" disabled={photoCount >= MAX_LOAN_PHOTOS}
          onClick={() => input.current?.click()}><ImagePlus size={16} /> Thêm ảnh</button>
      </div>
      {!photos.length && <p className="loans-help">Có thể chọn nhiều ảnh biên nhận hoặc giấy vay trong một lần.</p>}
      <LoanPhotoGallery photos={photos} onRemove={photoId => void remove(photoId)} />
      {progress && <p className="loans-help" role="status">{progress}</p>}
      {error && <p className="loans-form-error" role="alert">{error}</p>}
    </section>
  );
}

export type DraftLoanPhoto = LoanPhoto & { jpeg?: string };

export function DraftLoanPhotos({ label, photos, otherPhotoCount = 0, onChange, onBusy }: {
  label: string;
  photos: DraftLoanPhoto[];
  otherPhotoCount?: number;
  onChange: (photos: DraftLoanPhoto[]) => void;
  onBusy: (busy: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');
  const available = MAX_LOAN_PHOTOS - otherPhotoCount - photos.length;

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (!files.length || pending.current) return;
    if (files.length > available) {
      setError(`Bạn có thể thêm tối đa ${available} ảnh nữa.`);
      return;
    }
    pending.current = true;
    onBusy(true);
    setError('');
    setProgress('Đang xử lý ảnh…');
    try {
      const added: DraftLoanPhoto[] = [];
      for (const file of files) {
        const jpeg = await encodeLoanPhoto(file, MAX_BATCH_JPEG_LENGTH);
        added.push({ id: crypto.randomUUID(), jpeg, url: `data:image/jpeg;base64,${jpeg}` });
      }
      onChange([...photos, ...added]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Chưa xử lý được ảnh.');
    } finally {
      setProgress('');
      onBusy(false);
      pending.current = false;
    }
  }

  return (
    <section className="loans-photos" aria-label={label}>
      <div className="loans-photos-head">
        <h3>{label} <small>{otherPhotoCount + photos.length}/{MAX_LOAN_PHOTOS}</small></h3>
        <input ref={input} type="file" accept="image/*" multiple hidden aria-label={`Chọn ${label.toLowerCase()}`} onChange={event => void choose(event)} />
        <button className="loans-secondary" type="button" disabled={available <= 0}
          onClick={() => input.current?.click()}><ImagePlus size={16} /> Thêm ảnh</button>
      </div>
      <LoanPhotoGallery photos={photos} onRemove={id => {
        onChange(photos.filter(photo => photo.id !== id));
        setError('');
      }} />
      {progress && <p className="loans-help" role="status">{progress}</p>}
      {error && <p className="loans-form-error" role="alert">{error}</p>}
    </section>
  );
}

export function LoanPhotoGallery({ photos, onRemove }: {
  photos: LoanPhoto[];
  onRemove?: (photoId: string) => void;
}) {
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const imageIndex = photos.findIndex(photo => photo.id === viewingId);
  const viewing = photos[imageIndex];
  if (!photos.length) return null;

  return (
    <>
      <ul className="loans-photo-list">
        {photos.map((photo, index) => (
          <li key={photo.id}>
            <button type="button" aria-label={`Xem ảnh ${index + 1}`} aria-pressed={photo.id === viewingId}
              onClick={() => { setViewingId(photo.id); setConfirmRemove(false); }}>
              <img src={photo.url} alt="" loading="lazy" />
            </button>
          </li>
        ))}
      </ul>
      {viewing && (
        <div className="loans-photo-viewer">
          <img src={viewing.url} alt={`Ảnh đính kèm ${imageIndex + 1}`} />
          <div className="loans-photo-actions">
            {confirmRemove ? (
              <>
                <span className="loans-help">Xóa ảnh này?</span>
                <button className="loans-secondary" type="button" onClick={() => setConfirmRemove(false)}>Giữ ảnh</button>
                <button className="loans-danger" type="button" onClick={() => onRemove?.(viewing.id)}>Xác nhận xóa ảnh</button>
              </>
            ) : (
              <>
                <button className="loans-secondary" type="button" onClick={() => setViewingId(null)}><X size={16} /> Đóng ảnh</button>
                {onRemove && <button className="loans-danger" type="button" onClick={() => setConfirmRemove(true)}><Trash2 size={16} /> Xóa ảnh</button>}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
