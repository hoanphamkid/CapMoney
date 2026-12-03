import { ArrowDownLeft, ArrowUpRight, Plus, WalletCards } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DashboardRecentTransactions, transactionTitle } from '../components/DashboardRecentTransactions';
import { ExpenseCapture } from '../components/ExpenseCapture';
import { ExpenseDetail } from '../components/ExpenseDetail';
import { CATEGORY_LABELS, INCOME_CATEGORY_LABELS, MonthlyReport, type ReportFlowType } from '../components/MonthlyReport';
import { isInReportRange, reportDayKey, reportRange, reportRangeLabel, type ReportRange, type ReportTimeFilter } from '../components/reportPeriod';
import { useAutoRefresh } from '../hooks/useAutoRefresh';
import { useTransactionStats } from '../hooks/useTransactionStats';
import { api, type CalendarEvent, type Transaction, type Wallet } from '../services/api';
import './dashboard.css';

const amountFormat = new Intl.NumberFormat('vi-VN');
const flowFormat = new Intl.NumberFormat('vi-VN', { signDisplay: 'exceptZero' });
const historyLimit = 500;

export function DashboardPage() {
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [fullMonth, setFullMonth] = useState<{ key: string; transactions: Transaction[] } | null>(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [detail, setDetail] = useState<CalendarEvent | null>(null);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedFlowType, setSelectedFlowType] = useState<ReportFlowType>('all');
  const [selectedIncomeCategory, setSelectedIncomeCategory] = useState('all');
  const [timeFilter, setTimeFilter] = useState<ReportTimeFilter>(null);
  const [rangeResult, setRangeResult] = useState<{ range: ReportRange; transactions: Transaction[] | null } | null>(null);
  const today = reportDayKey(new Date());
  const currentMonth = today.slice(0, 7);
  const now = new Date();
  const currentMonthScope = { from: `${currentMonth}-01`, to: reportDayKey(new Date(now.getFullYear(), now.getMonth() + 1, 0)) };
  const monthlyStats = useTransactionStats(currentMonthScope);
  const monthTransactions = transactions.length < historyLimit
    ? transactions
    : fullMonth?.key === currentMonth ? fullMonth.transactions : null;
  const customRange = timeFilter && 'from' in timeFilter ? timeFilter : null;
  const dateRange = useMemo(() => timeFilter && ('from' in timeFilter ? timeFilter : reportRange(timeFilter, today)), [timeFilter, today]);
  const activeRangeResult = rangeResult?.range === customRange ? rangeResult : null;
  const rangeStatus = !customRange || activeRangeResult?.transactions ? 'ready' : activeRangeResult ? 'error' : 'loading';
  const rangeTransactions = activeRangeResult?.transactions;
  const transactionsInView = rangeTransactions ?? transactions;
  const requestVersion = useRef(0);
  const rangeRequestVersion = useRef(0);
  const reload = () => Promise.all([load(), loadRange(), monthlyStats.refetch()]);
  useAutoRefresh(reload);

  const recentTransactions = useMemo(() => transactionsInView
    .filter(tx => {
      if (dateRange && !isInReportRange(tx.dateKey, dateRange)) return false;
      if (selectedFlowType === 'income') return tx.type === 'income' && (selectedIncomeCategory === 'all' || tx.categoryId === selectedIncomeCategory);
      if (selectedFlowType === 'expense') return tx.type === 'expense' && (selectedCategory === 'all' || tx.categoryId === selectedCategory);
      return selectedCategory === 'all' || (tx.type === 'expense' && tx.categoryId === selectedCategory);
    })
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey) || (b.transactionTime ?? '').localeCompare(a.transactionTime ?? '') || (b.createdAt ?? '').localeCompare(a.createdAt ?? '')),
  [transactionsInView, selectedCategory, selectedFlowType, selectedIncomeCategory, dateRange]);

  const recentFlowLabel = selectedFlowType === 'income'
    ? `Tiền vào${selectedIncomeCategory === 'all' ? '' : ` · ${INCOME_CATEGORY_LABELS[selectedIncomeCategory] ?? 'Thu khác'}`}`
    : selectedFlowType === 'expense'
      ? `Tiền ra${selectedCategory === 'all' ? '' : ` · ${CATEGORY_LABELS[selectedCategory] ?? 'Khác'}`}`
      : selectedCategory === 'all' ? '' : `Chi · ${CATEGORY_LABELS[selectedCategory] ?? 'Khác'}`;
  const recentFilterLabel = [recentFlowLabel, dateRange ? reportRangeLabel(dateRange) : ''].filter(Boolean).join(' · ');

  const clearRecentFilter = () => {
    setSelectedCategory('all');
    setSelectedFlowType('all');
    setSelectedIncomeCategory('all');
    setTimeFilter(null);
  };

  const load = async () => {
    const version = ++requestVersion.current;
    try {
      const [w, t] = await Promise.all([api.wallets(), api.transactions()]);
      if (version !== requestVersion.current) return;
      setWallets(w.wallets);
      setTransactions(t.transactions);

      if (t.transactions.length < historyLimit) {
        setFullMonth(null);
        return;
      }

      // The recent history can omit earlier transactions in a busy month.
      const now = new Date();
      const from = reportDayKey(new Date(now.getFullYear(), now.getMonth(), 1));
      const to = reportDayKey(new Date(now.getFullYear(), now.getMonth() + 1, 0));
      const month = await api.transactions({ from, to }, { allPages: true });
      if (version === requestVersion.current) setFullMonth({ key: from.slice(0, 7), transactions: month.transactions });
    } catch {
      // Ignore load errors
    }
  };

  const loadRange = async () => {
    if (!customRange) return;
    const version = ++rangeRequestVersion.current;
    try {
      const result = await api.transactions(customRange, { allPages: true });
      if (version === rangeRequestVersion.current) setRangeResult({ range: customRange, transactions: result.transactions });
    } catch {
      if (version === rangeRequestVersion.current) {
        setRangeResult(previous => previous?.range === customRange ? previous : { range: customRange, transactions: null });
      }
    }
  };

  useEffect(() => {
    void load();
    return () => { requestVersion.current++; };
  }, []);
  useEffect(() => {
    void loadRange();
    return () => { rangeRequestVersion.current++; };
  }, [customRange]);

  const totalBalance = wallets.reduce((sum, wallet) => sum + wallet.balance, 0);
  const monthlyFlow = useMemo(() => {
    if (monthlyStats.data) {
      const { income, expense } = monthlyStats.data;
      return { income, expense, net: income - expense };
    }
    if (!monthTransactions) return null;
    let income = 0;
    let expense = 0;
    for (const transaction of monthTransactions) {
      if (transaction.dateKey.slice(0, 7) !== currentMonth) continue;
      if (transaction.type === 'income') income += transaction.amount;
      if (transaction.type === 'expense') expense += transaction.amount;
    }
    return { income, expense, net: income - expense };
  }, [monthTransactions, currentMonth, monthlyStats.data]);
  const net = monthlyFlow?.net ?? 0;

  const openDetail = (row: Transaction) => {
    setDetail({
      ...row,
      kind: row.type,
      title: transactionTitle(row),
      source: row.source ?? 'manual',
    });
  };

  return (
    <div className="dashboard-page">
      <header className="dashboard-header">
        <h1>Thống kê</h1>
        <button type="button" className="dashboard-add" onClick={() => setCaptureOpen(true)}>
          <Plus size={17} aria-hidden="true" /> Ghi thu chi
        </button>
      </header>

      <section className="dashboard-overview" aria-label="Tổng quan tài chính">
        <div className="metric-card dashboard-balance">
          <div className="dashboard-balance-title">
            <span>Tổng số dư ví</span>
            <WalletCards size={21} aria-hidden="true" />
          </div>
          <strong className="dashboard-money">{amountFormat.format(totalBalance)} <span>₫</span></strong>
          <p>{wallets.length} ví đang hoạt động</p>
          <div className="dashboard-net">
            <span>Dòng tiền ròng tháng này</span>
            <span className="dashboard-net-value" data-flow={net < 0 ? 'expense' : net > 0 ? 'income' : undefined}>
              {monthlyFlow ? `${flowFormat.format(net)} ₫` : '—'}
            </span>
          </div>
        </div>
        <div className="metric-card dashboard-flows">
          <div data-flow="income">
            <span className="dashboard-flow-label"><ArrowDownLeft size={16} aria-hidden="true" /> Tổng thu tháng này</span>
            <strong className="dashboard-money">{monthlyFlow ? <>{flowFormat.format(monthlyFlow.income)} <span>₫</span></> : '—'}</strong>
          </div>
          <div data-flow="expense">
            <span className="dashboard-flow-label"><ArrowUpRight size={16} aria-hidden="true" /> Tổng chi tháng này</span>
            <strong className="dashboard-money">{monthlyFlow ? <>{flowFormat.format(-monthlyFlow.expense)} <span>₫</span></> : '—'}</strong>
          </div>
        </div>
      </section>

      <MonthlyReport
        transactions={transactions}
        rangeTransactions={rangeTransactions ?? undefined}
        rangeStatus={rangeStatus}
        onRetryRange={() => {
          setRangeResult(null);
          void loadRange();
        }}
        selectedCategory={selectedCategory}
        flowType={selectedFlowType}
        incomeCategory={selectedIncomeCategory}
        timeFilter={timeFilter}
        dateRange={dateRange}
        today={today}
        onTimeFilterChange={setTimeFilter}
        onCategoryChange={setSelectedCategory}
        onFilterChange={({ flowType, categoryId }) => {
          if (flowType !== selectedFlowType && !customRange) setTimeFilter(null);
          setSelectedFlowType(flowType);
          setSelectedIncomeCategory(flowType === 'income' ? categoryId : 'all');
        }}
      />

      {rangeStatus === 'ready' && (
        <DashboardRecentTransactions
          key={JSON.stringify([selectedFlowType, selectedCategory, selectedIncomeCategory, dateRange?.from, dateRange?.to])}
          transactions={recentTransactions}
          today={today}
          filterLabel={recentFilterLabel}
          onClearFilter={clearRecentFilter}
          onOpen={openDetail}
          onAdd={() => setCaptureOpen(true)}
        />
      )}

      {detail && (
        <ExpenseDetail
          event={detail}
          wallets={wallets}
          onClose={() => setDetail(null)}
          onChanged={() => {
            setDetail(null);
            void reload();
          }}
        />
      )}

      {captureOpen && (
        <ExpenseCapture
          selectedDate={today}
          initialType="expense"
          onClose={() => setCaptureOpen(false)}
          onSaved={() => {
            setCaptureOpen(false);
            void reload();
          }}
        />
      )}
    </div>
  );
}
