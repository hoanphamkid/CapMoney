import { useQuery } from '@tanstack/react-query';
import { ChevronRight, HandCoins, ReceiptText, Target, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { loansApi, loanTodayKey, outstanding } from '../services/loansApi';
import './calendar-reminder.css';

type Props = {
  userId: string;
  onHandled: (shown: boolean) => void;
  waitingForBudget: boolean;
  monthExpense: number | undefined;
  monthlyLimit: number;
  hideBudgetUsage: boolean;
  needsExpenseReminder: boolean;
  onViewBudget: () => void;
  onRecordExpense: () => void;
};

export function CalendarReminderDialog({
  userId, onHandled, waitingForBudget, monthExpense, monthlyLimit, hideBudgetUsage,
  needsExpenseReminder, onViewBudget, onRecordExpense,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const hasOpened = useRef(false);
  const today = loanTodayKey();
  const storageKey = `capmoney_reminder_dismissed:${userId}`;
  const [dismissedOn] = useState(() => {
    try { return localStorage.getItem(storageKey); } catch { return null; }
  });
  const dismissed = dismissedOn === today;
  const loans = useQuery({
    queryKey: ['calendar-reminder-loans', userId],
    queryFn: ({ signal }) => loansApi.list(signal),
    enabled: !dismissed,
    retry: false,
    staleTime: 0,
  });

  let overdue = 0;
  let dueToday = 0;
  for (const loan of loans.data?.loans ?? []) {
    if (!loan.dueOn || loan.dueOn > today || outstanding(loan) <= 0) continue;
    if (loan.dueOn < today) overdue++;
    else dueToday++;
  }

  const budgetUsage = monthlyLimit > 0 && monthExpense !== undefined ? monthExpense / monthlyLimit : 0;
  const showLoan = overdue > 0 || dueToday > 0;
  const overBudget = budgetUsage > 1;
  const kind = showLoan ? 'loan' : budgetUsage >= 0.75 ? 'budget'
    : !waitingForBudget && needsExpenseReminder ? 'expense' : null;
  const show = !dismissed && loans.isFetchedAfterMount && kind !== null;
  const nothingToShow = dismissed || (loans.isFetchedAfterMount && !waitingForBudget && kind === null);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!show || !element) return;
    element.showModal();
    hasOpened.current = true;
    return () => element.close();
  }, [show]);

  useEffect(() => {
    if (nothingToShow) onHandled(hasOpened.current);
  }, [nothingToShow, onHandled]);

  if (!show) return null;

  let message: string;
  if (overdue) message = `${overdue} khoản vay/mượn đã quá hạn.`;
  else if (dueToday) message = `${dueToday} khoản vay/mượn đến hạn hôm nay.`;
  else if (kind === 'expense') message = 'Hôm nay bạn chưa ghi khoản chi nào.';
  else if (overBudget) message = 'Bạn đã vượt ngân sách tháng.';
  else if (hideBudgetUsage) message = 'Bạn đã dùng phần lớn ngân sách tháng.';
  else message = `Bạn đã dùng ${Math.floor(budgetUsage * 100)}% ngân sách tháng.`;
  const ReminderIcon = { loan: HandCoins, budget: Target, expense: ReceiptText }[kind];

  function close() {
    dialog.current?.close();
    onHandled(true);
  }

  function dismiss() {
    try { localStorage.setItem(storageKey, today); } catch { /* The dialog still closes for this visit. */ }
    close();
  }

  return (
    <dialog
      ref={dialog}
      className="cm-calendar-reminder"
      data-kind={kind}
      data-urgent={overdue > 0 || (!showLoan && overBudget)}
      aria-labelledby="cm-reminder-title"
      aria-describedby="cm-reminder-message"
      onCancel={event => { event.preventDefault(); dismiss(); }}
    >
      <div className="cm-calendar-reminder-summary">
        <span className="cm-calendar-reminder-icon"><ReminderIcon size={22} aria-hidden="true" /></span>
        <div>
          <h2 id="cm-reminder-title">{kind === 'expense' ? 'Nhắc ghi chi' : 'Cần chú ý'}</h2>
          <p id="cm-reminder-message">{message}</p>
        </div>
      </div>
      <div className="cm-calendar-reminder-actions">
        <button type="button" className="cm-calendar-reminder-dismiss" onClick={dismiss}>Để sau</button>
        {kind === 'loan' ? (
          <Link className="cm-calendar-reminder-action" to="/app/loans?status=due" onClick={close}>
            Xem khoản vay <ChevronRight size={17} aria-hidden="true" />
          </Link>
        ) : (
          <button type="button" className="cm-calendar-reminder-action" onClick={() => {
            close();
            if (kind === 'budget') onViewBudget();
            else onRecordExpense();
          }}>
            {kind === 'budget' ? 'Xem ngân sách' : 'Ghi khoản chi'} <ChevronRight size={17} aria-hidden="true" />
          </button>
        )}
      </div>
      <button type="button" className="cm-calendar-reminder-close" aria-label="Đóng lời nhắc" onClick={dismiss}>
        <X size={19} aria-hidden="true" />
      </button>
    </dialog>
  );
}
