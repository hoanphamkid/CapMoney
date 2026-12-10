import { ArrowUpRight, BusFront, CalendarDays, Camera, ChevronLeft, ChevronRight, Clock, Copy, HeartPulse, House, Image, KeyRound, LogOut, Pencil, ReceiptText, Search, ShieldCheck, ShoppingBag, Sparkles, Tag, Trash2, UsersRound, Utensils, WalletCards, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AccountAvatar } from '../components/AccountAvatar';
import { CATEGORY_LABELS, normalizeCategoryId } from '../constants/categories';
import { useAuth } from '../contexts/AuthContext';
import { adminReceiptUrl, ApiError, authenticatedRequest, fetchAdminReceipt, type Transaction } from '../services/api';
import './admin.css';

type AdminUser = { id: string; name: string; email: string };
type Receipt = { path: string } | { url: string };
type Expense = {
  id: string; dateKey: string; transactionTime?: string; note: string; categoryId: string;
  currency: string; amountMinor: number; status: 'posted' | 'planned' | 'cancelled';
  source?: Transaction['source'];
  receipt: Receipt | null;
};
type ReceiptDetails = { expense: Expense; receipt: Receipt; category: string };
type PageInfo = { total: number; pageSize: number };
type UsersPage = PageInfo & { users: AdminUser[] };
type ExpensesPage = PageInfo & {
  user: AdminUser;
  canDelete: boolean;
  canResetPassword: boolean;
  expenses: Expense[];
  summary: { currency: string; spentMinor: number }[];
};
type DateRange = { from: string; to: string };
type RequestState<T> = { url: string; attempt: number } & ({ data: T; error?: never } | { error: string; data?: never });

const emptyRange: DateRange = { from: '', to: '' };
const number = new Intl.NumberFormat('vi-VN');
const receiptDate = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'long', timeZone: 'UTC' });
const passwordExpiry = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });
const expenseStatuses = { posted: null, planned: 'Dự kiến', cancelled: 'Đã hủy' };
const expenseSources = {
  manual: { label: 'Ghi chép', icon: Pencil },
  camera: { label: 'Ảnh chụp', icon: Camera },
  webhook_mbbank: { label: 'MB Bank Auto', icon: Sparkles },
};
const categoryIcons = {
  food: Utensils, shopping: ShoppingBag, beauty: Sparkles, household: House,
  transport: BusFront, bills: ReceiptText, health: HeartPulse,
};

function money(amountMinor: number, currency = 'VND') {
  const amount = amountMinor / 100;
  return /^[A-Z]{3}$/.test(currency)
    ? amount.toLocaleString('vi-VN', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2 })
    : `${number.format(amount)} ${currency}`;
}

function useAdminRequest<T>(url: string, revision = 0) {
  const [state, setState] = useState<RequestState<T> | null>(null);
  const [retries, setRetries] = useState(0);
  const attempt = retries + revision;
  useEffect(() => {
    const controller = new AbortController();
    void authenticatedRequest<T>(url, { signal: controller.signal })
      .then(data => {
        if (!controller.signal.aborted) setState({ url, attempt, data });
      })
      .catch(error => {
        if (!controller.signal.aborted) {
          setState({ url, attempt, error: error instanceof ApiError ? error.message : 'Không tải được dữ liệu.' });
        }
      });
    return () => controller.abort();
  }, [url, attempt]);

  const current = state?.url === url && state.attempt === attempt ? state : null;
  return { data: current?.data, error: current?.error, loading: !current, retry: () => setRetries(value => value + 1) };
}

