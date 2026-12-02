import { ArrowUpRight, BusFront, ChevronLeft, ChevronRight, HeartPulse, House, LogOut, ReceiptText, Search, ShieldCheck, ShoppingBag, Sparkles, UsersRound, Utensils, WalletCards } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { AccountAvatar } from '../components/AccountAvatar';
import { CATEGORY_LABELS, normalizeCategoryId } from '../constants/categories';
import { useAuth } from '../contexts/AuthContext';
import { ApiError, authenticatedRequest } from '../services/api';
import './admin.css';

type AdminUser = { id: string; name: string; email: string };
type Expense = {
  id: string; dateKey: string; transactionTime?: string; note: string; categoryId: string;
  currency: string; amountMinor: number; status: 'posted' | 'planned' | 'cancelled';
};
type PageInfo = { total: number; pageSize: number };
type UsersPage = PageInfo & { users: AdminUser[] };
type ExpensesPage = PageInfo & {
  user: AdminUser;
  expenses: Expense[];
  summary: { currency: string; spentMinor: number }[];
};
type DateRange = { from: string; to: string };
type RequestState<T> = { url: string; attempt: number } & ({ data: T; error?: never } | { error: string; data?: never });

const emptyRange: DateRange = { from: '', to: '' };
const number = new Intl.NumberFormat('vi-VN');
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

function useAdminRequest<T>(url: string) {
  const [state, setState] = useState<RequestState<T> | null>(null);
  const [attempt, setAttempt] = useState(0);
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
  return { data: current?.data, error: current?.error, loading: !current, retry: () => setAttempt(value => value + 1) };
}

export function AdminPage() {
  const { logout } = useAuth();
  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null);
  const [mobileView, setMobileView] = useState<'users' | 'expenses'>('users');
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  const selectedId = selectedUser?.id;

  useEffect(() => {
    if (!selectedId || !window.matchMedia('(max-width: 720px)').matches) return;
    const heading = mobileView === 'users' ? 'cm-admin-users' : 'cm-admin-expense-title';
    document.getElementById(heading)?.focus();
  }, [mobileView, selectedId]);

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
      <div className="cm-admin-workspace" data-mobile-view={mobileView}>
        <UserDirectory
          selectedId={selectedId}
          onSelect={user => { setSelectedUser(user); setMobileView('expenses'); }}
          onReturn={() => setMobileView('expenses')}
        />
        {selectedUser ? (
          <UserExpenses key={selectedUser.id} user={selectedUser} onChooseUser={() => setMobileView('users')} />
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

function UserDirectory({ selectedId, onSelect, onReturn }: { selectedId?: string; onSelect: (user: AdminUser) => void; onReturn: () => void }) {
  const [input, setInput] = useState('');
  const [filter, setFilter] = useState({ query: '', page: 1 });
  const query = new URLSearchParams({ page: String(filter.page), q: filter.query });
  const { data, error, loading, retry } = useAdminRequest<UsersPage>(`/admin/users?${query}`);

  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFilter({ query: input.trim(), page: 1 });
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
          <Pagination page={filter.page} info={data} onChange={page => setFilter(current => ({ ...current, page }))} />
        </>
      )}
    </section>
  );
}

function UserExpenses({ user, onChooseUser }: { user: AdminUser; onChooseUser: () => void }) {
  const [draft, setDraft] = useState<DateRange>(emptyRange);
  const [filter, setFilter] = useState({ ...emptyRange, page: 1 });
  const [dateError, setDateError] = useState('');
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
    </section>
  );
}

function ExpenseTable({ expenses }: { expenses: Expense[] }) {
  return (
    <table className="cm-admin-table">
      <caption className="cm-admin-table-caption"><span><ReceiptText size={18} aria-hidden="true" /> Lịch sử chi tiêu</span></caption>
      <thead><tr><th scope="col">Khoản chi</th><th scope="col">Ngày</th><th scope="col">Số tiền</th></tr></thead>
      <tbody>
        {expenses.map(expense => {
          const categoryId = normalizeCategoryId(expense.categoryId);
          const category = Object.hasOwn(CATEGORY_LABELS, categoryId) ? CATEGORY_LABELS[categoryId] : 'Khác';
          const CategoryIcon = Object.hasOwn(categoryIcons, categoryId) ? categoryIcons[categoryId as keyof typeof categoryIcons] : ArrowUpRight;
          const status = expense.status === 'planned' ? 'Dự kiến' : expense.status === 'cancelled' ? 'Đã hủy' : null;
          return (
            <tr key={expense.id}>
              <td>
                <div className="cm-admin-expense-copy">
                  <span className="cm-admin-category-icon" aria-hidden="true"><CategoryIcon size={17} /></span>
                  <div>
                    <strong>{expense.note || category}</strong>
                    {expense.note && <small>{category}</small>}
                    {status && <span className="cm-admin-expense-status" data-expense-status={expense.status}>{status}</span>}
                  </div>
                </div>
              </td>
              <td><time dateTime={expense.dateKey}>{expense.dateKey.split('-').reverse().join('/')}</time>{expense.transactionTime && <small>{expense.transactionTime.slice(0, 5)}</small>}</td>
              <td>{money(expense.amountMinor, expense.currency)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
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
