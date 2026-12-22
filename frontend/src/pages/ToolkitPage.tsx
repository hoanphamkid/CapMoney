import {
  BarChart3,
  CalendarDays,
  Check,
  ChevronRight,
  ClipboardCheck,
  Coins,
  Copy,
  Crown,
  Flame,
  LockKeyhole,
  Pencil,
  PiggyBank,
  Plus,
  RotateCcw,
  Target,
  Users,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { SLEEPY_CAT_IMAGE } from '../components/HomeThemePicker';
import { WeeklySpendingPanel } from '../components/WeeklySpendingPanel';
import { reportDayKey } from '../components/reportPeriod';
import { ALL_CATEGORY_LABELS } from '../constants/categories';
import { PRO_FEATURES, PRO_SETTINGS_PATH, SHOW_CAPMONEY_PRO } from '../constants/pro';
import { useAuth } from '../contexts/AuthContext';
import { useAppTheme } from '../contexts/ThemeContext';
import { useAccountTool } from '../hooks/useAccountTool';
import { useAutoRefresh } from '../hooks/useAutoRefresh';
import { api } from '../services/api';

type ToolkitTab = 'overview' | 'challenge' | 'goal' | 'week' | 'split';

const tabs: Array<{ id: ToolkitTab; label: string; icon: typeof Target }> = [
  { id: 'goal', label: 'Hũ tiết kiệm', icon: PiggyBank },
  { id: 'split', label: 'Chia bill', icon: Users },
  { id: 'challenge', label: '30 ngày', icon: Flame },
  { id: 'week', label: PRO_FEATURES.week.title, icon: CalendarDays },
  { id: 'overview', label: 'Tổng quan', icon: BarChart3 },
];

const isPaidTab = (id: ToolkitTab): id is keyof typeof PRO_FEATURES => id === 'week' || id === 'split';

export function ToolkitPage() {
  const { user } = useAuth();
  const { theme } = useAppTheme();
  const [searchParams, setSearchParams] = useSearchParams();
  const hasPro = user?.proEnabled === true;
  const showPaidTools = hasPro || SHOW_CAPMONEY_PRO;
  const visibleTabs = tabs.filter(item => showPaidTools || !isPaidTab(item.id));
  const requestedTab = searchParams.get('tab');
  const tab = visibleTabs.find(item => item.id === requestedTab)?.id ?? 'goal';
  const lockedFeature = !hasPro && isPaidTab(tab) ? PRO_FEATURES[tab] : null;
  const AccessIcon = hasPro ? ChevronRight : LockKeyhole;
  const challenge = useAccountTool('challenge30');
  const savings = useAccountTool('savings');
  const [goalDraft, setGoalDraft] = useState<{ goalName: string; targetAmount: number } | null>(null);
  const [toolError, setToolError] = useState('');
  const [customDeposit, setCustomDeposit] = useState('');
  const [billTotal, setBillTotal] = useState('450000');
  const [people, setPeople] = useState(4);
  const [peopleInput, setPeopleInput] = useState('4');
  const [tip, setTip] = useState(0);
  const [splitNames, setSplitNames] = useState<string[]>(['Bạn', 'Người 2', 'Người 3', 'Người 4']);
  const [showSplitDetails, setShowSplitDetails] = useState(false);
  const [copied, setCopied] = useState(false);

  const selectPeople = (count: number) => {
    setPeople(count);
    setPeopleInput(String(count));
  };

  const updatePeopleInput = (rawValue: string) => {
    const value = rawValue.replace(/\D/g, '').slice(0, 3);
    setPeopleInput(value);
    const count = Number(value);
    if (count >= 1 && count <= 100) setPeople(count);
  };

  useEffect(() => { window.scrollTo(0, 0); }, []);

  const now = new Date();
  const today = reportDayKey(now);
  const month = today.slice(0, 7);
  const monthScope = { from: `${month}-01`, to: reportDayKey(new Date(now.getFullYear(), now.getMonth() + 1, 0)) };
  const overview = useQuery({
    queryKey: ['toolkit-overview', user?.id, monthScope.from, monthScope.to],
    queryFn: () => api.transactions(monthScope, { allPages: true }),
    enabled: Boolean(user) && tab === 'overview',
    retry: false,
  });
  useAutoRefresh(async () => {
    if (tab === 'overview') await overview.refetch();
  });
  const budget = useAccountTool('budget').value;
  const challengeDays = challenge.value;
  const goal = savings.value;
  const challengeDisabled = !challenge.ready || challenge.saving;
  const savingsDisabled = !savings.ready || savings.saving;
  const challengeTotal = challengeDays.reduce((sum, day) => sum + day * 10_000, 0);
  const challengePercent = Math.round((challengeDays.length / 30) * 100);
  const goalPercent = goal.targetAmount > 0 ? Math.min(100, Math.round((goal.savedAmount / goal.targetAmount) * 100)) : 0;

  const monthStats = useMemo(() => {
    const transactions = overview.data?.transactions ?? [];
    const expenses = transactions.filter(tx => tx.type === 'expense' && tx.dateKey.startsWith(month));
    const income = transactions.filter(tx => tx.type === 'income' && tx.dateKey.startsWith(month)).reduce((sum, tx) => sum + tx.amount, 0);
    const spent = expenses.reduce((sum, tx) => sum + tx.amount, 0);
    const byCategory: Record<string, number> = {};
    expenses.forEach(tx => { byCategory[tx.categoryId] = (byCategory[tx.categoryId] ?? 0) + tx.amount; });
    const topCategory = Object.entries(byCategory).sort((a, b) => b[1] - a[1])[0];
    const todaySpent = expenses.filter(tx => tx.dateKey === today).reduce((sum, tx) => sum + tx.amount, 0);
    return { spent, income, count: expenses.length, topCategory, todaySpent };
  }, [month, today, overview.data]);

  const { todaySpent } = monthStats;
  const monthPercent = budget.monthlyLimit > 0 ? Math.min(100, Math.round((monthStats.spent / budget.monthlyLimit) * 100)) : 0;

  const numericBill = Number(billTotal.replace(/[^0-9]/g, '')) || 0;
  const totalWithTip = Math.round(numericBill * (1 + tip / 100));
  const perPerson = people > 0 ? Math.ceil(totalWithTip / people / 1000) * 1000 : 0;
  const exactPerPerson = people > 0 ? Math.floor(totalWithTip / people) : 0;
  const splitRows = Array.from({ length: people }, (_, index) => ({
    name: splitNames[index] || ('Người ' + (index + 1)),
    amount: exactPerPerson + (index < totalWithTip % Math.max(1, people) ? 1 : 0),
  }));

  const runToolAction = async (action: () => Promise<unknown>) => {
    setToolError('');
    try { await action(); return true; }
    catch (error) {
      setToolError(error instanceof Error ? error.message : 'Chưa thể lưu dữ liệu tài khoản.');
      return false;
    }
  };

  const toggleChallengeDay = async (day: number) => {
    if (challengeDisabled) return;
    const next = challengeDays.includes(day) ? challengeDays.filter(item => item !== day) : [...challengeDays, day].sort((a, b) => a - b);
    if (await runToolAction(() => challenge.save(next))) navigator.vibrate?.(20);
  };

  const deposit = async (amount: number) => {
    if (savingsDisabled || !Number.isSafeInteger(amount) || amount <= 0) return;
    const next = { ...goal, savedAmount: goal.savedAmount + amount, history: [{ id: crypto.randomUUID(), amount, date: today, note: 'Nạp vào hũ' }, ...goal.history].slice(0, 30) };
    if (await runToolAction(() => savings.save(next))) {
      setCustomDeposit('');
      navigator.vibrate?.([25, 35, 55]);
    }
  };

  const withdraw = async (amount: number) => {
    if (savingsDisabled || !Number.isSafeInteger(amount) || amount <= 0 || amount > goal.savedAmount) return;
    const next = { ...goal, savedAmount: goal.savedAmount - amount, history: [{ id: crypto.randomUUID(), amount: -amount, date: today, note: 'Rút khỏi hũ' }, ...goal.history].slice(0, 30) };
    if (await runToolAction(() => savings.save(next))) setCustomDeposit('');
  };

  const copySplit = async () => {
    const message = `🧾 Chia bill nhóm (${people} người):\n• Tổng bill: ${totalWithTip.toLocaleString('vi-VN')}đ\n• Mỗi người: ${perPerson.toLocaleString('vi-VN')}đ`;
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      navigator.vibrate?.(35);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  function setTab(next: ToolkitTab) {
    setToolError('');
    setSearchParams({ tab: next }, { replace: true });
  }

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const lastIndex = visibleTabs.length - 1;
    let nextIndex: number;
    switch (event.key) {
      case 'ArrowLeft': nextIndex = index === 0 ? lastIndex : index - 1; break;
      case 'ArrowRight': nextIndex = index === lastIndex ? 0 : index + 1; break;
      case 'Home': nextIndex = 0; break;
      case 'End': nextIndex = lastIndex; break;
      default: return;
    }
    event.preventDefault();
    const next = visibleTabs[nextIndex].id;
    setTab(next);
    document.getElementById(`toolkit-tab-${next}`)?.focus();
  }

  return (
    <section className="cm-toolkit-page" aria-labelledby="cm-toolkit-title">
      <header className="cm-toolkit-page-header">
        <h1 id="cm-toolkit-title">Hũ &amp; Chia bill</h1>
        {theme === 'sleepy-cat'
          ? <img className="cm-toolkit-page-cat" src={SLEEPY_CAT_IMAGE} width={78} height={52} alt="" />
          : <span className="cm-toolkit-page-mark"><PiggyBank size={26} aria-hidden="true" /></span>}
      </header>

      <div className="cm-toolkit-new-nav" role="tablist" aria-label="Tiện ích tài chính">
        {visibleTabs.map(({ id, label, icon: Icon }, index) => {
          const locked = isPaidTab(id) && !hasPro;
          return (
            <button key={id} id={`toolkit-tab-${id}`} type="button" role="tab" aria-controls="toolkit-panel"
              aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} aria-label={locked ? `${label} (Pro)` : undefined}
              onClick={() => setTab(id)} onKeyDown={event => moveTab(event, index)}>
              <Icon size={14} aria-hidden="true" /> {label}
              {locked && <LockKeyhole size={12} className="cm-toolkit-lock" aria-hidden="true" />}
            </button>
          );
        })}
      </div>

      <div id="toolkit-panel" role="tabpanel" aria-labelledby={`toolkit-tab-${tab}`}>
        {(toolError || (tab === 'goal' ? savings.error : tab === 'challenge' ? challenge.error : '')) &&
          <p className="capture-error" role="alert">{toolError || (tab === 'goal' ? savings.error : challenge.error)}</p>}

        {tab === 'overview' && (
          <div className="cm-toolkit-body cm-toolkit-new-body fade-in">
            {overview.isPending && <p className="cm-week-message" role="status">Đang tải chi tiêu tháng…</p>}
            {overview.isError && !overview.data && <div className="cm-week-message">
              <p role="alert">Chưa tải được chi tiêu tháng.</p>
              <button type="button" className="cm-toolkit-outline-btn" onClick={() => void overview.refetch()}>Thử lại</button>
            </div>}
            {overview.data && (
              <>
                <div className="cm-toolkit-overview-hero">
                  <div><span>Đã chi tháng này</span><strong>{monthStats.spent.toLocaleString('vi-VN')}đ</strong><small>{monthPercent}% hạn mức tháng</small></div>
                  <div className="cm-toolkit-overview-ring" style={{ '--ring-progress': `${monthPercent * 3.6}deg` } as CSSProperties}><b>{monthPercent}%</b></div>
                </div>
                <div className="cm-toolkit-stat-grid">
                  <div><small>Hôm nay</small><strong>{todaySpent.toLocaleString('vi-VN')}đ</strong></div>
                  <div><small>Tiền vào tháng</small><strong className="income">+{monthStats.income.toLocaleString('vi-VN')}đ</strong></div>
                  <div><small>Giao dịch chi</small><strong>{monthStats.count}</strong></div>
                  <div><small>Nhóm chi nhiều nhất</small><strong>{monthStats.topCategory ? ALL_CATEGORY_LABELS[monthStats.topCategory[0]] ?? 'Khác' : 'Chưa có'}</strong></div>
                </div>
                <div className="cm-toolkit-next-card"><ClipboardCheck size={18} /><div><strong>Gợi ý cho hôm nay</strong><span>{todaySpent <= budget.dailyLimit ? `Bạn còn khoảng ${(budget.dailyLimit - todaySpent).toLocaleString('vi-VN')}đ trong hạn mức ngày.` : 'Hôm nay đã vượt hạn mức ngày, hãy giảm một khoản chi nhỏ nhé.'}</span></div></div>
              </>
            )}
            <div className="cm-toolkit-action-grid">
              <button type="button" onClick={() => setTab('challenge')}><Flame size={17} /><span>Thử thách 30 ngày</span><ChevronRight size={15} /></button>
              <button type="button" onClick={() => setTab('goal')}><PiggyBank size={17} /><span>Đặt mục tiêu tiết kiệm</span><ChevronRight size={15} /></button>
              {showPaidTools && <>
                <button type="button" onClick={() => setTab('week')}><CalendarDays size={17} /><span>{PRO_FEATURES.week.title}</span><AccessIcon size={15} /></button>
                <button type="button" onClick={() => setTab('split')}><Users size={17} /><span>Chia bill nhóm</span><AccessIcon size={15} /></button>
              </>}
            </div>
          </div>
        )}

        {tab === 'challenge' && (
          <div className="cm-toolkit-body cm-toolkit-new-body fade-in">
            <div className="cm-challenge-hero">
              <div className="cm-challenge-hero-icon"><Flame size={23} /></div>
              <div><span>Thử thách 30 ngày</span><strong>Biến từng ngày nhỏ thành một khoản lớn.</strong><small>Ngày N = N × 10.000đ · Chạm vào ô để đánh dấu.</small></div>
            </div>
            <div className="cm-challenge-progress-head"><span>{challengeDays.length}/30 ngày hoàn thành</span><strong>{challengePercent}%</strong></div>
            <div className="cm-challenge-progress"><span style={{ width: `${challengePercent}%` }} /></div>
            <div className="cm-story-stats-row cm-toolkit-new-stats">
              <div className="cm-story-stat-box income"><small>Đã tiết kiệm</small><strong>+{challengeTotal.toLocaleString('vi-VN')}đ</strong></div>
              <div className="cm-story-stat-box expense"><small>Mục tiêu 30 ngày</small><strong>4.650.000đ</strong></div>
            </div>
            <div className="cm-challenge-grid cm-challenge-grid-new">
              {Array.from({ length: 30 }, (_, index) => index + 1).map(day => <button key={day} disabled={challengeDisabled} type="button" className={`cm-challenge-cell ${challengeDays.includes(day) ? 'done' : ''}`} onClick={() => void toggleChallengeDay(day)}><b>{day}</b><small>{(day * 10).toLocaleString('vi-VN')}k</small>{challengeDays.includes(day) && <Check size={12} />}</button>)}
            </div>
            {challengeDays.length > 0 && <button type="button" className="cm-toolkit-reset" disabled={challengeDisabled} onClick={() => void runToolAction(() => challenge.save([]))}><RotateCcw size={14} /> Làm lại thử thách</button>}
            {challenge.hasLegacy && <button type="button" className="cm-toolkit-outline-btn" disabled={challengeDisabled}
              onClick={() => void runToolAction(challenge.importLegacy)}>Chuyển thử thách trên máy vào tài khoản</button>}
          </div>
        )}

        {tab === 'goal' && (
          <div className="cm-toolkit-body cm-toolkit-new-body fade-in">
            <div className="cm-goal-card">
              <div className="cm-goal-card-top"><span className="cm-goal-icon"><PiggyBank size={21} /></span><span className="cm-goal-percent">{goalPercent}%</span></div>
              <span className="cm-goal-label">Mục tiêu hiện tại</span><strong>{goal.goalName}</strong>
              <div className="cm-goal-amount"><b>{goal.savedAmount.toLocaleString('vi-VN')}đ</b><span>/ {goal.targetAmount.toLocaleString('vi-VN')}đ</span></div>
              <div className="cm-challenge-progress"><span style={{ width: `${goalPercent}%` }} /></div>
            </div>
            <div className="cm-toolkit-section-title"><span>Nạp nhanh vào mục tiêu</span><small>Chọn một mức hoặc nhập số riêng</small></div>
            <div className="cm-goal-quick-grid">{[50_000, 100_000, 200_000, 500_000].map(amount => <button key={amount} type="button" disabled={savingsDisabled} onClick={() => void deposit(amount)}><Coins size={14} /> +{amount / 1000}k</button>)}</div>
            <div className="cm-goal-input-row"><input className="cm-cat-input" inputMode="numeric" placeholder="Nhập số tiền..." value={customDeposit ? Number(customDeposit).toLocaleString('vi-VN') : ''} onChange={event => setCustomDeposit(event.target.value.replace(/[^0-9]/g, '').slice(0, 13))} /><button type="button" className="cm-toolkit-primary-btn" disabled={savingsDisabled} onClick={() => void deposit(Number(customDeposit) || 0)}><Plus size={15} /> Nạp tiền</button></div>
            <div className="cm-goal-secondary-actions">
              {[100_000, 500_000].map(amount => <button key={amount} type="button" disabled={savingsDisabled || goal.savedAmount < amount} onClick={() => void withdraw(amount)}><RotateCcw size={13} /> Rút {amount / 1000}k</button>)}
            </div>
            <button type="button" className="cm-toolkit-outline-btn" disabled={savingsDisabled}
              onClick={() => setGoalDraft(goalDraft ? null : { goalName: goal.goalName, targetAmount: goal.targetAmount })}><Pencil size={14} /> {goalDraft ? 'Đóng chỉnh sửa mục tiêu' : 'Đổi tên hoặc số tiền mục tiêu'}</button>
            {goalDraft && <div className="cm-goal-edit">
              <label>Tên mục tiêu<input maxLength={100} value={goalDraft.goalName} onChange={event => setGoalDraft({ ...goalDraft, goalName: event.target.value })} /></label>
              <label>Số tiền đích<input inputMode="numeric" value={goalDraft.targetAmount.toLocaleString('vi-VN')} onChange={event => setGoalDraft({ ...goalDraft, targetAmount: Number(event.target.value.replace(/[^0-9]/g, '').slice(0, 13)) || 0 })} /></label>
              <button type="button" className="cm-toolkit-primary-btn" disabled={savingsDisabled || !goalDraft.goalName.trim()} onClick={() => {
                void runToolAction(() => savings.save({ ...goal, ...goalDraft })).then(ok => { if (ok) setGoalDraft(null); });
              }}>Lưu mục tiêu</button>
            </div>}
            <div className="cm-goal-history">
              <div className="cm-toolkit-section-title"><span>Lịch sử hũ</span><small>{goal.history.length ? (goal.history.length + ' lần cập nhật gần đây') : 'Chưa có giao dịch'}</small></div>
              {goal.history.length === 0 ? <p className="cm-toolkit-empty">Mỗi lần nạp hoặc rút sẽ xuất hiện ở đây.</p> : goal.history.slice(0, 5).map(entry => (
                <div className="cm-goal-history-row" key={entry.id}>
                  <span className={entry.amount >= 0 ? 'income' : 'expense'}>{entry.amount >= 0 ? '+' : '−'}</span>
                  <div><strong>{entry.note || (entry.amount >= 0 ? 'Nạp vào hũ' : 'Rút khỏi hũ')}</strong><small>{entry.date}</small></div>
                  <b className={entry.amount >= 0 ? 'income' : 'expense'}>{Math.abs(entry.amount).toLocaleString('vi-VN')}đ</b>
                </div>
              ))}
            </div>
            {savings.hasLegacy && <button type="button" className="cm-toolkit-outline-btn" disabled={savingsDisabled}
              onClick={() => void runToolAction(savings.importLegacy)}>Chuyển hũ trên máy vào tài khoản</button>}
          </div>
        )}

        {lockedFeature && (
          <div className="cm-toolkit-body cm-toolkit-new-body">
            <section className="cm-toolkit-pro-lock">
              <LockKeyhole size={22} aria-hidden="true" />
              <h3>{lockedFeature.title}</h3>
              <p>{lockedFeature.detail}</p>
              <Link className="cm-toolkit-primary-btn" to={PRO_SETTINGS_PATH}>
                <Crown size={16} aria-hidden="true" /> Mở khóa Pro
              </Link>
            </section>
          </div>
        )}

        {tab === 'week' && hasPro && <WeeklySpendingPanel />}

        {tab === 'split' && hasPro && (
          <div className="cm-toolkit-body cm-toolkit-new-body fade-in">
            <div className="cm-split-result-box cm-split-result-new"><small>Mỗi người cần đóng</small><strong>{perPerson.toLocaleString('vi-VN')}đ</strong><span>Đã làm tròn đến hàng nghìn · {people} người</span></div>
            <label className="cm-toolkit-field"><span>Tổng hóa đơn</span><div><input inputMode="numeric" value={numericBill ? numericBill.toLocaleString('vi-VN') : ''} onChange={event => setBillTotal(event.target.value.replace(/[^0-9]/g, ''))} placeholder="450.000" /><b>đ</b></div></label>
            <div className="cm-toolkit-control-card"><div><strong>Số người chia</strong><span>{people} người</span></div><div className="cm-toolkit-choice-grid">{[2, 3, 4, 5, 6, 8, 10].map(value => <button key={value} type="button" className={people === value ? 'active' : ''} onClick={() => selectPeople(value)}>÷{value}</button>)}</div><label className="cm-toolkit-people-custom"><span>Tùy chỉnh (1–100 người)</span><input type="text" inputMode="numeric" pattern="[0-9]*" maxLength={3} aria-label="Số người muốn chia bill" value={peopleInput} onChange={event => updatePeopleInput(event.target.value)} onBlur={() => setPeopleInput(String(people))} /></label></div>
            <div className="cm-toolkit-control-card"><div><strong>Phí dịch vụ / tip</strong><span>{tip}%</span></div><div className="cm-toolkit-choice-grid">{[0, 5, 8, 10].map(value => <button key={value} type="button" className={tip === value ? 'active' : ''} onClick={() => setTip(value)}>+{value}%</button>)}</div></div>
            <button type="button" className="cm-toolkit-outline-btn" onClick={() => setShowSplitDetails(value => !value)}>{showSplitDetails ? 'Ẩn danh sách người' : 'Đặt tên từng người'}</button>
            {showSplitDetails && <div className="cm-split-names">
              {splitRows.map((row, index) => <label key={index}><span>{index + 1}</span><input value={splitNames[index] || ''} placeholder={row.name} onChange={event => setSplitNames(current => { const next = [...current]; next[index] = event.target.value; return next; })} /></label>)}
              <div className="cm-split-breakdown">{splitRows.map(row => <div key={row.name}><span>{row.name}</span><b>{row.amount.toLocaleString('vi-VN')}đ</b></div>)}</div>
            </div>}
            <button type="button" className="cm-toolkit-primary-btn cm-toolkit-copy-btn" onClick={() => void copySplit}>{copied ? <Check size={17} /> : <Copy size={17} />}{copied ? 'Đã sao chép tin nhắn' : 'Sao chép để gửi nhóm'}</button>
          </div>
        )}
      </div>
    </section>
  );
}