export function AdminPage() {
  const { logout } = useAuth();
  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null);
  const [mobileView, setMobileView] = useState<'users' | 'expenses'>('users');
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  const [directoryRevision, setDirectoryRevision] = useState(0);
  const [deletedName, setDeletedName] = useState('');
  const selectedId = selectedUser?.id;

  useEffect(() => {
    if (!selectedId && deletedName) {
      document.getElementById('cm-admin-users')?.focus();
      return;
    }
    if (!selectedId || !window.matchMedia('(max-width: 880px)').matches) return;
    const heading = mobileView === 'users' ? 'cm-admin-users' : 'cm-admin-expense-title';
    document.getElementById(heading)?.focus();
  }, [mobileView, selectedId, deletedName]);

  const signOut = async () => {
    setSigningOut(true);
    setSignOutError(false);
    try { await logout(); }
    catch { setSignOutError(true); }
    finally { setSigningOut(false); }
  };

  return (
    <div className="cm-admin">
      <header className="cm-admin-hero">
        <div className="cm-admin-hero-top">
          <span className="cm-admin-brand"><ShieldCheck size={16} aria-hidden="true" /> Quản trị CapMoney</span>
          <button type="button" className="cm-admin-button cm-admin-signout" disabled={signingOut} onClick={() => void signOut()}>
            <LogOut size={16} aria-hidden="true" /> {signingOut ? 'Đang đăng xuất…' : 'Đăng xuất'}
          </button>
        </div>
        <h1>Quản lý chi tiêu</h1>
        <div className="cm-admin-hero-art" aria-hidden="true"><ReceiptText /></div>
      </header>

      {signOutError && <p className="cm-admin-error" role="alert">Đăng xuất chưa thành công. Vui lòng thử lại.</p>}
      {deletedName && <p className="cm-admin-delete-notice" role="status">Đã xóa tài khoản {deletedName}.</p>}
      <div className="cm-admin-workspace" data-mobile-view={mobileView}>
        <UserDirectory
          selectedId={selectedId}
          revision={directoryRevision}
          onSelect={user => { setSelectedUser(user); setMobileView('expenses'); setDeletedName(''); }}
          onReturn={() => setMobileView('expenses')}
        />
        {selectedUser ? (
          <UserExpenses key={selectedUser.id} user={selectedUser} onChooseUser={() => setMobileView('users')} onDeleted={user => {
            setSelectedUser(null);
            setMobileView('users');
            setDirectoryRevision(value => value + 1);
            setDeletedName(user.name);
          }} />
        ) : (
          <section className="cm-admin-panel cm-admin-placeholder" aria-label="Chi tiêu người dùng">
            <div className="cm-admin-placeholder-art" aria-hidden="true"><UsersRound size={33} /><ReceiptText size={23} /></div>
            <h2>Chọn người dùng để xem chi tiêu</h2>
          </section>
        )}
      </div>
    </div>
  );
}

