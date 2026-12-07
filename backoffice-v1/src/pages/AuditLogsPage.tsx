import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CalendarRange, ChevronDown, Search } from 'lucide-react';
import { errorMessage, type AdminAccount, type AuditLogListResponse, type AuditLogRow, type Query } from '../api';
import { useAuth } from '../auth';
import { Pagination } from '../components/Pagination';
import { FilterSelect } from '../components/FilterSelect';
import { AUDIT_ACTION_LABELS, AUDIT_ACTION_OPTIONS, formatDateTime, formatNumber, isSuperAdmin } from '../format';
import { ForbiddenPage } from './ForbiddenPage';

interface Filters {
  from: string;
  to: string;
  adminId: string;
  action: string;
  success: string;
  target: string;
}

interface ListState {
  filters: Filters;
  page: number;
  pageSize: number;
}

const PAGE_SIZES = [20, 50, 100];
const STATE_KEY = 'olla.backoffice.auditLogs';
const INITIAL_STATE: ListState = {
  filters: { from: '', to: '', adminId: '', action: '', success: '', target: '' },
  page: 1,
  pageSize: 20,
};

const FAILURE_LABELS: Record<string, string> = {
  INVALID_PASSWORD: '비밀번호 불일치',
  INACTIVE_ADMIN: '사용 중지된 계정',
  INVALID_CURRENT_PASSWORD: '현재 비밀번호 불일치',
};

function loadState(): ListState {
  try {
    const saved = sessionStorage.getItem(STATE_KEY);
    return saved ? { ...INITIAL_STATE, ...JSON.parse(saved) } : INITIAL_STATE;
  } catch {
    return INITIAL_STATE;
  }
}

