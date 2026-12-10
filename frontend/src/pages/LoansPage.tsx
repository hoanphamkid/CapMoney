import { ArrowDownLeft, ArrowUpRight, CalendarDays, ChevronRight, CircleCheck, Clock3, HandCoins, Pencil, Plus, Search, Trash2, WalletCards, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { DraftLoanPhotos, LoanPhotoGallery, LoanPhotos, type DraftLoanPhoto } from '../components/LoanPhotos';
import { ApiError, api, type Wallet } from '../services/api';
import { countLoanPhotos, loansApi, MAX_LOAN_AMOUNT, type Loan, type LoanDetails, type LoanKind, type LoanPayment, type LoanPaymentInput, type LoanPhotoUpload } from '../services/loansApi';
import './loans.css';

const moneyFormat = new Intl.NumberFormat('vi-VN');
const dateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
const kindLabels = { borrow: 'Đi vay', lend: 'Cho mượn' };
const money = (value: number) => moneyFormat.format(value) + ' ₫';
const prettyDate = (date: string) => date.split('-').reverse().join('/');
const outstanding = (loan: Loan) => loan.amount - loan.payments.reduce((total, payment) => total + payment.amount, 0);
const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/đ/g, 'd').trim();

type Status = 'open' | 'due' | 'done' | 'all';
type DetailAction = 'edit' | 'pay' | 'increase' | 'remove';
type Panel = { view: 'create'; kind: LoanKind }
  | { view: 'detail' | DetailAction; id: string }
  | { view: 'edit-payment' | 'remove-payment'; id: string; paymentId: string };

