import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import { Bell, CalendarDays, Check, ChevronRight, House, Plus, ReceiptText, RotateCcw, Wallet, Wifi, X, Zap } from 'lucide-react';
import { StrictMode, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { offsetReportDay, reportDayKey } from '../components/reportPeriod';
import { themePalette, themeVariables } from '../constants/appearance';
import './recurring-bills-demo.css';

const storageKey = 'capmoney-recurring-bills-demo-v1';
const billIcons = { home: House, internet: Wifi, electricity: Zap, other: ReceiptText };
const dong = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const shortDate = new Intl.DateTimeFormat('vi-VN', { timeZone: 'UTC', day: '2-digit', month: '2-digit' });
const longDate = new Intl.DateTimeFormat('vi-VN', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' });

type Bill = {
  id: string; name: string; amount: number; dueOn: string; monthlyDay: number;
  remindDays: number; icon: keyof typeof billIcons;
};
type Payment = {
  id: string; name: string; amount: number; paidOn: string; dueOn: string; nextDue: string; transactionId?: string;
};
type DemoState = { bills: Bill[]; payments: Payment[]; snoozedOn: string | null };
type View = 'upcoming' | 'paid';
type Overlay = { kind: 'reminder' | 'payment'; billId: string } | { kind: 'create' } | null;

function daysUntil(date: string, today: string) {
  return (Date.parse(date) - Date.parse(today)) / 86_400_000;
}

function nextDueDate(bill: Bill) {
  const [year, month] = bill.dueOn.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(bill.monthlyDay, lastDay))).toISOString().slice(0, 10);
}

function sampleState(today: string): DemoState {
  const seed = [
    { id: 'internet', name: 'Tiền mạng FPT', amount: 220_000, offset: 2, remindDays: 3, icon: 'internet' },
    { id: 'rent', name: 'Tiền trọ', amount: 3_000_000, offset: 5, remindDays: 3, icon: 'home' },
    { id: 'electricity', name: 'Tiền điện', amount: 310_000, offset: 7, remindDays: 2, icon: 'electricity' },
    { id: 'music', name: 'Spotify', amount: 59_000, offset: 0, remindDays: 1, icon: 'other' },
  ] satisfies Array<Omit<Bill, 'dueOn' | 'monthlyDay'> & { offset: number }>;
  const bills = seed.map(({ offset, ...item }) => {
    const dueOn = offsetReportDay(today, offset);
    return { ...item, dueOn, monthlyDay: Number(dueOn.slice(-2)) };
  });
  const spotify = bills[bills.length - 1];
  const nextDue = nextDueDate(spotify);
  return {
    bills: bills.map(bill => bill.id === spotify.id ? { ...bill, dueOn: nextDue } : bill),
    payments: [{ id: 'sample-paid', name: spotify.name, amount: spotify.amount, dueOn: spotify.dueOn, paidOn: today, nextDue }],
    snoozedOn: null,
  };
}

function readState(today: string): DemoState {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const saved = JSON.parse(raw) as DemoState;
      if (Array.isArray(saved.bills) && Array.isArray(saved.payments)) return saved;
    }
  } catch { /* Start with the sample bills. */ }
  return sampleState(today);
}

function startupReminder(data: DemoState, today: string): Overlay {
  if (data.snoozedOn === today) return null;
  const next = [...data.bills].sort((a, b) => a.dueOn.localeCompare(b.dueOn))
    .find(bill => daysUntil(bill.dueOn, today) <= bill.remindDays);
  return next ? { kind: 'reminder', billId: next.id } : null;
}

function dueLabel(days: number) {
  if (days < 0) return `Quá hạn ${-days} ngày`;
  if (days === 0) return 'Hôm nay';
  return days === 1 ? 'Ngày mai' : `Còn ${days} ngày`;
}

function DemoDialog({ children, onClose, sheet = false }: { children: ReactNode; onClose: () => void; sheet?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} className={`bill-demo-dialog${sheet ? ' bill-demo-sheet' : ''}`} aria-labelledby="bill-dialog-title"
      onCancel={event => { event.preventDefault(); onClose(); }}>
      {children}
      <button className="bill-demo-close" type="button" aria-label="Đóng" onClick={onClose}><X size={19} /></button>
    </dialog>
  );
}