function UserDirectory({ selectedId, revision, onSelect, onReturn }: { selectedId?: string; revision: number; onSelect: (user: AdminUser) => void; onReturn: () => void }) {
  const [input, setInput] = useState('');
  const [filter, setFilter] = useState({ query: '', page: 1, revision });
  const page = filter.revision === revision ? filter.page : 1;
  const query = new URLSearchParams({ page: String(page), q: filter.query });
  const { data, error, loading, retry } = useAdminRequest<UsersPage>(`/admin/users?${query}`, revision);

  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFilter({ query: input.trim(), page: 1, revision });
  };

  return (
    <section id="cm-admin-directory" className="cm-admin-panel cm-admin-directory" aria-labelledby="cm-admin-users" aria-busy={loading}>
      <div className="cm-admin-panel-head">
        <h2 id="cm-admin-users" tabIndex={-1}><UsersRound size={19} aria-hidden="true" /> Người dùng</h2>
        {data && <span className="cm-admin-user-count">{number.format(data.total)}</span>}
        {selectedId && <button type="button" className="cm-admin-button cm-admin-mobile-action" aria-controls="cm-admin-expenses" onClick={onReturn}>Chi tiêu <ChevronRight size={15} aria-hidden="true" /></button>}
      </div>
      <form className="cm-admin-search" onSubmit={search}>
        <input type="search" value={input} maxLength={100} placeholder="Tìm tên hoặc email" aria-label="Tìm người dùng" onChange={event => setInput(event.target.value)} />
        <button className="cm-admin-button" type="submit" aria-label="Tìm kiếm"><Search size={17} aria-hidden="true" /></button>
      </form>
      {loading && <p className="cm-admin-message" role="status">Đang tải người dùng…</p>}
      {error && <RequestError message={error} retry={retry} />}
      {data && (
        <>
          {data.users.length ? (
            <ul className="cm-admin-users">
              {data.users.map((user, index) => (
                <li key={user.id}>
                  <button type="button" data-tone={index % 3} aria-pressed={selectedId === user.id} onClick={() => onSelect(user)}>
                    <AccountAvatar className="cm-admin-user-icon" name={user.name} />
                    <span><strong>{user.name}</strong><small>{user.email}</small></span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="cm-admin-message">Không tìm thấy người dùng.</p>}
          <Pagination page={page} info={data} onChange={nextPage => setFilter(current => ({ ...current, page: nextPage, revision }))} />
        </>
      )}
    </section>
  );
}

function UserExpenses({ user, onChooseUser, onDeleted }: { user: AdminUser; onChooseUser: () => void; onDeleted: (user: AdminUser) => void }) {
  const [draft, setDraft] = useState<DateRange>(emptyRange);
  const [filter, setFilter] = useState({ ...emptyRange, page: 1 });
  const [dateError, setDateError] = useState('');
  const [userToDelete, setUserToDelete] = useState<AdminUser | null>(null);
  const [userToReset, setUserToReset] = useState<AdminUser | null>(null);
  const params = new URLSearchParams({ page: String(filter.page) });
  if (filter.from) params.set('from', filter.from);
  if (filter.to) params.set('to', filter.to);
  const { data, error, loading, retry } = useAdminRequest<ExpensesPage>(`/admin/users/${encodeURIComponent(user.id)}/expenses?${params}`);

  const applyDates = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (draft.from && draft.to && draft.from > draft.to) {
      setDateError('Ngày kết thúc phải từ ngày bắt đầu trở đi.');
      return;
    }
    setDateError('');
    setFilter({ ...draft, page: 1 });
  };

  const changeDate = (key: keyof DateRange, value: string) => {
    setDraft(current => ({ ...current, [key]: value }));
    setDateError('');
  };

  return (
    <section id="cm-admin-expenses" className="cm-admin-panel cm-admin-expenses" aria-labelledby="cm-admin-expense-title" aria-busy={loading}>
      <header className="cm-admin-expense-head">
        <AccountAvatar className="cm-admin-user-icon" name={data?.user.name ?? user.name} />
        <div className="cm-admin-selected-user">
          <h2 id="cm-admin-expense-title" tabIndex={-1}>{data?.user.name ?? user.name}</h2>
          <p>{data?.user.email ?? user.email}</p>
        </div>
        <button type="button" className="cm-admin-button cm-admin-mobile-action" aria-controls="cm-admin-directory" onClick={onChooseUser}>
          <UsersRound size={15} aria-hidden="true" /> Đổi người dùng
        </button>
      </header>
      {data && (data.canResetPassword || data.canDelete) && (
        <div className="cm-admin-account-actions">
          {data.canResetPassword && <button type="button" className="cm-admin-button" aria-haspopup="dialog" onClick={event => {
            event.currentTarget.focus({ preventScroll: true });
            setUserToReset(data.user);
          }}><KeyRound size={16} aria-hidden="true" /> Đặt lại mật khẩu</button>}
          {data.canDelete && <button type="button" className="cm-admin-button cm-admin-delete-button" aria-haspopup="dialog" onClick={event => {
            event.currentTarget.focus({ preventScroll: true });
            setUserToDelete(data.user);
          }}><Trash2 size={16} aria-hidden="true" /> Xóa tài khoản</button>}
        </div>
      )}
      {data && (
        <dl className="cm-admin-summary">
          <div className="cm-admin-summary-spend">
            <dt><WalletCards size={17} aria-hidden="true" /> Tổng đã chi</dt>
            {data.summary.length ? data.summary.map(item => (
              <dd key={item.currency}>{money(item.spentMinor, item.currency)}</dd>
            )) : <dd>{money(0)}</dd>}
          </div>
          <div className="cm-admin-summary-count">
            <dt><ReceiptText size={17} aria-hidden="true" /> Số khoản chi</dt>
            <dd>{number.format(data.total)}</dd>
          </div>
        </dl>
      )}
      <form className="cm-admin-date-filter" onSubmit={applyDates} aria-label="Lọc chi tiêu theo ngày">
        <label>Từ ngày<input type="date" max="9999-12-31" value={draft.from} onChange={event => changeDate('from', event.target.value)} /></label>
        <label>Đến ngày<input type="date" max="9999-12-31" value={draft.to} onChange={event => changeDate('to', event.target.value)} /></label>
        <button className="cm-admin-button cm-admin-primary" type="submit">Áp dụng</button>
        {(draft.from || draft.to || filter.from || filter.to) && (
          <button className="cm-admin-button" type="button" onClick={() => {
            setDraft(emptyRange);
            setFilter({ ...emptyRange, page: 1 });
            setDateError('');
          }}>Bỏ lọc</button>
        )}
        {dateError && <p className="cm-admin-error" role="alert">{dateError}</p>}
      </form>
      {loading && <p className="cm-admin-message" role="status">Đang tải chi tiêu…</p>}
      {error && <RequestError message={error} retry={retry} />}
      {data && (
        <>
          {data.expenses.length ? <ExpenseTable expenses={data.expenses} /> : (
            <p className="cm-admin-message cm-admin-empty-expenses"><ReceiptText size={23} aria-hidden="true" /> {filter.from || filter.to ? 'Không có khoản chi trong khoảng ngày đã chọn.' : 'Người dùng này chưa có khoản chi.'}</p>
          )}
          <Pagination page={filter.page} info={data} onChange={page => setFilter(current => ({ ...current, page }))} />
        </>
      )}
      {userToDelete && <DeleteAccountDialog user={userToDelete} onClose={refresh => {
        setUserToDelete(null);
        if (refresh) retry();
      }} onDeleted={onDeleted} />}
      {userToReset && <ResetPasswordDialog user={userToReset} onClose={() => setUserToReset(null)} />}
    </section>
  );
}

function ResetPasswordDialog({ user, onClose }: { user: AdminUser; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ temporaryPassword: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    if (result) passwordRef.current?.focus();
  }, [result]);

  function close() {
    if (pending) return;
    dialogRef.current?.close();
    onClose();
  }

  async function reset() {
    if (pending || result) return;
    setPending(true);
    setError('');
    try {
      setResult(await authenticatedRequest<{ temporaryPassword: string; expiresAt: string }>(`/admin/users/${encodeURIComponent(user.id)}/password-reset`, {
        method: 'POST', body: JSON.stringify({ confirm: true }),
      }));
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Chưa đặt lại được mật khẩu. Vui lòng thử lại.');
    } finally {
      setPending(false);
    }
  }

  async function copyPassword() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.temporaryPassword);
      setCopied(true);
    } catch {
      passwordRef.current?.focus();
      passwordRef.current?.select();
    }
  }

  return (
    <dialog ref={dialogRef} className="cm-admin-dialog cm-admin-account-dialog" aria-labelledby="cm-admin-reset-title"
      onCancel={event => { event.preventDefault(); close(); }}>
      <h2 id="cm-admin-reset-title">{result ? 'Mật khẩu tạm đã tạo' : 'Đặt lại mật khẩu?'}</h2>
      <p className="cm-admin-account-identity"><strong>{user.name}</strong><span>{user.email}</span></p>
      {result ? (
        <>
          <p>Chuyển mật khẩu tạm cho chủ tài khoản. Họ sẽ đặt mật khẩu riêng khi đăng nhập.</p>
          <div className="cm-admin-temporary-password">
            <input ref={passwordRef} aria-label="Mật khẩu tạm" value={result.temporaryPassword} readOnly autoComplete="off" spellCheck={false}
              onFocus={event => event.currentTarget.select()} />
            <button type="button" className="cm-admin-button" onClick={() => void copyPassword()}><Copy size={16} aria-hidden="true" /> Sao chép</button>
          </div>
          <p>Hết hạn lúc <time dateTime={result.expiresAt}>{passwordExpiry.format(new Date(result.expiresAt))}</time>.</p>
          {copied && <p role="status">Đã sao chép mật khẩu tạm.</p>}
        </>
      ) : <p>Thao tác này tạo mật khẩu tạm và đăng xuất tài khoản khỏi các phiên hiện tại.</p>}
      {error && <p className="cm-admin-error" role="alert">{error}</p>}
      <div className="cm-admin-dialog-actions">
        <button type="button" className="cm-admin-button" onClick={close} disabled={pending}>{result ? 'Đóng' : 'Hủy'}</button>
        {!result && <button type="button" className="cm-admin-button cm-admin-primary" onClick={() => void reset()} disabled={pending}>
          {pending ? 'Đang tạo…' : 'Tạo mật khẩu tạm'}
        </button>}
      </div>
    </dialog>
  );
}

