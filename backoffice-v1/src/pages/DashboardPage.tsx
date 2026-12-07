import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { CalendarRange, Download } from 'lucide-react';
import { errorMessage, type DashboardAnalytics, type DashboardBehavior, type DashboardSummary, type Share } from '../api';
import { useAuth } from '../auth';
import { useToast } from '../components/Toast';
import { addDays, formatDate, formatDateTime, formatNumber, PROVIDER_LABELS, todayKst } from '../format';

interface Period {
  from: string;
  to: string;
}

const QUICK_RANGES = [7, 30, 90];
const STATE_KEY = 'olla.backoffice.dashboard';

const DEVICE_LABELS: Record<string, string> = {
  mobile: '모바일',
  desktop: '데스크톱',
  tablet: '태블릿',
  other: '기타',
  unknown: '알 수 없음',
};
const OS_LABELS: Record<string, string> = { other: '기타', unknown: '알 수 없음' };

const TIME_BAND_LABELS: Record<string, string> = {
  preMarket: '장 시작 전 (06~09시)',
  market: '장중 (09~16시)',
  afterMarket: '장마감 후 (16~24시)',
  night: '심야 (00~06시)',
};
const RESOLUTION_LABELS: Record<string, string> = { other: '기타', '(not set)': '알 수 없음' };

const FEATURE_LABELS: Record<string, string> = {
  market_view: '마켓뷰',
  filter: '필터',
  issue_theme: '이슈 테마보드',
  search: '검색',
};
const FIRST_FILTER_LABELS: Record<string, string> = {
  within10m: '10분 내',
  within1h: '1시간 내',
  within1d: '1일 내',
  after1d: '1일 이후',
  never: '미사용',
};
const VIEW_LABELS: Record<string, string> = { heatmap: '히트맵', ranking: '랭킹뷰', list: '리스트' };
const FREQUENCY_LABELS: Record<string, string> = {
  weekly1to2: '주 1~2회',
  weekly3to4: '주 3~4회',
  almostDaily: '거의 매일',
};

type PendingSource = 'GA4 연동 필요' | 'GA4 조회 실패' | '이벤트 수집 전';
type Ga4Ok = Extract<DashboardAnalytics, { status: 'ok' }>;
type BehaviorData = Exclude<DashboardBehavior, { since: null }>;

function defaultPeriod(): Period {
  const to = todayKst();
  return { from: addDays(to, -29), to };
}

function loadPeriod(): Period {
  try {
    const saved = sessionStorage.getItem(STATE_KEY);
    return saved ? { ...defaultPeriod(), ...JSON.parse(saved) } : defaultPeriod();
  } catch {
    return defaultPeriod();
  }
}

