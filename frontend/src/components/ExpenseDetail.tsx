import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CalendarDays,
  Camera,
  Clock,
  Crop,
  Edit3,
  ExternalLink,
  ImageOff,
  ImagePlus,
  Images,
  Link2,
  LoaderCircle,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router-dom';
import type { CalendarEvent, Wallet } from '../services/api';
import { ApiError, api } from '../services/api';
import { getReceiptIllustrationSource } from '../services/receiptIllustration';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, ALL_CATEGORY_LABELS } from '../constants/categories';
import { ImageCropModal } from './ImageCropModal';
import { ReceiptImagePicker } from './ReceiptImagePicker';
import { TransferForm } from './WalletForms';

const categoryLabel = (value?: string) => ALL_CATEGORY_LABELS[value ?? 'other'] ?? 'Khác';
const isExternalImageUrl = (value?: string | null) => Boolean(value && /^https?:\/\//i.test(value));
void legacyCategoryLabel;

function IllustrationCredit({ href }: { href: string }) {
  return (
    <a className="receipt-image-source receipt-image-credit" href={href} target="_blank" rel="noreferrer">
      Tác giả và giấy phép ảnh <ExternalLink size={11} aria-hidden="true" />
    </a>
  );
}

export function ExpenseDetail({ event, wallets = [], onClose, onChanged }: { event: CalendarEvent; wallets?: Wallet[]; onClose: () => void; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [updatingPhoto, setUpdatingPhoto] = useState(false);
  const busy = deleting || updatingPhoto;
  const [photoError, setPhotoError] = useState('');
  const [pendingCropFile, setPendingCropFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const deleteTitleId = useId();
  const deleteDescriptionId = useId();

  useEffect(() => {
    if (confirmingDelete) cancelDeleteRef.current?.focus();
  }, [confirmingDelete]);

  const income = event.kind === 'income';
  const transfer = event.kind === 'transfer';
  const isMbBank = event.source === 'webhook_mbbank' || /MB Bank|MBBank/i.test(event.note ?? '');
  const imageFilePage = getReceiptIllustrationSource(event.imageUrl);
  const aiImage = event.imageOrigin === 'ai' && Boolean(event.imageUrl);

  const timeDisplay = useMemo(() => {
    if (event.transactionTime) return event.transactionTime;
    if (event.time) return event.time;
    if (event.createdAt) {
      try {
        const d = new Date(event.createdAt);
        return d.toTimeString().slice(0, 8);
      } catch {
        // Ignore
      }
    }
    return '';
  }, [event]);

  // Handle direct photo update from detail view (e.g. replacing MB receipt with real photo)
  const handleDirectPhotoChosen = (file: File) => {
    setPendingCropFile(file);
  };

  const handleApplyCroppedPhoto = async (cropped: File) => {
    setPendingCropFile(null);
    setUpdatingPhoto(true);
    setPhotoError('');
    try {
      await api.replaceTransactionImage(event.id, cropped);
      onChanged();
    } catch (error) {
      setPhotoError(error instanceof ApiError ? error.message : 'Không thể cập nhật ảnh. Vui lòng thử lại.');
    } finally {
      setUpdatingPhoto(false);
    }
  };

  if (pendingCropFile) {
    return (
      <ImageCropModal
        file={pendingCropFile}
        onCancel={() => setPendingCropFile(null)}
        onConfirm={handleApplyCroppedPhoto}
      />
    );
  }

  if (editing && transfer) {
    return <TransferForm transaction={event} wallets={wallets} onClose={() => setEditing(false)}
      onSaved={() => { setEditing(false); onChanged(); }} />;
  }

  if (editing) {
    return (
      <EditTransaction
        event={event}
        onCancel={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          onChanged();
        }}
      />
    );
  }

  const remove = async () => {
    if (deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api.deleteTransaction(event.id, event.revision);
      onClose();
      onChanged();
    } catch (error) {
      setDeleteError(error instanceof ApiError
        ? error.status === 401
          ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại rồi xóa giao dịch.'
          : error.message
        : 'Không thể xóa giao dịch. Vui lòng thử lại.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="detail-overlay" onClick={busy ? undefined : onClose}>
      <section className="expense-detail cm-spring-pop" aria-busy={busy} onClick={eventClick => eventClick.stopPropagation()}>
        <button className="detail-close" disabled={busy} onClick={onClose} aria-label="Đóng">
          <X size={18} />
        </button>

        {/* Source Badge & Time Stamp Ribbon */}
        <div className="cm-detail-source-ribbon">
          {isMbBank ? (
            <span className="cm-source-badge mbbank">
              <Sparkles size={12} /> MB Bank Auto
            </span>
          ) : aiImage || imageFilePage ? (
            <span className="cm-source-badge manual">
              <Images size={12} /> {aiImage ? 'Ảnh minh họa AI' : 'Ảnh minh họa'}
            </span>
          ) : event.imageUrl ? (
            <span className="cm-source-badge camera">
              <Camera size={12} /> Camera Real-time
            </span>
          ) : (
            <span className="cm-source-badge manual">
              <Edit3 size={12} /> Ghi chép
            </span>
          )}

          {timeDisplay && (
            <span className="cm-detail-time-chip">
              <Clock size={12} /> {timeDisplay}
            </span>
          )}
        </div>

        {/* Photo Card Container */}
        <div className="cm-detail-photo-stage">
          {event.imageUrl ? (
            <img className="detail-photo" src={event.imageUrl} alt="Ảnh giao dịch" referrerPolicy="no-referrer" />
          ) : (
            <div className="detail-no-photo">
              {transfer ? <ArrowLeftRight size={28} /> : <ImageOff size={28} />}
              <span>{transfer ? 'Chuyển tiền giữa các ví' : 'Giao dịch chưa có ảnh'}</span>
            </div>
          )}

          {/* Quick Snap/Replace Photo Button directly on Card */}
          {!transfer && !event.loanId && <button
            type="button"
            className="cm-detail-snap-btn"
            disabled={busy || confirmingDelete}
            onClick={() => fileInputRef.current?.click()}
            title={event.imageUrl ? 'Thay ảnh hóa đơn' : 'Gắn ảnh hóa đơn vào giao dịch'}
          >
            {updatingPhoto ? (
              <LoaderCircle size={14} className="spin" />
            ) : (
              <>
                <Camera size={14} />
                <span>{event.imageUrl ? (isMbBank ? 'Thay ảnh hóa đơn' : 'Thay ảnh') : 'Chụp / Gắn ảnh'}</span>
              </>
            )}
          </button>}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture={isMbBank ? undefined : 'environment'}
            aria-label="Tệp ảnh hóa đơn"
            style={{ display: 'none' }}
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) handleDirectPhotoChosen(f);
              e.target.value = '';
            }}
          />
        </div>
        {imageFilePage && <IllustrationCredit href={imageFilePage} />}
        {aiImage && isMbBank && <p className="receipt-image-selection receipt-image-credit"><Sparkles size={14} /> Ảnh minh họa AI</p>}

        <div className="detail-content">
          {photoError && <div className="capture-error" role="alert">{photoError}</div>}
          <span className={`detail-kind ${transfer ? 'transfer' : income ? 'income' : 'expense'}`}>
            {transfer ? <ArrowLeftRight size={14} /> : income ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}
            {transfer ? 'Chuyển ví' : income ? 'Thu nhập' : 'Chi tiêu'}
          </span>
          <h2>{formatMoney(event.amount ?? 0)}</h2>
          <p className="detail-note">{event.note || event.title}</p>
          <div className="detail-meta">
            <span>
              <CalendarDays size={14} /> {formatDate(event.dateKey)}
            </span>
            <span>{transfer ? 'Không tính vào tổng thu chi' : `Danh mục: ${categoryLabel(event.categoryId)}`}</span>
            {transfer && <><span>Từ ví: {wallets.find(wallet => wallet.id === event.walletId)?.name ?? 'Ví nguồn'}</span><span>Đến ví: {wallets.find(wallet => wallet.id === event.toWalletId)?.name ?? 'Ví nhận'}</span></>}
          </div>
          {event.loanId ? (
            <div className="detail-actions"><Link className="outline-button" to="/app/loans" onClick={onClose}>Mở sổ vay mượn</Link></div>
          ) : confirmingDelete ? (
            <div
              className="detail-delete-confirm"
              role="alertdialog"
              aria-labelledby={deleteTitleId}
              aria-describedby={deleteDescriptionId}
              aria-busy={deleting}
              onKeyDown={e => {
                if (e.key === 'Escape' && !deleting) {
                  e.stopPropagation();
                  setConfirmingDelete(false);
                  setDeleteError('');
                }
              }}
            >
              <h3 id={deleteTitleId}>Xóa giao dịch này?</h3>
              <p id={deleteDescriptionId}>Giao dịch sẽ bị xóa và số dư ví sẽ được hoàn tác.</p>
              {deleteError && <div className="capture-error" role="alert">{deleteError}</div>}
              <div className="detail-actions">
                <button ref={cancelDeleteRef} type="button" disabled={deleting} onClick={() => {
                  setConfirmingDelete(false);
                  setDeleteError('');
                }}>Hủy</button>
                <button type="button" className="danger" disabled={deleting} onClick={() => void remove()}>
                  {deleting ? <LoaderCircle size={14} className="spin" /> : <Trash2 size={14} />}
                  {deleting ? 'Đang xóa…' : 'Xác nhận xóa'}
                </button>
              </div>
            </div>
          ) : (
            <div className="detail-actions">
              <button type="button" disabled={busy} onClick={() => setEditing(true)}>
                <Edit3 size={14} /> Sửa chi tiết
              </button>
              <button type="button" className="danger" disabled={busy} onClick={() => setConfirmingDelete(true)}>
                <Trash2 size={14} /> Xóa
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function EditTransaction({
  event,
  onCancel,
  onSaved,
}: {
  event: CalendarEvent;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = useState(String(event.amount ?? ''));
  const [note, setNote] = useState(event.note ?? '');
  const [category, setCategory] = useState(event.categoryId ?? 'other');
  const [walletId, setWalletId] = useState(event.walletId ?? '');
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [loadingWallets, setLoadingWallets] = useState(true);
  const [walletError, setWalletError] = useState('');
  const [editingWalletName, setEditingWalletName] = useState(false);
  const [walletName, setWalletName] = useState('');
  const [renamingWallet, setRenamingWallet] = useState(false);
  const [type, setType] = useState<'expense' | 'income'>(event.kind === 'income' ? 'income' : 'expense');
  const [timeStr, setTimeStr] = useState(event.transactionTime || event.time || new Date().toTimeString().slice(0, 5));
  const [image, setImage] = useState<{ file: File; origin?: 'ai' } | null>(null);
  const [filePreview, setFilePreview] = useState('');
  const [imageUrl, setImageUrl] = useState(() => isExternalImageUrl(event.imageUrl) ? event.imageUrl ?? '' : '');
  const [pendingCropFile, setPendingCropFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api.wallets().then(result => {
      if (active) setWallets(result.wallets);
    }).catch(() => {
      if (active) setWalletError('Không tải được danh sách ví. Hãy mở lại phần chỉnh sửa để thử lại.');
    }).finally(() => {
      if (active) setLoadingWallets(false);
    });
    return () => { active = false; };
  }, []);

  const selectedWallet = wallets.find(wallet => wallet.id === walletId);
  const renameWallet = async () => {
    if (!selectedWallet || renamingWallet) return;
    if (!walletName.trim()) { setWalletError('Vui lòng nhập tên ví.'); return; }
    setRenamingWallet(true);
    setWalletError('');
    try {
      const result = await api.updateWallet(selectedWallet.id, { name: walletName.trim() });
      setWallets(current => current.map(wallet => wallet.id === result.wallet.id ? result.wallet : wallet));
      setEditingWalletName(false);
    } catch (caught) {
      setWalletError(caught instanceof ApiError ? caught.message : 'Không thể đổi tên ví. Vui lòng thử lại.');
    } finally { setRenamingWallet(false); }
  };

  const choosePhoto = (input: ChangeEvent<HTMLInputElement>) => {
    const file = input.target.files?.[0];
    if (file) setPendingCropFile(file);
    input.target.value = '';
  };

  useEffect(() => {
    if (!image) return;
    const url = URL.createObjectURL(image.file);
    setFilePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);
  const previewUrl = image ? filePreview : imageUrl || event.imageUrl || '';
  const imageFilePage = getReceiptIllustrationSource(previewUrl);
  const aiPreview = image ? image.origin === 'ai' : event.imageOrigin === 'ai' && previewUrl === event.imageUrl;

  const save = async () => {
    if (saving || renamingWallet) return;
    if (!walletId) { setError('Vui lòng chọn ví cho giao dịch.'); return; }
    setSaving(true);
    setError('');
    try {
      await api.updateTransaction(event.id, {
        type,
        amount: Number(amount.replace(/[^0-9]/g, '')),
        note,
        categoryId: category,
        walletId,
        expectedRevision: event.revision,
        transactionDate: event.dateKey,
        transactionTime: timeStr ? (timeStr.length === 5 ? `${timeStr}:00` : timeStr) : undefined,
        source: event.source === 'webhook_mbbank' ? event.source
          : (image ? image.origin !== 'ai' : event.source === 'camera') ? 'camera' : 'manual',
        image: image?.file,
        imageOrigin: image?.origin,
        imageUrl: image ? undefined : imageUrl.trim() || undefined,
      });
      onSaved();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Không thể cập nhật giao dịch.');
    } finally {
      setSaving(false);
    }
  };

  if (pendingCropFile) {
    return (
      <ImageCropModal
        file={pendingCropFile}
        onCancel={() => setPendingCropFile(null)}
        onConfirm={cropped => {
          setPendingCropFile(null);
          setImage({ file: cropped, origin: image?.file === pendingCropFile ? image.origin : undefined });
          setImageUrl('');
        }}
      />
    );
  }

  return (
    <div className="detail-overlay" onClick={onCancel}>
      <section className="reminder-modal edit-transaction cm-spring-pop" onClick={e => e.stopPropagation()}>
        <button className="detail-close" onClick={onCancel}>
          <X size={18} />
        </button>
        <p className="eyebrow dark">CHỈNH SỬA</p>
        <h2>Giao dịch ngày {event.dateKey.slice(-2)}</h2>
        {previewUrl && <img className="edit-thumb" src={previewUrl} alt="Ảnh giao dịch" referrerPolicy="no-referrer" />}
        {imageFilePage && <IllustrationCredit href={imageFilePage} />}
        {aiPreview && <p className="receipt-image-selection receipt-image-credit"><Sparkles size={14} /> Ảnh minh họa AI</p>}
        <label className="amount-field">
          <span>Số tiền</span>
          <input
            inputMode="numeric"
            value={Number(amount.replace(/[^0-9]/g, '') || '0').toLocaleString('vi-VN')}
            onChange={input => setAmount(input.target.value)}
          />
        </label>
        <div className="type-toggle">
          <button
            type="button"
            className={type === 'expense' ? 'active expense' : ''}
            onClick={() => setType('expense')}
          >
            <ArrowUpRight size={15} /> Chi tiêu
          </button>
          <button
            type="button"
            className={type === 'income' ? 'active income' : ''}
            onClick={() => setType('income')}
          >
            <ArrowDownLeft size={15} /> Thu nhập
          </button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <label className="select-field">
            <span>Giờ phát sinh</span>
            <input
              type="time"
              value={timeStr.slice(0, 5)}
              onChange={e => setTimeStr(e.target.value)}
            />
          </label>
          <label className="select-field">
            <span>Danh mục</span>
            <select value={category} onChange={input => setCategory(input.target.value)}>
              {(type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES).map(item => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="edit-wallet-field">
          <label className="select-field">
            <span>Ví của giao dịch</span>
            <select value={walletId} disabled={loadingWallets || saving || renamingWallet} onChange={input => {
              setWalletId(input.target.value);
              setEditingWalletName(false);
              setWalletError('');
            }}>
              {!walletId && <option value="">Chọn ví</option>}
              {walletId && !selectedWallet && <option value={walletId}>{loadingWallets ? 'Đang tải ví…' : 'Ví hiện tại'}</option>}
              {wallets.map(wallet => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}
            </select>
          </label>
          {selectedWallet && !editingWalletName && <button type="button" className="text-button" disabled={saving} onClick={() => {
            setWalletName(selectedWallet.name);
            setEditingWalletName(true);
            setWalletError('');
          }}>Đổi tên ví</button>}
          {editingWalletName && (
            <div className="edit-wallet-name">
              <label className="select-field"><span>Tên ví</span><input value={walletName} maxLength={80} disabled={renamingWallet} onChange={input => setWalletName(input.target.value)} /></label>
              <small>Tên này áp dụng cho mọi giao dịch dùng ví này.</small>
              <div className="detail-actions">
                <button type="button" disabled={renamingWallet} onClick={() => { setEditingWalletName(false); setWalletError(''); }}>Hủy đổi tên</button>
                <button type="button" disabled={renamingWallet || !walletName.trim()} onClick={() => void renameWallet()}>{renamingWallet ? 'Đang lưu…' : 'Lưu tên ví'}</button>
              </div>
            </div>
          )}
          {walletError && <div className="capture-error" role="alert">{walletError}</div>}
        </div>
        <label className="note-field">
          <span>Ghi chú</span>
          <textarea rows={2} value={note} onChange={input => setNote(input.target.value)} placeholder="Nhập ghi chú..." />
        </label>
        <div className="edit-photo-actions">
          <label className="replace-image">
            <ImagePlus size={15} /> Chọn từ album
            <input type="file" accept="image/*" aria-label="Chọn ảnh từ album" disabled={saving} onChange={choosePhoto} />
          </label>
          <label className="replace-image">
            <Camera size={15} /> Chụp ảnh
            <input
              type="file"
              accept="image/*"
              capture="environment"
              aria-label="Chụp ảnh mới"
              disabled={saving}
              onChange={choosePhoto}
            />
          </label>
          <label className="replace-image image-url-field">
            <Link2 size={15} /> Dùng link ảnh
            <input
              type="url"
              inputMode="url"
              value={imageUrl}
              placeholder="https://..."
              disabled={saving}
              onChange={input => {
                setImageUrl(input.target.value);
                if (input.target.value.trim()) setImage(null);
              }}
            />
          </label>
          {image && (
            <button
              type="button"
              className="replace-image"
              onClick={() => setPendingCropFile(image.file)}
            >
              <Crop size={15} /> Cắt lại
            </button>
          )}
        </div>
        <ReceiptImagePicker
          selectedImage={image?.origin === 'ai' ? image.file : undefined}
          disabled={saving}
          onSelect={file => {
            setImage({ file, origin: 'ai' });
            setImageUrl('');
          }}
        />
        {error && <div className="capture-error" role="alert">{error}</div>}
        <button className="save-expense" style={{ marginTop: 14, width: '100%' }} disabled={saving || loadingWallets || renamingWallet || editingWalletName} onClick={() => void save()}>
          {saving ? <LoaderCircle size={17} className="spin" /> : 'Lưu thay đổi'}
        </button>
      </section>
    </div>
  );
}

const categories = [
  { id: 'food', label: 'Ăn uống' },
  { id: 'shopping', label: 'Mua sắm' },
  { id: 'transport', label: 'Di chuyển' },
  { id: 'entertainment', label: 'Giải trí' },
  { id: 'bills', label: 'Hóa đơn' },
  { id: 'health', label: 'Sức khỏe' },
  { id: 'salary', label: 'Lương' },
  { id: 'bonus', label: 'Thưởng' },
  { id: 'investment', label: 'Đầu tư' },
  { id: 'gift', label: 'Được tặng' },
  { id: 'other', label: 'Khác' },
];

function formatMoney(amount: number) {
  return `${amount.toLocaleString('vi-VN')} ₫`;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('vi-VN', { day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date(`${value}T12:00:00`),
  );
}

function legacyCategoryLabel(value?: string) {
  return categories.reduce<Record<string, string>>((map, item) => ({ ...map, [item.id]: item.label }), {})[value ?? 'other'] ?? 'Khác';
}