function NewBill({ today, onCreate, onClose }: { today: string; onCreate: (bill: Bill) => void; onClose: () => void }) {
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get('name') ?? '').trim();
    const amount = Number(form.get('amount'));
    const dueOn = String(form.get('dueOn') ?? '');
    const remindDays = Number(form.get('remindDays'));
    if (!name || !Number.isSafeInteger(amount) || amount < 1 || !dueOn) return;
    onCreate({ id: crypto.randomUUID(), name, amount, dueOn, monthlyDay: Number(dueOn.slice(-2)), remindDays, icon: 'other' });
  }
  return (
    <DemoDialog onClose={onClose}>
      <div className="bill-dialog-head"><h2 id="bill-dialog-title">Thêm hóa đơn</h2></div>
      <form className="bill-form" onSubmit={save}>
        <label>Tên hóa đơn<input name="name" required pattern=".*\S.*" maxLength={64} placeholder="Ví dụ: Tiền nước" /></label>
        <label>Số tiền (₫)<input name="amount" type="number" inputMode="numeric" min={1} max={1_000_000_000_000} step={1} required placeholder="150000" /></label>
        <div className="bill-form-grid">
          <label>Ngày đến hạn đầu tiên<input name="dueOn" type="date" min={today} defaultValue={offsetReportDay(today, 1)} required /></label>
          <label>Nhắc trước<select name="remindDays" defaultValue="3">
            <option value="0">Đúng ngày đến hạn</option><option value="1">1 ngày</option>
            <option value="3">3 ngày</option><option value="7">7 ngày</option>
          </select></label>
        </div>
        <p>Hóa đơn lặp hằng tháng theo ngày đã chọn.</p>
        <button type="submit" className="bill-button bill-primary">Lưu hóa đơn</button>
      </form>
    </DemoDialog>
  );
}

function PaymentDialog({ bill, today, alreadyLinked, onPay, onClose }: {
  bill: Bill; today: string; alreadyLinked: boolean; onPay: (transactionId?: string) => void; onClose: () => void;
}) {
  const [linkTransaction, setLinkTransaction] = useState(false);
  const match = !alreadyLinked && bill.id === 'internet' && Math.abs(daysUntil(bill.dueOn, today)) <= 7;
  return (
    <DemoDialog onClose={onClose}>
      <div className="bill-dialog-head">
        <h2 id="bill-dialog-title">{bill.name}</h2>
        <p>{dong.format(bill.amount)} · Hạn {longDate.format(new Date(bill.dueOn))}</p>
      </div>
      <div className="bill-payment-body">
        {match && <label className="bill-match">
          <input type="checkbox" checked={linkTransaction} onChange={event => setLinkTransaction(event.target.checked)} />
          <span><strong>Gắn giao dịch MB Bank</strong><small>TT INTERNET FPT · {dong.format(bill.amount)}</small></span>
        </label>}
        <p>{match && linkTransaction ? 'CapMoney sẽ dùng khoản chi đã ghi trong sổ. ' : ''}Kỳ tiếp theo vào {longDate.format(new Date(nextDueDate(bill)))}.</p>
      </div>
      <div className="bill-dialog-actions">
        <button type="button" className="bill-button bill-secondary" onClick={onClose}>Quay lại</button>
        <button type="button" className="bill-button bill-primary" onClick={() => onPay(match && linkTransaction ? 'mb-fpt-sample' : undefined)}>
          <Check size={17} /> Đánh dấu đã trả
        </button>
      </div>
    </DemoDialog>
  );
}