/** 서비스 현황 (기획서 6장). 서비스 DB 로 계산할 수 있는 지표부터 제공한다. */
export function DashboardPage() {
  const { api } = useAuth();
  const toast = useToast();
  const [period, setPeriod] = useState<Period>(loadPeriod);
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.get<DashboardSummary>('/admin/dashboard', { from: period.from, to: period.to }));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [api, period]);

  useEffect(() => {
    try {
      sessionStorage.setItem(STATE_KEY, JSON.stringify(period));
    } catch {
      /* 저장하지 못해도 조회에는 영향이 없다. */
    }
    load();
  }, [period, load]);

  const setQuickRange = (days: number) => {
    const to = todayKst();
    setPeriod({ from: addDays(to, -(days - 1)), to });
  };

  const downloadCsv = async () => {
    setDownloading(true);
    try {
      await api.download('/admin/dashboard/export', { from: period.from, to: period.to }, `olla-dashboard-${period.from}_${period.to}.csv`);
      toast('서비스 현황 CSV 다운로드를 시작했습니다.');
    } catch (caught) {
      toast(errorMessage(caught), 'error');
    } finally {
      setDownloading(false);
    }
  };

  const today = todayKst();

  return (
    <div className="page">
      <div className="page-header">
        <h1 className="page-title">서비스 현황</h1>
        <button type="button" className="button button-small" disabled={downloading || !data} onClick={downloadCsv}>
          <Download size={14} /> {downloading ? '내려받는 중…' : 'CSV 다운로드'}
        </button>
      </div>

      <section className="filter-panel dashboard-filter">
        <div className="filter-row">
          <div className="filter-box filter-dates">
            <CalendarRange size={16} className="filter-icon" />
            <span className="filter-label">조회 기간</span>
            <input
              type="date"
              aria-label="조회 시작일"
              value={period.from}
              max={period.to}
              onChange={(event) => event.target.value && setPeriod((current) => ({ ...current, from: event.target.value }))}
            />
            <span className="filter-tilde">~</span>
            <input
              type="date"
              aria-label="조회 종료일"
              value={period.to}
              min={period.from}
              max={today}
              onChange={(event) => event.target.value && setPeriod((current) => ({ ...current, to: event.target.value }))}
            />
          </div>
          <div className="quick-ranges" role="group" aria-label="빠른 기간 선택">
            {QUICK_RANGES.map((days) => {
              const active = period.to === today && period.from === addDays(today, -(days - 1));
              return (
                <button
                  key={days}
                  type="button"
                  className={`quick-range${active ? ' is-active' : ''}`}
                  aria-pressed={active}
                  onClick={() => setQuickRange(days)}
                >
                  최근 {days}일
                </button>
              );
            })}
          </div>
        </div>
        {data && (
          <p className="dashboard-meta">
            비교 기준: 직전 {data.previousPeriod.days}일 ({data.previousPeriod.from} ~ {data.previousPeriod.to}) · 집계 시각{' '}
            {formatDateTime(data.generatedAt)}
            <Ga4Status analytics={data.analytics} />
            {' · '}
            {data.behavior.since
              ? `행동 이벤트 ${formatDate(data.behavior.since)}부터 수집`
              : '행동 이벤트 수집 전 (프론트 연동 대기)'}
          </p>
        )}
      </section>

      {error ? (
        <div className="empty-state is-error">
          {error}
          <button type="button" className="link-button" onClick={load}>
            다시 시도
          </button>
        </div>
      ) : !data ? (
        <div className="empty-state">{loading ? '불러오는 중…' : ''}</div>
      ) : (
        <div className={`dashboard${loading ? ' is-loading' : ''}`}>
          <MetricSection title="유입 · 가입" question="처음 들어온 사람이 계정을 만들었는가">
            <MetricCard label="가입 완료" note="기간 내 가입한 회원 수 (탈퇴 회원 포함)">
              <strong className="metric-value">
                {formatNumber(data.signups.current)}
                <small>명</small>
              </strong>
              <Delta change={data.signups.change} rate={data.signups.changeRate} unit="명" />
            </MetricCard>
            <MetricCard label="가입경로 1위" note="가입 완료 기준 경로별 비중">
              <strong className="metric-value">
                {data.signups.topProvider ? PROVIDER_LABELS[data.signups.topProvider.key as keyof typeof PROVIDER_LABELS] : '-'}
                {data.signups.topProvider && <small>{data.signups.topProvider.share}%</small>}
              </strong>
              <ShareBars items={data.signups.byProvider} labelOf={(key) => PROVIDER_LABELS[key as keyof typeof PROVIDER_LABELS] ?? key} unit="명" />
            </MetricCard>
            <Ga4Card label="신규 사용자" note="GA4 기준 기간 내 처음 방문한 사용자 수" analytics={data.analytics}>
              {(ga) => (
                <>
                  <strong className="metric-value">
                    {formatNumber(ga.newUsers.current)}
                    <small>명</small>
                  </strong>
                  <Delta change={ga.newUsers.change} rate={ga.newUsers.changeRate} unit="명" />
                </>
              )}
            </Ga4Card>
            <Ga4Card label="랜딩 → 가입 전환율" note="가입 완료(서비스 DB) ÷ 신규 사용자(GA4)" analytics={data.analytics}>
              {(ga) => (
                <>
                  <strong className="metric-value">
                    {ga.signupConversion.current ?? '-'}
                    {ga.signupConversion.current !== null && <small>%</small>}
                  </strong>
                  {ga.signupConversion.changePp !== null && <DeltaValue change={ga.signupConversion.changePp} unit="%p" />}
                </>
              )}
            </Ga4Card>
          </MetricSection>

          <MetricSection title="핵심 기능 도달" question="가입한 사용자가 핵심 기능에 도달했는가">
            <BehaviorCard
              label="핵심 기능 도달률"
              note="가입 후 7일 안에 필터 적용 또는 마켓뷰 진입 (이벤트 수집 시작 이후 가입자 기준)"
              behavior={data.behavior}
            >
              {({ activation }) => (
                <>
                  <Percent value={activation.reachRate} />
                  <span className="metric-delta is-flat">
                    가입 {formatNumber(activation.cohort)}명 중 {formatNumber(activation.reached)}명
                    {activation.windowOpen > 0 && ` · 판정 중 ${formatNumber(activation.windowOpen)}명`}
                  </span>
                </>
              )}
            </BehaviorCard>
            <BehaviorCard label="첫 필터 적용까지 (중앙값)" note="가입부터 첫 필터 적용까지 걸린 시간의 중앙값" behavior={data.behavior}>
              {({ activation }) => <strong className="metric-value">{formatDuration(activation.medianSecondsToFirstFilter)}</strong>}
            </BehaviorCard>
            <BehaviorCard label="세션당 필터 적용" note="필터 적용 횟수 ÷ 필터를 쓴 세션 수" behavior={data.behavior}>
              {({ activation }) => (
                <strong className="metric-value">
                  {activation.filtersPerSession ?? '-'}
                  {activation.filtersPerSession !== null && <small>회</small>}
                </strong>
              )}
            </BehaviorCard>
            <BehaviorCard label="기능별 사용률" note="기간 내 활동 회원 중 각 기능을 1회 이상 쓴 비율" behavior={data.behavior}>
              {({ activation }) => (
                <>
                  <ShareBars items={activation.featureUsage} labelOf={(key) => FEATURE_LABELS[key] ?? key} unit="명" alwaysShow />
                  <span className="metric-note">활동 회원 {formatNumber(activation.activeUsers)}명 기준</span>
                </>
              )}
            </BehaviorCard>
            <BehaviorCard label="첫 사용까지 소요시간 분포" note="가입 → 첫 필터 적용 기준" behavior={data.behavior}>
              {({ activation }) => (
                <ShareBars items={activation.firstFilterBuckets} labelOf={(key) => FIRST_FILTER_LABELS[key] ?? key} unit="명" />
              )}
            </BehaviorCard>
          </MetricSection>

          <MetricSection title="탐색 깊이" question="들어온 사람이 얼마나 깊이 탐색했는가">
            <Ga4Card label="평균 참여 시간" note="GA4 활성 사용자 1명당 참여 시간 (화면을 보고 있던 시간)" analytics={data.analytics}>
              {(ga) => (
                <>
                  <strong className="metric-value">{formatDuration(ga.avgEngagementSeconds.current)}</strong>
                  {ga.avgEngagementSeconds.change !== null && <DeltaValue change={ga.avgEngagementSeconds.change} unit="초" />}
                </>
              )}
            </Ga4Card>
            <BehaviorCard label="종목 상세 진입률" note="세션 중 종목 상세를 1회 이상 연 비율" behavior={data.behavior}>
              {({ depth }) => (
                <>
                  <Percent value={depth.detailRate} />
                  <span className="metric-delta is-flat">
                    세션 {formatNumber(depth.sessions)}개 중 {formatNumber(depth.detailSessions)}개
                  </span>
                </>
              )}
            </BehaviorCard>
            <BehaviorCard label="검색 무매칭률" note="결과 0건 검색 ÷ 전체 검색" behavior={data.behavior}>
              {({ depth }) => (
                <>
                  <Percent value={depth.emptySearchRate} />
                  <span className="metric-delta is-flat">
                    검색 {formatNumber(depth.searches)}회 중 {formatNumber(depth.emptySearches)}회
                  </span>
                </>
              )}
            </BehaviorCard>
            <BehaviorCard label="뷰 전환 비중" note="보기 전환 시 고른 보기의 비중" behavior={data.behavior}>
              {({ depth }) => <ShareBars items={depth.viewSwitches} labelOf={(key) => VIEW_LABELS[key] ?? key} unit="회" />}
            </BehaviorCard>
            <BehaviorCard label="결과 0건 검색어" note="결과가 없었던 검색어 상위 5개" behavior={data.behavior}>
              {({ depth }) =>
                depth.topEmptyQueries.length === 0 ? (
                  <span className="metric-empty">기간 내 데이터가 없습니다.</span>
                ) : (
                  <ol className="rank-list">
                    {depth.topEmptyQueries.map((item, index) => (
                      <li key={item.query}>
                        <span className="rank-no">{index + 1}</span>
                        <span className="rank-query">{item.query}</span>
                        <span className="rank-count">{formatNumber(item.count)}회</span>
                      </li>
                    ))}
                  </ol>
                )
              }
            </BehaviorCard>
          </MetricSection>

          <MetricSection title="재방문" question="다시 돌아오는가, 얼마나 자주 오는가">
            <Ga4Card label="WAU (DAU · MAU)" note="GA4 기준, 조회 종료일까지 7일 · 1일 · 28일 활성 사용자" analytics={data.analytics}>
              {(ga) => (
                <>
                  <strong className="metric-value">
                    {formatNumber(ga.activeUsers.wau)}
                    <small>명</small>
                  </strong>
                  <span className="metric-delta is-flat">
                    DAU {formatNumber(ga.activeUsers.dau)} · MAU {formatNumber(ga.activeUsers.mau)} · 일평균{' '}
                    {formatNumber(ga.activeUsers.avgDau)}명
                  </span>
                </>
              )}
            </Ga4Card>
            <Ga4Card label="고착도 DAU/MAU" note="GA4 일별 DAU/MAU 를 기간 평균한 값" analytics={data.analytics}>
              {(ga) => (
                <strong className="metric-value">
                  {ga.stickiness ?? '-'}
                  {ga.stickiness !== null && <small>%</small>}
                </strong>
              )}
            </Ga4Card>
            <Ga4Card label="시간대별 접속 분포" note="GA4 세션 시작 시각 기준 (GA4 속성 시간대)" analytics={data.analytics}>
              {(ga) => <ShareBars items={ga.timeBands} labelOf={(key) => TIME_BAND_LABELS[key] ?? key} unit="회" />}
            </Ga4Card>
            <BehaviorCard label="D7 재방문율" note="가입 다음 날부터 7일 안에 다시 온 비율 (7일이 다 지난 가입자 기준)" behavior={data.behavior}>
              {({ retention }) => <RetentionValue value={retention.d7} />}
            </BehaviorCard>
            <BehaviorCard label="D30 재방문율" note="가입 다음 날부터 30일 안에 다시 온 비율 (30일이 다 지난 가입자 기준)" behavior={data.behavior}>
              {({ retention }) => <RetentionValue value={retention.d30} />}
            </BehaviorCard>
            <BehaviorCard label="접속 빈도 분포" note="최근 4주 활동일 수 ÷ 4 (조회 종료일 기준)" behavior={data.behavior}>
              {({ retention }) => (
                <>
                  <ShareBars items={retention.frequency.buckets} labelOf={(key) => FREQUENCY_LABELS[key] ?? key} unit="명" />
                  <span className="metric-note">
                    {retention.frequency.from} ~ {retention.frequency.to} 활동 회원 {formatNumber(retention.frequency.activeUsers)}명
                  </span>
                </>
              )}
            </BehaviorCard>
          </MetricSection>

          <MetricSection
            title="이용 환경"
            question={
              data.environment.loginHistorySince
                ? `회원 로그인 기록 기준 · ${formatDate(data.environment.loginHistorySince)}부터 기록 · 로그인 ${formatNumber(data.environment.totalLogins)}회`
                : '회원 로그인 기록 기준 · 아직 기록이 없습니다'
            }
          >
            <MetricCard label="기기" note="로그인 횟수 기준 비중 (방문 기준인 GA4 값과 다를 수 있음)">
              <ShareBars items={data.environment.devices} labelOf={(key) => DEVICE_LABELS[key] ?? key} unit="회" />
            </MetricCard>
            <MetricCard label="운영체제" note="로그인 횟수 기준 비중">
              <ShareBars items={data.environment.os} labelOf={(key) => OS_LABELS[key] ?? key} unit="회" />
            </MetricCard>
            <Ga4Card label="해상도" note="GA4 활성 사용자 기준 상위 4개" analytics={data.analytics}>
              {(ga) => <ShareBars items={ga.resolutions} labelOf={(key) => RESOLUTION_LABELS[key] ?? key} unit="명" />}
            </Ga4Card>
          </MetricSection>
        </div>
      )}
    </div>
  );
}

