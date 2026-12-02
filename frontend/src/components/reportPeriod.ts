export const REPORT_PERIODS = [
  { days: 1, label: '1 ngày' },
  { days: 7, label: '1 tuần' },
  { days: 30, label: '1 tháng' },
] as const;

export type ReportPeriod = (typeof REPORT_PERIODS)[number];
export type ReportRange = { from: string; to: string };
export type ReportTimeFilter = ReportPeriod | ReportRange | null;

export function reportDayKey(date: Date) {
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function offsetReportDay(dateKey: string, offset: number) {
  const date = new Date(dateKey);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function reportRange(period: ReportPeriod, today: string): ReportRange {
  return { from: offsetReportDay(today, 1 - period.days), to: today };
}

export function isInReportRange(date: string, range: ReportRange) {
  return date >= range.from && date <= range.to;
}

export function daysInReportRange({ from, to }: ReportRange) {
  return (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
}

export function reportRangeLabel(range: ReportRange) {
  const dateLabel = (key: string) => key.split('-').reverse().join('/');
  return range.from === range.to ? dateLabel(range.from) : `${dateLabel(range.from)} – ${dateLabel(range.to)}`;
}