function RecurringBillsDemo() {
  const today = reportDayKey(new Date());
  const [state, setState] = useState(() => readState(today));
  const [view, setView] = useState<View>('upcoming');
  const [overlay, setOverlay] = useState<Overlay>(() => startupReminder(state, today));
  const [notice, setNotice] = useState('');
  const sorted = [...state.bills].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const nextWeek = sorted.filter(bill => daysUntil(bill.dueOn, today) <= 7);
  const paidThisMonth = state.payments.filter(payment => payment.paidOn.startsWith(today.slice(0, 7)));
  const activeBill = overlay && 'billId' in overlay ? state.bills.find(bill => bill.id === overlay.billId) : undefined;
  const next = nextWeek[0];

  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(state)); } catch { /* Keep this visit interactive. */ }
  }, [state]);

  function snooze() {
    setState(current => ({ ...current, snoozedOn: today }));
    setOverlay(null);
  }

  function pay(bill: Bill, transactionId?: string) {
    const nextDue = nextDueDate(bill);
    const payment = {
      id: crypto.randomUUID(), name: bill.name, amount: bill.amount, dueOn: bill.dueOn, paidOn: today, nextDue, transactionId,
    };
    setState(current => {
      if (!current.bills.some(item => item.id === bill.id && item.dueOn === bill.dueOn)
        || (transactionId && current.payments.some(item => item.transactionId === transactionId))) return current;
      return {
        ...current,
        bills: current.bills.map(item => item.id === bill.id ? { ...item, dueOn: nextDue } : item),
        payments: [payment, ...current.payments],
      };
    });
    setNotice(`Đã đánh dấu ${bill.name} là đã thanh toán.`);
    setOverlay(null);
    setView('paid');
  }

  return (
    <main className="bill-demo">
      <header className="bill-topbar">
        <div className="bill-brand"><img src="/icons/welcome-wallet.webp" width="30" height="30" alt="" /><strong>CapMoney</strong><span>Dữ liệu mẫu</span></div>
        <button type="button" className="bill-reset" onClick={() => {
          const sample = sampleState(today);
          setState(sample);
          setView('upcoming');
          setNotice('');
          setOverlay(startupReminder(sample, today));
        }}><RotateCcw size={15} /> Đặt lại demo</button>
      </header>

      <div className="bill-heading">
        <div><p><CalendarDays size={15} /> Tháng {Number(today.slice(5, 7))}, {today.slice(0, 4)}</p><h1>Hóa đơn định kỳ</h1></div>
        <button className="bill-button bill-primary" type="button" onClick={() => setOverlay({ kind: 'create' })}><Plus size={19} /> Thêm hóa đơn</button>
      </div>

      <div className="bill-overview">
        <section className="bill-forecast">
          <div><span>Cần trả trong 7 ngày tới</span><strong>{dong.format(nextWeek.reduce((sum, bill) => sum + bill.amount, 0))}</strong></div>
          <span className="bill-forecast-icon"><Wallet size={24} aria-hidden="true" /></span>
          <p>{next ? `${nextWeek.length} hóa đơn · Gần nhất ${shortDate.format(new Date(next.dueOn))}` : 'Chưa có hóa đơn đến hạn trong 7 ngày tới.'}</p>
        </section>
        <section className="bill-paid-stat"><span><Check size={15} /> Đã trả trong tháng</span><strong>{dong.format(paidThisMonth.reduce((sum, payment) => sum + payment.amount, 0))}</strong><p>{paidThisMonth.length} hóa đơn</p></section>
      </div>

      <section className="bill-list" aria-label="Danh sách hóa đơn">
        <div className="bill-list-filters" aria-label="Trạng thái hóa đơn" role="group">
          <button type="button" aria-pressed={view === 'upcoming'} onClick={() => setView('upcoming')}>Lịch thanh toán</button>
          <button type="button" aria-pressed={view === 'paid'} onClick={() => setView('paid')}>Đã thanh toán</button>
        </div>
        {notice && <p className="bill-notice" role="status"><Check size={16} /> {notice}</p>}
        {view === 'upcoming' ? sorted.map(bill => {
          const Icon = billIcons[bill.icon];
          const days = daysUntil(bill.dueOn, today);
          return <button key={bill.id} className="bill-row" type="button" onClick={() => setOverlay({ kind: 'payment', billId: bill.id })}>
            <span className="bill-row-icon" data-icon={bill.icon}><Icon size={20} aria-hidden="true" /></span>
            <span className="bill-row-copy"><strong>{bill.name}</strong><small>Ngày {bill.monthlyDay} hằng tháng · {bill.remindDays ? `Nhắc trước ${bill.remindDays} ngày` : 'Nhắc đúng ngày'}</small></span>
            <span className="bill-row-amount"><strong>{dong.format(bill.amount)}</strong><small data-soon={days <= bill.remindDays}>{days <= 7 ? dueLabel(days) : shortDate.format(new Date(bill.dueOn))}</small></span>
            <ChevronRight className="bill-row-arrow" size={17} aria-hidden="true" />
          </button>;
        }) : state.payments.length ? state.payments.map(payment => (
          <div key={payment.id} className="bill-row bill-paid-row">
            <span className="bill-row-icon"><Check size={20} aria-hidden="true" /></span>
            <span className="bill-row-copy"><strong>{payment.name}</strong><small>Kỳ sau {longDate.format(new Date(payment.nextDue))}</small></span>
            <span className="bill-row-amount"><strong>{dong.format(payment.amount)}</strong><small>{payment.transactionId ? 'Đã gắn MB Bank' : `Đã trả ${shortDate.format(new Date(payment.paidOn))}`}</small></span>
          </div>
        )) : <p className="bill-empty">Chưa có hóa đơn nào được đánh dấu đã trả.</p>}
      </section>

      {overlay?.kind === 'reminder' && activeBill && <DemoDialog key="reminder" sheet onClose={snooze}>
        <div className="bill-dialog-head bill-reminder-head">
          <span className="bill-row-icon"><Bell size={21} aria-hidden="true" /></span>
          <div><h2 id="bill-dialog-title">{activeBill.name}</h2><p>{dueLabel(daysUntil(activeBill.dueOn, today))} · {dong.format(activeBill.amount)}</p></div>
        </div>
        <div className="bill-dialog-actions">
          <button type="button" className="bill-button bill-secondary" onClick={snooze}>Để sau</button>
          <button type="button" className="bill-button bill-primary" onClick={() => setOverlay({ kind: 'payment', billId: activeBill.id })}>Xem hóa đơn <ChevronRight size={17} /></button>
        </div>
      </DemoDialog>}
      {overlay?.kind === 'payment' && activeBill && <PaymentDialog key={activeBill.id} bill={activeBill} today={today}
        alreadyLinked={state.payments.some(payment => payment.transactionId === 'mb-fpt-sample')}
        onPay={transactionId => pay(activeBill, transactionId)} onClose={() => setOverlay(null)} />}
      {overlay?.kind === 'create' && <NewBill today={today} onClose={() => setOverlay(null)} onCreate={bill => {
        setState(current => ({ ...current, bills: [...current.bills, bill] }));
        setNotice(`Đã thêm hóa đơn ${bill.name}.`);
        setView('upcoming');
        setOverlay(null);
      }} />}
    </main>
  );
}

for (const [key, value] of Object.entries(themeVariables(themePalette('moonlight', 'dark')))) {
  document.documentElement.style.setProperty(key, value);
}
createRoot(document.getElementById('root')!).render(<StrictMode><RecurringBillsDemo /></StrictMode>);