function MetricSection({ title, question, children }: { title: string; question: string; children: ReactNode }) {
  return (
    <section className="metric-section">
      <div className="metric-section-header">
        <h2>{title}</h2>
        <span>{question}</span>
      </div>
      <div className="metric-grid">{children}</div>
    </section>
  );
}

function MetricCard({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <article className="metric-card">
      <span className="metric-label" title={note}>
        {label}
      </span>
      {children}
      {note && <span className="metric-note">{note}</span>}
    </article>
  );
}

function PendingCard({ label, source, detail }: { label: string; source: PendingSource; detail?: string }) {
  return (
    <article className="metric-card is-pending">
      <span className="metric-label">{label}</span>
      <strong className="metric-value">-</strong>
      <span className="pending-tag" title={detail}>
        {source}
      </span>
    </article>
  );
}

/** GA4 값으로 그리는 카드. 연동 전이거나 조회에 실패하면 대기 카드로 보인다. */
function Ga4Card({
  label,
  note,
  analytics,
  children,
}: {
  label: string;
  note: string;
  analytics: DashboardAnalytics;
  children: (ga: Ga4Ok) => ReactNode;
}) {
  if (analytics.status !== 'ok') {
    return (
      <PendingCard
        label={label}
        source={analytics.status === 'not_configured' ? 'GA4 연동 필요' : 'GA4 조회 실패'}
        detail={analytics.message}
      />
    );
  }
  return (
    <MetricCard label={label} note={note}>
      {children(analytics)}
    </MetricCard>
  );
}