export function LoansPage() {
  const [loans, setLoans] = useState<Loan[]>([]);
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [kind, setKind] = useState<LoanKind | 'all'>('all');
  const [status, setStatus] = useState<Status>('open');
  const [query, setQuery] = useState('');
  const [panel, setPanel] = useState<Panel | null>(null);
  const requestVersion = useRef(0);
  const today = dateFormat.format(new Date());

  async function load() {
    const version = ++requestVersion.current;
    setLoading(true);
    setError('');
    try {
      const [result, walletResult] = await Promise.all([loansApi.list(), api.wallets().catch(() => null)]);
      if (version === requestVersion.current) {
        setLoans(result.loans);
        if (walletResult) setWallets(walletResult.wallets.filter(wallet => wallet.currency === 'VND'));
      }
    } catch (caught) {
      if (version === requestVersion.current) {
        setError(caught instanceof ApiError && caught.status === 401
          ? 'Hãy đăng nhập bằng tài khoản trên máy chủ để mở sổ vay mượn.'
          : 'Chưa tải được sổ vay mượn. Vui lòng thử lại.');
      }
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    return () => { requestVersion.current++; };
  }, []);

  const entries = loans.map(loan => ({ loan, remaining: outstanding(loan) }));
  const due = entries
    .filter(({ loan, remaining }) => remaining > 0 && loan.dueOn && loan.dueOn <= today)
    .sort((a, b) => (a.loan.dueOn ?? '').localeCompare(b.loan.dueOn ?? ''));
  const totals = entries.reduce((sum, { loan, remaining }) => {
    sum[loan.kind] += remaining;
    return sum;
  }, { borrow: 0, lend: 0 });
  const visible = (status === 'due' ? due : entries)
    .filter(({ loan, remaining }) => (kind === 'all' || loan.kind === kind)
      && (status !== 'open' || remaining > 0)
      && (status !== 'done' || remaining === 0)
      && normalize(loan.person + ' ' + loan.note).includes(normalize(query)));
  const selected = panel && 'id' in panel ? loans.find(loan => loan.id === panel.id) : undefined;
  const selectedPayment = panel && 'paymentId' in panel ? selected?.payments.find(payment => payment.id === panel.paymentId) : undefined;

  function updateLoan(loan: Loan) {
    setLoans(previous => previous.some(item => item.id === loan.id)
      ? previous.map(item => item.id === loan.id ? loan : item)
      : [loan, ...previous]);
  }

  function saved(loan: Loan, message: string) {
    updateLoan(loan);
    setPanel({ view: 'detail', id: loan.id });
    setNotice(message);
    void api.wallets().then(result => setWallets(result.wallets.filter(wallet => wallet.currency === 'VND'))).catch(() => {});
  }

  function add(kind: LoanKind) {
    setPanel({ view: 'create', kind });
    setNotice('');
  }

  return (
    <div className="loans-page">
      <header className="loans-heading">
        <div>
          <span className="loans-kicker"><HandCoins size={15} /> Sổ cá nhân</span>
          <h1>Vay &amp; cho mượn</h1>
        </div>
        <Link className="loans-wallet-link" to="/app/transactions"><WalletCards size={16} /> Sổ ví</Link>
      </header>

      <section className="loans-overview" aria-labelledby="loans-overview-title">
        <h2 id="loans-overview-title">Số tiền còn lại</h2>
        <div className="loans-totals">
          <div className="loans-total borrow">
            <span><ArrowUpRight size={16} /> Tôi cần trả</span>
            <strong>{loading || error ? '—' : money(totals.borrow)}</strong>
          </div>
          <div className="loans-total lend">
            <span><ArrowDownLeft size={16} /> Tôi cần thu</span>
            <strong>{loading || error ? '—' : money(totals.lend)}</strong>
          </div>
        </div>
        <div className="loans-actions">
          <button className="loans-primary" type="button" onClick={() => add('borrow')} disabled={loading || Boolean(error)}><Plus size={17} /> Ghi đi vay</button>
          <button className="loans-secondary" type="button" onClick={() => add('lend')} disabled={loading || Boolean(error)}><Plus size={17} /> Ghi cho mượn</button>
        </div>
      </section>

      {!loading && !error && due.length > 0 && (
        <button type="button" className="loans-due" onClick={() => { setStatus('due'); setKind('all'); setQuery(''); }}>
          <Clock3 size={19} />
          <span><strong>{due.length} khoản đến hạn hoặc quá hạn</strong><small>Xem các khoản cần xử lý</small></span>
          <ChevronRight size={16} />
        </button>
      )}

      <section className="loans-journal" aria-label="Các khoản vay và cho mượn" aria-busy={loading}>
        <div className="loans-journal-head">
          <h2>Các khoản của tôi</h2>
          <label className="loans-status">
            <span className="visually-hidden">Trạng thái khoản vay</span>
            <select value={status} onChange={event => setStatus(event.target.value as Status)}>
              <option value="open">Còn số dư</option>
              <option value="due">Đến hạn / Quá hạn</option>
              <option value="done">Đã hoàn tất</option>
              <option value="all">Mọi trạng thái</option>
            </select>
          </label>
        </div>

        <div className="loans-filters" role="group" aria-label="Loại khoản vay">
          <button type="button" aria-pressed={kind === 'all'} onClick={() => setKind('all')}>Tất cả</button>
          <button type="button" aria-pressed={kind === 'borrow'} onClick={() => setKind('borrow')}>Đi vay</button>
          <button type="button" aria-pressed={kind === 'lend'} onClick={() => setKind('lend')}>Cho mượn</button>
        </div>

        <label className="loans-search"><Search size={17} /><input value={query} onChange={event => setQuery(event.target.value)} aria-label="Tìm khoản vay" placeholder="Tìm tên hoặc ghi chú" /></label>
        {notice && <p className="loans-notice" role="status">{notice}</p>}
        {loading && <p className="loans-empty" role="status">Đang tải sổ vay mượn…</p>}
        {error && <div className="loans-empty"><p role="alert">{error}</p><button className="loans-secondary" type="button" onClick={() => void load()}>Thử lại</button></div>}
        {!loading && !error && (
          visible.length ? <div className="loans-list">
            {visible.map(({ loan, remaining }) => (
              <button key={loan.id} className="loans-row" type="button" onClick={() => { setNotice(''); setPanel({ view: 'detail', id: loan.id }); }}>
                <span className={'loans-row-icon ' + loan.kind}>
                  {remaining === 0 ? <CircleCheck size={19} /> : loan.kind === 'borrow' ? <ArrowUpRight size={19} /> : <ArrowDownLeft size={19} />}
                </span>
                <span className="loans-row-content">
                  <strong>{loan.person}</strong>
                  <small>{kindLabels[loan.kind]} từ ngày <time dateTime={loan.openedOn}>{prettyDate(loan.openedOn)}</time></small>
                  <small>{loanStatus(loan, remaining, today)}</small>
                </span>
                <span className="loans-row-balance"><strong>{money(remaining || loan.amount)}</strong><small>{remaining ? 'Còn lại' : 'Đã tất toán'}</small></span>
                <ChevronRight className="loans-row-chevron" size={15} />
              </button>
            ))}
          </div> : <p className="loans-empty">{loans.length ? 'Không có khoản nào phù hợp.' : 'Chưa có khoản nào. Ghi một khoản đi vay hoặc cho mượn để bắt đầu.'}</p>
        )}
      </section>

      {panel?.view === 'create' && (
        <LoanForm key="create" today={today} initialKind={panel.kind} wallets={wallets} onClose={() => setPanel(null)}
          onSave={async (id, details, { photos }) => saved((await loansApi.create(id, details, photos)).loan, 'Đã thêm khoản mới.')} />
      )}
      {selected && panel?.view === 'detail' && (
        <LoanDetail loan={selected} today={today} wallets={wallets} onClose={() => setPanel(null)}
          onAction={view => setPanel({ view, id: selected.id })}
          onEditPayment={paymentId => setPanel({ view: 'edit-payment', id: selected.id, paymentId })}
          onRemovePayment={paymentId => setPanel({ view: 'remove-payment', id: selected.id, paymentId })} />
      )}
      {selected && panel?.view === 'edit' && (
        <LoanForm key={'edit-' + selected.id} today={today} initialKind={selected.kind} loan={selected} wallets={wallets}
          onPhotosChanged={updateLoan}
          onClose={() => setPanel({ view: 'detail', id: selected.id })}
          onSave={async (id, details, { expectedAmount }) => saved((await loansApi.update(id, details, expectedAmount)).loan, 'Đã cập nhật thông tin.')} />
      )}
      {selected && panel?.view === 'increase' && (
        <IncreaseForm loan={selected} today={today} wallets={wallets} onClose={() => setPanel({ view: 'detail', id: selected.id })}
          onSave={async addition => saved((await loansApi.increase(selected.id, addition)).loan, 'Đã cộng số nợ.')} />
      )}
      {selected && (panel?.view === 'pay' || (panel?.view === 'edit-payment' && selectedPayment)) && (
        <PaymentForm key={selectedPayment?.id ?? selected.id} loan={selected} payment={selectedPayment} today={today} wallets={wallets}
          onClose={() => setPanel({ view: 'detail', id: selected.id })}
          onSave={async payment => {
            if (selectedPayment) saved((await loansApi.updatePayment(selected.id, payment)).loan, 'Đã sửa thanh toán.');
            else saved((await loansApi.pay(selected.id, payment)).loan, 'Đã ghi thanh toán.');
          }} />
      )}
      {selected && selectedPayment && panel?.view === 'remove-payment' && (
        <LoanDialog title="Xóa lần thanh toán?" onClose={() => setPanel({ view: 'detail', id: selected.id })}
          submitLabel="Xác nhận xóa" onSubmit={async () => {
            saved((await loansApi.removePayment(selected.id, selectedPayment.id)).loan, 'Đã xóa lần thanh toán.');
          }}>
          <p className="loans-help">Lần thanh toán {money(selectedPayment.amount)} ngày {prettyDate(selectedPayment.date)} sẽ bị xóa khỏi lịch sử.</p>
          <p className="loans-help">Số tiền còn lại sau khi xóa là <strong>{money(outstanding(selected) + selectedPayment.amount)}</strong>.</p>
          {Boolean(selectedPayment.photos?.length) && <p className="loans-help">Ảnh đính kèm của lần thanh toán này cũng sẽ bị xóa.</p>}
          <button className="loans-secondary" type="button" onClick={() => setPanel({ view: 'detail', id: selected.id })}>Hủy</button>
        </LoanDialog>
      )}
      {selected && panel?.view === 'remove' && (
        <LoanDialog title="Xóa khoản này?" onClose={() => setPanel({ view: 'detail', id: selected.id })}
          submitLabel="Xác nhận xóa" onSubmit={async () => {
            await loansApi.remove(selected.id);
            setLoans(previous => previous.filter(loan => loan.id !== selected.id));
            setPanel(null);
            setNotice('Đã xóa khoản chưa thanh toán.');
          }}>
          <p className="loans-help">Khoản {kindLabels[selected.kind].toLowerCase()} với {selected.person} sẽ bị xóa khỏi sổ.</p>
        </LoanDialog>
      )}
    </div>
  );
}

