import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { errorMessage, type AdminAccount } from '../api';
import { useAuth } from '../auth';
import { useToast } from '../components/Toast';
import { formatDateTime, isSuperAdmin, ROLE_LABELS } from '../format';
import { AdminFormModal } from '../modals/AdminFormModal';
import { AdminPasswordResetModal } from '../modals/AdminPasswordResetModal';
import { ForbiddenPage } from './ForbiddenPage';

type Dialog = { kind: 'create' } | { kind: 'edit'; account: AdminAccount } | { kind: 'password'; account: AdminAccount } | null;

/** 관리자 계정 관리 (최고 관리자 전용) */
export function AdminsPage() {
  const { api, admin } = useAuth();
  const toast = useToast();
  const [accounts, setAccounts] = useState<AdminAccount[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const allowed = isSuperAdmin(admin?.role);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.get<{ admins: AdminAccount[] }>('/admin/admins');
      setAccounts(result.admins);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (allowed) load();
  }, [allowed, load]);

  if (!allowed) return <ForbiddenPage title="관리자 계정" />;

  const done = (message: string) => {
    setDialog(null);
    toast(message);
    load();
  };

  const rows = accounts ?? [];

  return (
    <div className="page">
      <h1 className="page-title">관리자 계정</h1>
      <p className="page-description">
        백오피스에 로그인할 수 있는 관리자 계정을 관리합니다. 계정은 삭제하지 않고 사용 중지하며, 모든 변경은 감사 로그에
        남습니다.
      </p>

      <div className="table-toolbar">
        <span className="selection-count">전체 {rows.length}명</span>
        <button type="button" className="button button-small button-primary" onClick={() => setDialog({ kind: 'create' })}>
          <Plus size={14} /> 관리자 추가
        </button>
      </div>

      <div className="table-card">
        <table className="data-table">
          <thead>
            <tr>
              <th className="align-left">로그인 ID</th>
              <th>이름</th>
              <th>역할</th>
              <th>상태</th>
              <th>최근 로그인</th>
              <th>생성일</th>
              <th>관리</th>
            </tr>
          </thead>
          <tbody>
            {error ? (
              <tr>
                <td colSpan={7} className="table-message is-error">
                  {error}
                  <button type="button" className="link-button" onClick={load}>
                    다시 시도
                  </button>
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="table-message">
                  {loading || accounts === null ? '불러오는 중…' : '관리자 계정이 없습니다.'}
                </td>
              </tr>
            ) : (
              rows.map((account) => {
                const isSelf = account.adminId === admin?.adminId;
                return (
                  <tr key={account.adminId} className={account.isActive ? undefined : 'is-dimmed'}>
                    <td className="align-left strong">
                      {account.loginId}
                      {isSelf && <span className="self-tag">나</span>}
                    </td>
                    <td>{account.name}</td>
                    <td>{ROLE_LABELS[account.role]}</td>
                    <td>
                      <span className={`status-badge ${account.isActive ? 'status-active' : 'status-deleted'}`}>
                        {account.isActive ? '사용' : '사용 중지'}
                      </span>
                    </td>
                    <td className="muted small">{formatDateTime(account.lastLoginAt)}</td>
                    <td className="muted small">{formatDateTime(account.createdAt)}</td>
                    <td>
                      <div className="row-actions">
                        <button type="button" className="button button-small button-white" onClick={() => setDialog({ kind: 'edit', account })}>
                          수정
                        </button>
                        <button
                          type="button"
                          className="button button-small button-white"
                          disabled={isSelf}
                          title={isSelf ? "본인 비밀번호는 왼쪽 아래 '내 비밀번호 변경'에서 바꿔주세요." : undefined}
                          onClick={() => setDialog({ kind: 'password', account })}
                        >
                          비밀번호 재설정
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {dialog?.kind === 'create' && <AdminFormModal api={api} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'edit' && (
        <AdminFormModal
          api={api}
          account={dialog.account}
          isSelf={dialog.account.adminId === admin?.adminId}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      )}
      {dialog?.kind === 'password' && (
        <AdminPasswordResetModal api={api} account={dialog.account} onClose={() => setDialog(null)} onDone={done} />
      )}
    </div>
  );
}