function DeleteAccountDialog({ user, onClose, onDeleted }: {
  user: AdminUser; onClose: (refresh: boolean) => void; onDeleted: (user: AdminUser) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const hasReceipts = error?.code === 'ACCOUNT_HAS_RECEIPTS';

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  function close() {
    if (deleting) return;
    dialogRef.current?.close();
    onClose(hasReceipts);
  }

  async function remove() {
    setDeleting(true);
    setError(null);
    try {
      await authenticatedRequest(`/admin/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' });
      dialogRef.current?.close();
      onDeleted(user);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause : new ApiError(500, 'DELETE_FAILED', 'Không xóa được tài khoản. Vui lòng thử lại.'));
      setDeleting(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="cm-admin-dialog cm-admin-account-dialog" role="alertdialog"
      aria-labelledby="cm-admin-delete-title" aria-describedby="cm-admin-delete-description"
      onCancel={event => { event.preventDefault(); close(); }}>
      <h2 id="cm-admin-delete-title">Xóa tài khoản?</h2>
      <p className="cm-admin-account-identity"><strong>{user.name}</strong><span>{user.email}</span></p>
      <p id="cm-admin-delete-description">Tài khoản sẽ bị gỡ khỏi danh sách và mất quyền đăng nhập. Dữ liệu tài chính được giữ lại.</p>
      {error && <p className="cm-admin-error" role="alert">{error.message}</p>}
      <div className="cm-admin-dialog-actions">
        <button type="button" className="cm-admin-button" onClick={close} disabled={deleting}>{hasReceipts ? 'Đóng' : 'Hủy'}</button>
        {!hasReceipts && <button type="button" className="cm-admin-button cm-admin-delete-button" onClick={() => void remove()} disabled={deleting}>
          {deleting ? 'Đang xóa…' : 'Xác nhận xóa'}
        </button>}
      </div>
    </dialog>
  );
}

function ExpenseTable({ expenses }: { expenses: Expense[] }) {
  const [selectedReceipt, setSelectedReceipt] = useState<ReceiptDetails | null>(null);
  return (
    <>
      <table className="cm-admin-table" role="table" aria-labelledby="cm-admin-history-title">
        <caption id="cm-admin-history-title" className="cm-admin-table-caption"><span><ReceiptText size={18} aria-hidden="true" /> Lịch sử chi tiêu</span></caption>
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader">Khoản chi</th>
            <th scope="col" role="columnheader" className="cm-admin-expense-date">Ngày</th>
            <th scope="col" role="columnheader" className="cm-admin-expense-amount">Số tiền</th>
            <th scope="col" role="columnheader" className="cm-admin-expense-receipt">Ảnh bill</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {expenses.map(expense => {
            const categoryId = normalizeCategoryId(expense.categoryId);
            const category = Object.hasOwn(CATEGORY_LABELS, categoryId) ? CATEGORY_LABELS[categoryId] : 'Khác';
            const CategoryIcon = Object.hasOwn(categoryIcons, categoryId) ? categoryIcons[categoryId as keyof typeof categoryIcons] : ArrowUpRight;
            const status = expenseStatuses[expense.status];
            const label = expense.note || category;
            const receipt = expense.receipt;
            return (
              <tr key={expense.id} role="row">
                <td role="cell">
                  <div className="cm-admin-expense-copy">
                    <span className="cm-admin-category-icon" aria-hidden="true"><CategoryIcon size={17} /></span>
                    <div>
                      <strong>{label}</strong>
                      {expense.note && <small>{category}</small>}
                      {status && <span className="cm-admin-expense-status" data-expense-status={expense.status}>{status}</span>}
                    </div>
                  </div>
                </td>
                <td className="cm-admin-expense-date" role="cell">
                  <time dateTime={expense.dateKey}>{expense.dateKey.split('-').reverse().join('/')}</time>
                  {expense.transactionTime && <small>{expense.transactionTime.slice(0, 5)}</small>}
                </td>
                <td className="cm-admin-expense-amount" role="cell">{money(expense.amountMinor, expense.currency)}</td>
                <td className="cm-admin-expense-receipt" role="cell">
                  {receipt && (
                    <button type="button" className="cm-admin-button cm-admin-receipt-button" aria-label={`Xem bill của ${label}`} aria-haspopup="dialog"
                      onClick={event => {
                        event.currentTarget.focus({ preventScroll: true });
                        setSelectedReceipt({ expense, receipt, category });
                      }}>
                      <ReceiptThumbnail src={'url' in receipt ? receipt.url : adminReceiptUrl(receipt.path)} />
                      Xem bill
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {selectedReceipt && <ExpenseReceiptDialog {...selectedReceipt} onClose={() => setSelectedReceipt(null)} />}
    </>
  );
}

function ReceiptThumbnail({ src }: { src: string }) {
  return (
    <span className="cm-admin-receipt-thumbnail" aria-hidden="true">
      <Image size={19} />
      <img key={src} src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
        onLoad={event => { event.currentTarget.dataset.loaded = ''; }} />
    </span>
  );
}

function ExpenseReceiptDialog({ expense, receipt, category, onClose }: ReceiptDetails & { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const imageRef = useRef<HTMLDivElement>(null);
  const [source, setSource] = useState<string>();
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const imageUrl = 'url' in receipt ? receipt.url : source;
  const { label: sourceLabel, icon: SourceIcon } = expenseSources[expense.source ?? 'manual'] ?? expenseSources.manual;
  const expenseStatus = expenseStatuses[expense.status];
  const date = new Date(`${expense.dateKey}T00:00:00Z`);
  const dateLabel = Number.isNaN(date.getTime()) ? expense.dateKey : receiptDate.format(date);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    if (!('path' in receipt)) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    void fetchAdminReceipt(receipt.path, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setSource(objectUrl);
    }).catch(() => {
      if (!controller.signal.aborted) setStatus('error');
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [receipt, attempt]);

  function retry() {
    setSource(undefined);
    setStatus('loading');
    setAttempt(value => value + 1);
  }

  function close() {
    dialogRef.current?.close();
    onClose();
  }

  return (
    <dialog ref={dialogRef} className="cm-admin-dialog cm-admin-receipt-dialog" aria-label="Ảnh bill"
      onCancel={event => { event.preventDefault(); close(); }}>
      <header className="cm-admin-receipt-head">
        <span className="cm-admin-receipt-chip cm-admin-receipt-source"><SourceIcon size={14} aria-hidden="true" /> {sourceLabel}</span>
        {expense.transactionTime && (
          <span className="cm-admin-receipt-chip"><Clock size={14} aria-hidden="true" /> {expense.transactionTime}</span>
        )}
        <button className="cm-admin-button cm-admin-receipt-close" type="button" aria-label="Đóng ảnh bill" onClick={close}><X size={20} aria-hidden="true" /></button>
      </header>
      <div className="cm-admin-receipt-body">
        <div className="cm-admin-receipt-stage">
          {status === 'loading' && <p className="cm-admin-receipt-message" role="status">Đang tải ảnh bill…</p>}
          {status === 'error' ? (
            <div className="cm-admin-receipt-message">
              <p className="cm-admin-error" role="alert">Không tải được ảnh bill.</p>
              <button className="cm-admin-button" type="button" onClick={retry}>Thử lại</button>
            </div>
          ) : imageUrl && (
            <div ref={imageRef} className="cm-admin-receipt-image" data-zoomed={zoomed} hidden={status === 'loading'}
              role="region" aria-label="Nội dung ảnh bill" tabIndex={0}>
              <img key={attempt} src={imageUrl} alt={`Ảnh bill của ${expense.note || category}`} referrerPolicy="no-referrer"
                onLoad={() => setStatus('ready')} onError={() => setStatus('error')} />
            </div>
          )}
        </div>
        <div className="cm-admin-receipt-details">
          <div className="cm-admin-receipt-detail-head">
            <div className="cm-admin-receipt-tags">
              <span className="cm-admin-receipt-kind"><ArrowUpRight size={14} aria-hidden="true" /> Chi tiêu</span>
              {expenseStatus && <span className="cm-admin-expense-status" data-expense-status={expense.status}>{expenseStatus}</span>}
            </div>
            {status === 'ready' && (
              <button className="cm-admin-button" type="button" onClick={() => {
                if (zoomed) imageRef.current?.scrollTo(0, 0);
                setZoomed(value => !value);
              }}>
                {zoomed ? <ZoomOut size={17} aria-hidden="true" /> : <ZoomIn size={17} aria-hidden="true" />}
                {zoomed ? 'Thu nhỏ' : 'Phóng to'}
              </button>
            )}
          </div>
          <h2 className="cm-admin-receipt-amount">{money(expense.amountMinor, expense.currency)}</h2>
          {expense.note && <p className="cm-admin-receipt-note">{expense.note}</p>}
          <dl className="cm-admin-receipt-meta">
            <div>
              <dt><CalendarDays size={16} aria-hidden="true" /> Ngày</dt>
              <dd><time dateTime={expense.dateKey}>{dateLabel}</time></dd>
            </div>
            <div>
              <dt><Tag size={16} aria-hidden="true" /> Danh mục</dt>
              <dd>{category}</dd>
            </div>
          </dl>
        </div>
      </div>
    </dialog>
  );
}

function RequestError({ message, retry }: { message: string; retry: () => void }) {
  return <div className="cm-admin-request-error"><p className="cm-admin-error" role="alert">{message}</p><button type="button" className="cm-admin-button" onClick={retry}>Thử lại</button></div>;
}

function Pagination({ page, info, onChange }: { page: number; info: PageInfo; onChange: (page: number) => void }) {
  const lastPage = Math.max(1, Math.ceil(info.total / info.pageSize));
  if (lastPage === 1 && page === 1) return null;
  return (
    <div className="cm-admin-pagination">
      <button type="button" className="cm-admin-button" aria-label="Trang trước" disabled={page <= 1} onClick={() => onChange(page - 1)}><ChevronLeft size={18} /></button>
      <span>Trang {page} / {lastPage}</span>
      <button type="button" className="cm-admin-button" aria-label="Trang sau" disabled={page >= lastPage} onClick={() => onChange(page + 1)}><ChevronRight size={18} /></button>
    </div>
  );
}