function loanStatus(loan: Loan, remaining: number, today: string) {
  if (remaining === 0) return 'Đã hoàn tất';
  if (!loan.dueOn) return 'Chưa đặt hạn';
  if (loan.dueOn === today) return 'Đến hạn hôm nay';
  const daysLeft = (Date.parse(loan.dueOn) - Date.parse(today)) / 86_400_000;
  if (daysLeft < 0) return `Quá hạn ${-daysLeft} ngày (${prettyDate(loan.dueOn)})`;
  return `Còn ${daysLeft} ngày đến hạn (${prettyDate(loan.dueOn)})`;
}

function LoanDetail({ loan, today, wallets, onClose, onAction, onEditPayment, onRemovePayment }: {
  loan: Loan;
  today: string;
  wallets: Wallet[];
  onClose: () => void;
  onAction: (view: DetailAction) => void;
  onEditPayment: (id: string) => void;
  onRemovePayment: (id: string) => void;
}) {
  const remaining = outstanding(loan);
  const paid = loan.amount - remaining;
  const walletName = (id: string) => wallets.find(wallet => wallet.id === id)?.name ?? 'Ví đã lưu trữ';
  return (
    <LoanDialog title={loan.person} onClose={onClose}>
      <p className="loans-detail-status">{kindLabels[loan.kind]} · {loanStatus(loan, remaining, today)}</p>
      <div className="loans-detail-money">
        <span>Số tiền gốc</span>
        <strong className="loans-principal-value">{money(loan.amount)}</strong>
        <div className="loans-detail-balances">
          <span>{loan.kind === 'borrow' ? 'Còn phải trả' : 'Còn phải thu'}<strong>{money(remaining)}</strong></span>
          <span>Đã thanh toán<strong>{money(paid)}</strong></span>
        </div>
        <progress aria-label="Tiến độ thanh toán" max={loan.amount} value={paid} />
      </div>
      <p className="loans-help"><CalendarDays size={15} /> Ngày phát sinh {prettyDate(loan.openedOn)}</p>
      {loan.walletId && <p className="loans-help"><WalletCards size={15} /> {walletName(loan.walletId)}</p>}
      {loan.note && <p className="loans-detail-note">{loan.note}</p>}
      {remaining > 0 && <button className="loans-primary" type="button" onClick={() => onAction('pay')}>{loan.kind === 'borrow' ? 'Ghi trả tiền' : 'Ghi nhận thu tiền'}</button>}
      <div className="loans-detail-actions">
        <button className="loans-secondary" type="button" onClick={() => onAction('increase')}><Plus size={16} /> Cộng số nợ</button>
        <button className="loans-secondary" type="button" onClick={() => onAction('edit')}>Sửa thông tin</button>
        {paid === 0 && <button className="loans-danger" type="button" onClick={() => onAction('remove')}>Xóa khoản</button>}
      </div>
      {loan.photos?.length ? (
        <section className="loans-photos" aria-label="Ảnh đính kèm">
          <h3>Ảnh đính kèm</h3>
          <LoanPhotoGallery photos={loan.photos} />
        </section>
      ) : null}
      <section className="loans-payments" aria-label="Lịch sử thanh toán">
        <h3>Lịch sử thanh toán</h3>
        {loan.payments.length ? <ul>
          {[...loan.payments].sort((a, b) => b.date.localeCompare(a.date)).map(payment => (
            <li key={payment.id}>
              <div className="loans-payment-summary">
                <span><time dateTime={payment.date}>{prettyDate(payment.date)}</time>{payment.note && <small>{payment.note}</small>}
                  {payment.walletId && <small>{walletName(payment.walletId)}</small>}</span>
                <div className="loans-payment-actions">
                  <strong>{money(payment.amount)}</strong>
                  <div className="loans-payment-buttons">
                    <button className="loans-secondary" type="button"
                      aria-label={`Sửa thanh toán ngày ${prettyDate(payment.date)}, ${money(payment.amount)}`} onClick={() => onEditPayment(payment.id)}>
                      <Pencil size={13} /> Sửa
                    </button>
                    <button className="loans-danger" type="button"
                      aria-label={`Xóa thanh toán ngày ${prettyDate(payment.date)}, ${money(payment.amount)}`} onClick={() => onRemovePayment(payment.id)}>
                      <Trash2 size={13} /> Xóa
                    </button>
                  </div>
                </div>
              </div>
              {payment.photos?.length ? <LoanPhotoGallery photos={payment.photos} /> : null}
            </li>
          ))}
        </ul> : <p className="loans-help">Chưa ghi khoản thanh toán nào.</p>}
      </section>
    </LoanDialog>
  );
}