/** 행동 이벤트로 그리는 카드. 이벤트가 아직 하나도 없으면 대기 카드로 보인다. */
function BehaviorCard({
  label,
  note,
  behavior,
  children,
}: {
  label: string;
  note: string;
  behavior: DashboardBehavior;
  children: (data: BehaviorData) => ReactNode;
}) {
  if (behavior.since === null) {
    return <PendingCard label={label} source="이벤트 수집 전" detail="프론트가 POST /activities 로 이벤트를 보내기 시작하면 채워집니다." />;
  }
  return (
    <MetricCard label={label} note={note}>
      {children(behavior)}
    </MetricCard>
  );
}

function Percent({ value }: { value: number | null }) {
  return (
    <strong className="metric-value">
      {value ?? '-'}
      {value !== null && <small>%</small>}
    </strong>
  );
}

function RetentionValue({ value }: { value: { eligible: number; returned: number; rate: number | null; changePp: number | null } }) {
  return (
    <>
      <Percent value={value.rate} />
      {value.changePp !== null && <DeltaValue change={value.changePp} unit="%p" label="직전 코호트 대비" />}
      <span className="metric-delta is-flat">
        {value.eligible > 0 ? `대상 ${formatNumber(value.eligible)}명 중 ${formatNumber(value.returned)}명` : '아직 판정할 가입자가 없습니다'}
      </span>
    </>
  );
}

