import { HandCoins, Home, PieChart, UserRound } from 'lucide-react';
import { useState, type CSSProperties, type MouseEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import './bottom-dock.css';

const dockItems = [
  { label: 'Trang chủ', icon: Home, to: '/app', matchPaths: ['/app', '/app/calendar'] },
  { label: 'Thống kê', icon: PieChart, to: '/app/dashboard', matchPaths: ['/app/dashboard'] },
  { label: 'Vay & cho mượn', icon: HandCoins, to: '/app/loans', matchPaths: ['/app/loans', '/app/transactions'] },
  { label: 'Cá nhân', icon: UserRound, to: '/app/settings', matchPaths: ['/app/settings'] },
];

export function BottomDock() {
  const { pathname } = useLocation();
  const activeIndex = dockItems.findIndex(item => item.matchPaths.includes(pathname));
  const [reach, setReach] = useState<{ index: number; sequence: number } | null>(null);

  function reachTab(event: MouseEvent<HTMLAnchorElement>, index: number) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setReach(current => ({ index, sequence: (current?.sequence ?? 0) + 1 }));
  }

  return (
    <nav className="cm-bottom-dock" aria-label="Điều hướng chính"
      style={{ '--cm-dock-count': dockItems.length, '--cm-dock-index': Math.max(0, activeIndex) } as CSSProperties}>
      <span className="cm-dock-frog" aria-hidden="true">
        <img className="cm-dock-frog-sprite" src="/icons/dock-frog.webp" alt="" draggable={false} />
      </span>
      <div className="cm-dock-tabs">
        <span className="cm-dock-highlight" aria-hidden="true" hidden={activeIndex < 0} />
        {dockItems.map(({ label, icon: Icon, to }, index) => (
          <Link key={to} to={to} className={`cm-dock-item${index === activeIndex ? ' active' : ''}`}
            aria-label={label} aria-current={index === activeIndex ? 'page' : undefined} title={label}
            onClick={event => reachTab(event, index)}>
            <Icon size={21} />
          </Link>
        ))}
        {reach && <span className="cm-dock-tongue" key={reach.sequence} aria-hidden="true"
          style={{ '--cm-frog-target': reach.index } as CSSProperties}
          onAnimationEnd={() => setReach(current => current === reach ? null : current)}>
          <span className="cm-dock-tongue-tip" />
        </span>}
      </div>
    </nav>
  );
}