function LoanForm({ today, initialKind, loan, wallets, onClose, onSave, onPhotosChanged }: {
  today: string; initialKind: LoanKind; loan?: Loan; onClose: () => void;
  wallets: Wallet[];
  onSave: (id: string, details: LoanDetails, options: { expectedAmount?: number; photos: LoanPhotoUpload[] }) => Promise<void>;
  onPhotosChanged?: (loan: Loan) => void;
}) {
  const [kind, setKind] = useState(initialKind);
  const [person, setPerson] = useState(loan?.person ?? '');
  const [amount, setAmount] = useState(loan ? String(loan.amount) : '');
  const [openedOn, setOpenedOn] = useState(loan?.openedOn ?? today);
  const [dueOn, setDueOn] = useState(loan?.dueOn ?? '');
  const [note, setNote] = useState(loan?.note ?? '');
  const [walletId, setWalletId] = useState(loan?.walletId ?? '');
  const [id] = useState(() => loan?.id ?? crypto.randomUUID());
  const [originalAmount] = useState(loan?.amount);
  const [photos, setPhotos] = useState<DraftLoanPhoto[]>([]);
  const [photosBusy, setPhotosBusy] = useState(false);

  return (
    <LoanDialog title={loan ? 'Sửa khoản vay/mượn' : kindLabels[kind]} onClose={onClose} locked={photosBusy} submitLabel={loan ? 'Lưu thay đổi' : 'Lưu khoản mới'}
      onSubmit={async () => {
        const value = Number(amount);
        if (!person.trim()) throw new Error('Hãy nhập tên người hoặc đơn vị.');
        if (!value || value > MAX_LOAN_AMOUNT) throw new Error('Số tiền phải từ 1 đến 1.000.000.000.000 ₫.');
        if (dueOn && dueOn < openedOn) throw new Error('Hạn trả phải từ ngày phát sinh trở đi.');
        if (loan && value < loan.amount - outstanding(loan)) throw new Error('Số tiền gốc phải bằng hoặc lớn hơn số đã thanh toán.');
        await onSave(id, { kind, person: person.trim(), amount: value, openedOn, dueOn: dueOn || null, note: note.trim(), walletId: walletId || null }, {
          expectedAmount: originalAmount,
          photos: photos.flatMap(photo => photo.jpeg ? [{ id: photo.id, jpeg: photo.jpeg }] : []),
        });
      }}>
      <label>Loại khoản<select value={kind} disabled={Boolean(loan?.payments.length)} onChange={event => setKind(event.target.value as LoanKind)}>
        <option value="borrow">Đi vay</option><option value="lend">Cho mượn</option>
      </select></label>
      <label>{kind === 'borrow' ? 'Vay từ ai?' : 'Cho ai mượn?'}<input required maxLength={100} value={person} onChange={event => setPerson(event.target.value)} placeholder="Tên người hoặc đơn vị" /></label>
      <AmountField label="Số tiền gốc" value={amount} onChange={setAmount} />
      <LoanWalletField label={kind === 'borrow' ? 'Ví nhận tiền vay' : 'Ví cho mượn'} wallets={wallets} value={walletId} onChange={setWalletId} />
      {loan && !loan.walletId && walletId && <p className="loans-help">Số tiền gốc sẽ được ghi vào ví đã chọn khi lưu.</p>}
      <div className="loans-date-fields">
        <label>Ngày phát sinh<input type="date" required value={openedOn} onChange={event => setOpenedOn(event.target.value)} /></label>
        <label>Hạn trả (tùy chọn)<input type="date" min={openedOn || undefined} value={dueOn} onChange={event => setDueOn(event.target.value)} /></label>
      </div>
      {!loan && <DraftLoanPhotos label="Ảnh đính kèm" photos={photos} onChange={setPhotos} onBusy={setPhotosBusy} />}
      <label>Ghi chú<textarea maxLength={500} rows={2} value={note} onChange={event => setNote(event.target.value)} /></label>
      {loan && onPhotosChanged && <LoanPhotos loan={loan} onChange={onPhotosChanged} onBusy={setPhotosBusy} />}
    </LoanDialog>
  );
}

