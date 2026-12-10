import { Clock3 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

const vietnamTime = new Intl.DateTimeFormat('vi-VN', { timeStyle: 'medium', hourCycle: 'h23', timeZone: 'Asia/Ho_Chi_Minh' });

export function LiveClock({ timezone }: { timezone?: string }) {
  const [now, setNow] = useState(() => new Date());
  const formatter = useMemo(() => {
    if (!timezone) return vietnamTime;
    try {
      return new Intl.DateTimeFormat('vi-VN', { timeStyle: 'medium', hourCycle: 'h23', timeZone: timezone });
    } catch {
      return vietnamTime;
    }
  }, [timezone]);

  useEffect(() => {
    let timer = 0;
    function tick() {
      window.clearTimeout(timer);
      const current = new Date();
      setNow(current);
      timer = window.setTimeout(tick, 1000 - current.getMilliseconds());
    }

    tick();
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);

  return (
    <time className="cm-live-clock" role="timer" aria-label="Giờ hiện tại" dateTime={now.toISOString()}>
      <Clock3 size={16} aria-hidden="true" />
      {formatter.format(now)}
    </time>
  );
}
