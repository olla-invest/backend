import { useState, type ReactNode } from 'react';
import { KeyRound, LogOut } from 'lucide-react';
import { useAuth } from '../auth';
import { isSuperAdmin, ROLE_LABELS } from '../format';
import { ChangeOwnPasswordModal } from '../modals/ChangeOwnPasswordModal';
import type { Route } from '../router';
import logoUrl from '../assets/olla-logo.svg';

type MenuItem = { section: Route['name']; label: string; href: string };

const MENU: MenuItem[] = [
  { section: 'dashboard', label: '서비스 현황', href: '#/dashboard' },
  { section: 'members', label: '회원관리', href: '#/members' },
  { section: 'service', label: '서비스 관리', href: '#/service' },
];

/** 최고 관리자에게만 보이는 메뉴 */
const ADMIN_MENU: MenuItem[] = [
  { section: 'admins', label: '관리자 계정', href: '#/admins' },
  { section: 'auditLogs', label: '감사 로그', href: '#/audit-logs' },
];

export function Logo() {
  return <img className="logo" src={logoUrl} alt="olla" />;
}

export function Layout({ route, children }: { route: Route; children: ReactNode }) {
  const { admin, logout } = useAuth();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const active = route.name === 'memberDetail' ? 'members' : route.name;

  const renderItem = (item: MenuItem) => (
    <a key={item.section} href={item.href} className={`menu-item${active === item.section ? ' is-active' : ''}`}>
      {item.label}
    </a>
  );

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-logo">
          <Logo />
        </div>
        <nav className="sidebar-menu">
          {MENU.map(renderItem)}
          {isSuperAdmin(admin?.role) && (
            <>
              <span className="menu-group-label">관리</span>
              {ADMIN_MENU.map(renderItem)}
            </>
          )}
        </nav>
        {admin && (
          <div className="sidebar-account">
            <div>
              <strong>{admin.name || admin.loginId}</strong>
              <span>{ROLE_LABELS[admin.role]}</span>
            </div>
            <div className="sidebar-account-actions">
              <button
                type="button"
                className="icon-button"
                aria-label="내 비밀번호 변경"
                title="내 비밀번호 변경"
                onClick={() => setPasswordOpen(true)}
              >
                <KeyRound size={18} />
              </button>
              <button type="button" className="icon-button" aria-label="로그아웃" title="로그아웃" onClick={logout}>
                <LogOut size={18} />
              </button>
            </div>
          </div>
        )}
      </aside>
      <main className="content">{children}</main>
      {passwordOpen && <ChangeOwnPasswordModal onClose={() => setPasswordOpen(false)} />}
    </div>
  );
}