function IncreaseForm({ loan, today, wallets, onClose, onSave }: {
  loan: Loan; today: string; wallets: Wallet[]; onClose: () => void;
  onSave: (addition: { id: string; amount: number; date: string; walletId?: string | null }) => Promise<void>;
}) {
  const [id] = useState(() => crypto.randomUUID());
  const [amount, setAmount] = useState('');
  const [walletId, setWalletId] = useState(wallets.some(wallet => wallet.id === loan.walletId) ? loan.walletId ?? '' : '');
  const value = Number(amount);
  const maximum = MAX_LOAN_AMOUNT - loan.amount;
  return (
    <LoanDialog title="Cộng số nợ" onClose={onClose} submitLabel="Cộng vào số nợ"
      onSubmit={async () => {
        if (!value) throw new Error('Số tiền cộng thêm phải lớn hơn 0.');
        if (value > maximum) throw new Error('Tổng số tiền gốc không được vượt quá ' + money(MAX_LOAN_AMOUNT) + '.');
        await onSave({ id, amount: value, date: today, walletId: walletId || null });
      }}>
      <p className="loans-help">{loan.person}</p>
      <div className="loans-detail-money">
        <span>Số tiền gốc hiện tại</span>
        <strong className="loans-principal-value">{money(loan.amount)}</strong>
      </div>
      <AmountField label="Số tiền cộng thêm" value={amount} onChange={setAmount} />
      <LoanWalletField label={loan.kind === 'borrow' ? 'Ví nhận tiền vay thêm' : 'Ví cho mượn thêm'} wallets={wallets} value={walletId} onChange={setWalletId} />
      {value > 0 && value <= maximum && (
        <div className="loans-detail-money">
          <span>Số tiền còn lại sau khi cộng</span>
          <strong>{money(outstanding(loan) + value)}</strong>
        </div>
      )}
    </LoanDialog>
  );
}

