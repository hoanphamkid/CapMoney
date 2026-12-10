import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useTransactionStats } from '../hooks/useTransactionStats';
import { offsetReportDay, reportDayKey, reportRangeLabel } from './reportPeriod';

const weekdays = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const dateFormat = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', timeZone: 'UTC' });
const fullDateFormat = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'full', timeZone: 'UTC' });
const moneyFormat = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

export function WeeklySpendingPanel() {
  const [weekOffset, setWeekOffset] = useState(0);
  const [selectedDate, setSelectedDate] = useState<string>();
  const now = new Date();
  const today = reportDayKey(now);
  const daysSinceMonday = (now.getDay() + 6) % 7;
  const from = offsetReportDay(today, weekOffset * 7 - daysSinceMonday);
  const sunday = offsetReportDay(from, 6);
  const to = sunday < today ? sunday : today;
  const stats = useTransactionStats({ from, to, type: 'expense' });
  const days = weekdays.map((label, index) => {
    const date = offsetReportDay(from, index);
    return { label, date, expense: stats.data?.days[date]?.expense ?? 0 };
  });
  const maxExpense = Math.max(1, ...days.map(day => day.expense));
  const activeDate = selectedDate && selectedDate >= from && selectedDate <= to ? selectedDate : to;
  const activeStats = stats.data?.days[activeDate];
  const total = stats.data?.expense ?? 0;

  function changeWeek(direction: -1 | 1) {
    setWeekOffset(current => Math.min(0, current + direction));
    setSelectedDate(undefined);
  }

  return (
    <section className="cm-toolkit-body cm-toolkit-new-body cm-week-spending fade-in" aria-label="Chi tiêu tuần">
      <div className="cm-week-nav">
        <button className="cm-crop-icon-btn" type="button" aria-label="Tuần trước" onClick={() => changeWeek(-1)}>
          <ChevronLeft size={18} />
        </button>
        <div>
          <h3>{weekOffset === 0 ? 'Tuần này' : 'Chi tiêu theo tuần'}</h3>
          <small>{reportRangeLabel({ from, to: sunday })}</small>
        </div>
        <button className="cm-crop-icon-btn" type="button" aria-label="Tuần sau" disabled={weekOffset === 0} onClick={() => changeWeek(1)}>
          <ChevronRight size={18} />
        </button>
      </div>

      {stats.isPending && <p className="cm-week-message" role="status">Đang tải chi tiêu tuần…</p>}
      {stats.isError && !stats.data && (
        <div className="cm-week-message">
          <p role="alert">Chưa tải được chi tiêu tuần.</p>
          <button className="cm-toolkit-outline-btn" type="button" onClick={() => void stats.refetch()}>Thử lại</button>
        </div>
      )}

      {stats.data && (
        <>
          <figure className="cm-week-figure" aria-label="Chi tiêu từng ngày">
            <div className="cm-week-total">
              <small>{weekOffset === 0 ? 'Đã chi tuần này' : 'Đã chi trong tuần'}</small>
              <strong>{moneyFormat.format(total)}</strong>
            </div>
            <div className="cm-week-chart" role="group" aria-label="Chọn ngày trong tuần">
              {days.map(({ label, date, expense }) => {
                const isFuture = date > today;
                const fullDate = fullDateFormat.format(new Date(date));
                return (
                  <button key={date} type="button" aria-pressed={date === activeDate} disabled={isFuture}
                    aria-label={`${fullDate}, ${isFuture ? 'chưa đến ngày' : moneyFormat.format(expense)}`}
                    onClick={() => setSelectedDate(date)}>
                    <span className="cm-week-bar" aria-hidden="true">
                      <span style={{ height: expense > 0 ? `${expense / maxExpense * 100}%` : '2px' }} />
                    </span>
                    <span className="cm-week-day" aria-hidden="true">{label}</span>
                    <time dateTime={date} aria-hidden="true">{dateFormat.format(new Date(date))}</time>
                  </button>
                );
              })}
            </div>
          </figure>
          <div className="cm-week-day-detail" aria-live="polite">
            <div><time dateTime={activeDate}>{fullDateFormat.format(new Date(activeDate))}</time><small>{activeStats?.count ?? 0} khoản chi</small></div>
            <strong>{moneyFormat.format(activeStats?.expense ?? 0)}</strong>
          </div>
        </>
      )}
    </section>
  );
}