/** 감사 로그 전체 조회 (최고 관리자 전용) */
export function AuditLogsPage() {
  const { api, admin } = useAuth();
  const allowed = isSuperAdmin(admin?.role);
  const [state, setState] = useState<ListState>(loadState);
  const [targetInput, setTargetInput] = useState(state.filters.target);
  const [admins, setAdmins] = useState<AdminAccount[]>([]);
  const [data, setData] = useState<AuditLogListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!allowed) return;
    api
      .get<{ admins: AdminAccount[] }>('/admin/admins')
      .then((result) => setAdmins(result.admins))
      .catch(() => setAdmins([]));
  }, [api, allowed]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { filters } = state;
    const query: Query = {
      from: filters.from,
      to: filters.to,
      adminId: filters.adminId,
      action: filters.action,
      success: filters.success,
      target: filters.target.trim(),
      page: state.page,
      pageSize: state.pageSize,
    };
    try {
      setData(await api.get<AuditLogListResponse>('/admin/audit-logs', query));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [api, state]);

  useEffect(() => {
    if (!allowed) return;
    try {
      sessionStorage.setItem(STATE_KEY, JSON.stringify(state));
    } catch {
      /* 저장하지 못해도 조회에는 영향이 없다. */
    }
    load();
  }, [allowed, state, load]);

  if (!allowed) return <ForbiddenPage title="감사 로그" />;

  const updateFilters = (patch: Partial<Filters>) =>
    setState((current) => ({ ...current, filters: { ...current.filters, ...patch }, page: 1 }));

  const submitTarget = (event: FormEvent) => {
    event.preventDefault();
    updateFilters({ target: targetInput });
  };

  const rows = data?.logs ?? [];
  const hasFilter = Object.values(state.filters).some(Boolean);

  return (
    <div className="page">
      <h1 className="page-title">감사 로그</h1>
      <p className="page-description">
        관리자 로그인, 회원 개인정보 열람·운영 조치, CSV 다운로드, 관리자 계정 변경 이력을 모두 확인합니다. 개인정보 원문과
        비밀번호는 기록되지 않습니다.
      </p>

      <section className="filter-panel">
        <div className="filter-row">
          <div className="filter-box filter-dates">
            <CalendarRange size={16} className="filter-icon" />
            <span className="filter-label">기간</span>
            <input
              type="date"
              aria-label="시작일"
              value={state.filters.from}
              max={state.filters.to || undefined}
              onChange={(event) => updateFilters({ from: event.target.value })}
            />
            <span className="filter-tilde">~</span>
            <input
              type="date"
              aria-label="종료일"
              value={state.filters.to}
              min={state.filters.from || undefined}
              onChange={(event) => updateFilters({ to: event.target.value })}
            />
          </div>
          <FilterSelect
            label="관리자"
            value={state.filters.adminId}
            options={admins.map((item) => ({ value: item.adminId, label: `${item.name} (${item.loginId})` }))}
            onChange={(adminId) => updateFilters({ adminId })}
          />
          <FilterSelect
            label="행위"
            value={state.filters.action}
            options={AUDIT_ACTION_OPTIONS.map((value) => ({ value, label: AUDIT_ACTION_LABELS[value] }))}
            onChange={(action) => updateFilters({ action })}
          />
          <FilterSelect
            label="결과"
            value={state.filters.success}
            options={[
              { value: 'true', label: '성공' },
              { value: 'false', label: '실패' },
            ]}
            onChange={(success) => updateFilters({ success })}
          />
        </div>
        <div className="filter-row">
          <form className="search-box" onSubmit={submitTarget}>
            <Search size={18} />
            <input
              value={targetInput}
              placeholder="대상 회원 ID · 관리자 로그인 ID로 검색하세요"
              onChange={(event) => setTargetInput(event.target.value)}
            />
          </form>
          {hasFilter && (
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setTargetInput('');
                updateFilters(INITIAL_STATE.filters);
              }}
            >
              조건 초기화
            </button>
          )}
        </div>
      </section>

      <div className="table-toolbar">
        <span className="selection-count" />
        <div className="select-wrap select-small">
          <select
            aria-label="페이지 크기"
            value={state.pageSize}
            onChange={(event) => setState((current) => ({ ...current, pageSize: Number(event.target.value), page: 1 }))}
          >
            {PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </div>
      </div>

      <div className="table-card">
        <table className="data-table audit-table">
          <thead>
            <tr>
              <th>일시</th>
              <th>관리자</th>
              <th>대상</th>
              <th className="align-left">내용</th>
              <th>결과</th>
              <th>IP</th>
            </tr>
          </thead>
          <tbody>
            {error ? (
              <tr>
                <td colSpan={6} className="table-message is-error">
                  {error}
                  <button type="button" className="link-button" onClick={load}>
                    다시 시도
                  </button>
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="table-message">
                  {loading ? '불러오는 중…' : '조건에 맞는 기록이 없습니다.'}
                </td>
              </tr>
            ) : (
              rows.map((log) => (
                <tr key={log.logId}>
                  <td className="muted small">{formatDateTime(log.createdAt)}</td>
                  <td className="small">
                    {log.admin.name}
                    <span className="muted"> ({log.admin.loginId})</span>
                  </td>
                  <td className="small">
                    <TargetCell target={log.target} />
                  </td>
                  <td className="align-left small cell-wrap">{log.description}</td>
                  <td className="small">
                    {log.success ? (
                      <span className="result-ok">성공</span>
                    ) : (
                      <span className="result-failed" title={log.failureCode ?? undefined}>
                        실패{log.failureCode ? ` · ${FAILURE_LABELS[log.failureCode] ?? log.failureCode}` : ''}
                      </span>
                    )}
                  </td>
                  <td className="muted small">{log.ipAddress ?? '-'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        {loading && rows.length > 0 && <div className="table-loading" aria-hidden="true" />}
      </div>

      <div className="table-footer">
        <span>전체 {formatNumber(data?.totalCount ?? 0)} 건</span>
        {data && data.totalPages > 1 && (
          <Pagination page={state.page} totalPages={data.totalPages} onChange={(page) => setState((current) => ({ ...current, page }))} />
        )}
      </div>
    </div>
  );
}

function TargetCell({ target }: { target: AuditLogRow['target'] }) {
  if (!target) return <span className="muted">-</span>;
  if (target.type === 'user') {
    return (
      <a className="text-link" href={`#/members/${target.userId}`}>
        {target.username}
      </a>
    );
  }
  if (target.type === 'admin') {
    return (
      <span>
        관리자 {target.loginId}
      </span>
    );
  }
  return (
    <span className="cell-ellipsis" title={target.label}>
      {target.label}
    </span>
  );
}