function PaymentForm({ loan, payment, today, wallets, onClose, onSave }: {
  loan: Loan; payment?: LoanPayment; today: string; wallets: Wallet[]; onClose: () => void; onSave: (data: LoanPaymentInput) => Promise<void>;
}) {
  const [id] = useState(() => payment?.id ?? crypto.randomUUID());
  const [amount, setAmount] = useState(payment ? String(payment.amount) : '');
  const [date, setDate] = useState(payment?.date ?? today);
  const [note, setNote] = useState(payment?.note ?? '');
  const [walletId, setWalletId] = useState(payment?.walletId ?? '');
  const [photos, setPhotos] = useState<DraftLoanPhoto[]>(payment?.photos ?? []);
  const [photosBusy, setPhotosBusy] = useState(false);
  const maximum = outstanding(loan) + (payment?.amount ?? 0);
  const otherPhotoCount = countLoanPhotos(loan) - (payment?.photos?.length ?? 0);
  const title = payment ? 'Sửa thanh toán' : loan.kind === 'borrow' ? 'Ghi trả tiền' : 'Ghi nhận thu tiền';
  return (
    <LoanDialog title={title} onClose={onClose} locked={photosBusy} submitLabel={payment ? 'Lưu thay đổi' : 'Lưu thanh toán'}
      onSubmit={async () => {
        const value = Number(amount);
        if (!value || value > maximum) throw new Error('Số tiền phải lớn hơn 0 và tối đa ' + money(maximum) + '.');
        const addPhotos = photos.flatMap(photo => photo.jpeg ? [{ id: photo.id, jpeg: photo.jpeg }] : []);
        const removePhotoIds = (payment?.photos ?? []).filter(original => !photos.some(photo => photo.id === original.id)).map(photo => photo.id);
        await onSave({ id, amount: value, date, note: note.trim(), walletId: walletId || null, addPhotos, removePhotoIds });
      }}>
      <p className="loans-help">{loan.person} · {payment ? 'Có thể ghi tối đa' : 'Còn lại'} {money(maximum)}</p>
      <AmountField label="Số tiền thanh toán" value={amount} onChange={setAmount} />
      <button className="loans-secondary" type="button" onClick={() => setAmount(String(maximum))}>
        {payment ? 'Điền số tiền tối đa' : 'Điền toàn bộ số còn lại'}
      </button>
      <label>Ngày thanh toán<input required type="date" min={loan.openedOn} max={today} value={date} onChange={event => setDate(event.target.value)} /></label>
      <LoanWalletField label={loan.kind === 'borrow' ? 'Ví trả nợ' : 'Ví nhận tiền trả nợ'} wallets={wallets} value={walletId} onChange={setWalletId} />
      <label>Ghi chú<textarea maxLength={500} rows={2} value={note} onChange={event => setNote(event.target.value)} /></label>
      <DraftLoanPhotos label="Ảnh thanh toán" photos={photos} otherPhotoCount={otherPhotoCount} onChange={setPhotos} onBusy={setPhotosBusy} />
    </LoanDialog>
  );
}