function Ga4Status({ analytics }: { analytics: DashboardAnalytics }) {
  if (analytics.status !== 'ok') {
    return analytics.status === 'error' ? <span className="dashboard-warning"> · GA4: {analytics.message}</span> : null;
  }

  return (
    <>
      {' '}
      · GA4 조회 {formatDateTime(analytics.fetchedAt)} (최근 1~2일은 GA4 처리 지연으로 덜 잡힐 수 있음)
      {analytics.timeZone && analytics.timeZone !== 'Asia/Seoul' && (
        <span className="dashboard-warning"> · GA4 속성 시간대가 {analytics.timeZone} 입니다. Asia/Seoul 로 바꿔야 날짜·시간대가 맞습니다.</span>
      )}
      {analytics.thresholded && <span className="dashboard-warning"> · 사용자 수가 적어 GA4 가 일부 값을 가렸습니다.</span>}
    </>
  );
}

function formatDuration(seconds: number | null): string {
  if (seconds === null) return '-';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}일 ${hours}시간`;
  if (hours > 0) return `${hours}시간 ${minutes}분`;
  return minutes > 0 ? `${minutes}분 ${seconds % 60}초` : `${seconds}초`;
}

function Delta({ change, rate, unit }: { change: number; rate: number | null; unit: string }) {
  const tone = change > 0 ? 'up' : change < 0 ? 'down' : 'flat';
  const arrow = change > 0 ? '▲' : change < 0 ? '▼' : '';
  return (
    <span className={`metric-delta is-${tone}`}>
      직전 기간 대비 {arrow} {formatNumber(Math.abs(change))}
      {unit}
      {rate !== null && ` (${rate > 0 ? '+' : ''}${rate}%)`}
    </span>
  );
}

function DeltaValue({ change, unit, label = '직전 기간 대비' }: { change: number; unit: string; label?: string }) {
  const tone = change > 0 ? 'up' : change < 0 ? 'down' : 'flat';
  const arrow = change > 0 ? '▲' : change < 0 ? '▼' : '';
  return (
    <span className={`metric-delta is-${tone}`}>
      {label} {arrow} {formatNumber(Math.abs(change))}
      {unit}
    </span>
  );
}

function ShareBars({
  items,
  labelOf,
  unit,
  alwaysShow = false,
}: {
  items: Share[];
  labelOf: (key: string) => string;
  unit: string;
  /** 비율의 분모가 항목 합이 아닐 때(기능별 사용률) 0건이어도 막대를 그린다. */
  alwaysShow?: boolean;
}) {
  const total = items.reduce((sum, item) => sum + item.count, 0);
  if (total === 0 && !alwaysShow) return <span className="metric-empty">기간 내 데이터가 없습니다.</span>;

  return (
    <ul className="share-bars">
      {items.map((item) => (
        <li key={item.key} title={`${formatNumber(item.count)}${unit}`}>
          <span className="share-label">{labelOf(item.key)}</span>
          <span className="share-track" aria-hidden="true">
            <span className="share-fill" style={{ width: `${item.share}%` }} />
          </span>
          <span className="share-value">{item.share}%</span>
        </li>
      ))}
    </ul>
  );
}
