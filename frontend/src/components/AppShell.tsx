import { X } from 'lucide-react';
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useAppTheme } from '../contexts/ThemeContext';
import { wallpaperFilter } from '../constants/appearance';
import { useBankRealtime, type BankEvent } from '../hooks/useBankRealtime';
import { BottomDock } from './BottomDock';
import { LiveClock } from './LiveClock';
import { WalkingPets } from './WalkingPets';
import { WeatherScene } from './WeatherScene';

export function AppShell({ children }: { children: ReactNode }) {
  const { profile, registrationMessage, dismissRegistrationMessage } = useAuth();
  const { pathname } = useLocation();
  const isCalendar = /^\/app(?:\/calendar)?\/?$/i.test(pathname);
  const isAdmin = /^\/admin\/?$/i.test(pathname);
  const [bankEvent, setBankEvent] = useState<BankEvent | null>(null);
  const { theme, colorMode, wallpaper, weather } = useAppTheme();
  const pageWallpaper = isAdmin ? null : wallpaper;
  const onTransaction = useCallback((event: BankEvent) => setBankEvent(event), []);
  useBankRealtime(onTransaction);
  useEffect(() => {
    if (!bankEvent) return;
    const timer = setTimeout(() => setBankEvent(null), 8000);
    return () => clearTimeout(timer);
  }, [bankEvent]);

  return (
    <div className="cm-app-shell" data-app-theme={theme} data-color-mode={colorMode} data-admin-page={isAdmin ? '' : undefined} data-wallpaper={pageWallpaper ? '' : undefined}>
      {pageWallpaper && <div className="cm-app-wallpaper" aria-hidden="true"
        style={{ '--wallpaper-bleed': `${pageWallpaper.blur * 2}px` } as CSSProperties}>
        <img src={pageWallpaper.src} alt="" style={{ filter: wallpaperFilter(pageWallpaper) }} />
      </div>}
      <LiveClock timezone={profile?.timezone} />
      <main className="cm-app-content">
        {registrationMessage && (
          <div className="form-alert success registration-notice">
            <span role="status">{registrationMessage}</span>
            <button type="button" aria-label="Đóng thông báo tạo tài khoản" onClick={dismissRegistrationMessage}>
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}
        {children}
      </main>
      {!isAdmin && <WeatherScene effect={weather} />}
      {!isCalendar && !isAdmin && <WalkingPets />}
      {bankEvent && <div className="bank-notification-toast" role="status" aria-live="polite">
        <Link to={`/app/transactions?transaction=${encodeURIComponent(bankEvent.id)}`} onClick={() => setBankEvent(null)}>
          <strong>MB Bank · {bankEvent.type === 'income' ? 'Nhận tiền' : 'Chuyển tiền'}</strong>
          <span>{bankEvent.type === 'income' ? '+' : '−'}{bankEvent.amount.toLocaleString('vi-VN')} ₫</span>
        </Link>
        <button type="button" aria-label="Đóng thông báo" onClick={() => setBankEvent(null)}><X size={18} /></button>
      </div>}

      <BottomDock />
    </div>
  );
}