function LoanWalletField({ label, wallets, value, onChange }: {
  label: string; wallets: Wallet[]; value: string; onChange: (value: string) => void;
}) {
  return (
    <label>{label}<select value={value} onChange={event => onChange(event.target.value)}>
      <option value="">Chỉ ghi trong sổ vay mượn</option>
      {value && !wallets.some(wallet => wallet.id === value) && <option value={value}>Ví đã lưu trữ</option>}
      {wallets.map(wallet => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}
    </select></label>
  );
}

function AmountField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label>{label}<span className="loans-amount-field">
      <input required inputMode="numeric" value={value ? moneyFormat.format(Number(value)) : ''} placeholder="0"
        onChange={event => onChange(event.target.value.replace(/\D/g, '').slice(0, 13))} />
      <span aria-hidden="true">₫</span>
    </span></label>
  );
}

function LoanDialog({ title, children, onClose, onSubmit, submitLabel, locked = false }: {
  title: string; children: ReactNode; onClose: () => void; onSubmit?: () => Promise<void>; submitLabel?: string; locked?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onSubmit || pending.current || locked) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try { await onSubmit(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Vui lòng thử lại.'); }
    finally { pending.current = false; setBusy(false); }
  }

  return (
    <dialog ref={dialog} className="loans-dialog" aria-label={title} onCancel={event => { event.preventDefault(); if (!busy && !locked) onClose(); }}>
      <form className="loans-dialog-content" onSubmit={event => void submit(event)}>
        <header><h2>{title}</h2><button type="button" className="loans-close" onClick={onClose} disabled={busy || locked} aria-label="Đóng"><X size={20} /></button></header>
        <fieldset disabled={busy || locked}>{children}</fieldset>
        {error && <p className="loans-form-error" role="alert">{error}</p>}
        {submitLabel && <button className="loans-primary" type="submit" disabled={busy || locked}>{busy ? 'Đang lưu…' : submitLabel}</button>}
      </form>
    </dialog>
  );
}
