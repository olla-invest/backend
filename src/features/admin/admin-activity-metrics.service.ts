import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { addDays, kstDayEnd, kstDayStart, KstPeriod, todayKst } from './utils/kst-date.util';

/** 핵심 기능 = 필터 적용 또는 마켓뷰 진입 (기획서 6.4 정의 초안) */
const CORE_FEATURE_SQL = '( a.event_name = \'filter_apply\' OR ( a.event_name = \'screen_view\' AND a.screen = \'market_view\' ) )';
const FREQUENCY_DAYS = 28;

/** 기획서 6.4 기능별 사용률의 기능과 해당 이벤트 */
export const FEATURES = [ 'market_view', 'filter', 'issue_theme', 'search' ] as const;
/** 기획서 6.4 첫 사용까지 소요시간 분포 구간 */
export const FIRST_FILTER_BUCKETS = [ 'within10m', 'within1h', 'within1d', 'after1d', 'never' ] as const;
/** 기획서 6.6 접속 빈도: 최근 4주 활동일 ÷ 4 = 주당 평균 (1~11일, 12~19일, 20일 이상) */
export const FREQUENCY_BUCKETS = [ 'weekly1to2', 'weekly3to4', 'almostDaily' ] as const;

export interface ActivationRow {
    cohort: number;
    window_open: number;
    reached: number;
    median_seconds: number | null;
    within_10m: number;
    within_1h: number;
    within_1d: number;
    after_1d: number;
}

export interface UsageRow {
    sessions: number;
    users: number;
    filter_applies: number;
    filter_sessions: number;
    market_view_users: number;
    filter_users: number;
    issue_theme_users: number;
    search_users: number;
    detail_sessions: number;
    searches: number;
    empty_searches: number;
}

export interface RetentionRow {
    d7_eligible: number;
    d7_returned: number;
    d30_eligible: number;
    d30_returned: number;
}

export interface FrequencyRow {
    weekly1to2: number;
    weekly3to4: number;
    almost_daily: number;
}

export interface ActivityRows {
    since: Date;
    activation: ActivationRow;
    usage: UsageRow;
    viewSwitches: Array<{ key: string; count: number }>;
    emptyQueries: Array<{ query: string; count: number }>;
    retention: RetentionRow;
    previousRetention: RetentionRow;
    frequency: FrequencyRow;
    frequencyPeriod: { from: string; to: string };
}

/**
 * 프론트가 POST /activities 로 보낸 회원 행동 이벤트(user_activities)로 서비스 현황의
 * 핵심 기능 도달(6.4)·탐색 깊이(6.5)·재방문(6.6) 지표를 계산한다.
 *
 * - 가입 코호트 지표는 이벤트 수집을 시작한 뒤 가입한 회원만 센다. 그 전 가입자는 기록이 없어 미도달로 잘못 잡히기 때문이다.
 * - 시각은 UTC 로 저장돼 있으므로(timestamp) KST 날짜는 +9시간으로 계산한다.
 */
@Injectable()
export class AdminActivityMetricsService {
    constructor( private readonly prisma: PrismaService ) {}

    async load( current: KstPeriod, previous: KstPeriod, now = new Date() ): Promise<ActivityRows | null> {
        const [ first ] = await this.prisma.$queryRawUnsafe<Array<{ since: Date | null }>>(
            'SELECT MIN( occurred_at ) AS since FROM user_activities',
        );
        const since = first?.since ?? null;
        if ( !since ) return null;

        const start = kstDayStart( current.from );
        const end = kstDayEnd( current.to );
        const today = todayKst( now );
        const frequencyPeriod = { from: addDays( current.to, -( FREQUENCY_DAYS - 1 ) ), to: current.to };

        const cohortStart = ( from: string ) => sqlTimestamp( maxDate( kstDayStart( from ), since ) );

        const [ activation, usage, viewSwitches, emptyQueries, retention, previousRetention, frequency ] = await Promise.all( [
            this.queryOne<ActivationRow>( ACTIVATION_SQL, cohortStart( current.from ), sqlTimestamp( end ), sqlTimestamp( now ) ),
            this.queryOne<UsageRow>( USAGE_SQL, sqlTimestamp( start ), sqlTimestamp( end ) ),
            this.prisma.$queryRawUnsafe<Array<{ key: string; count: number }>>( VIEW_SWITCH_SQL, sqlTimestamp( start ), sqlTimestamp( end ) ),
            this.prisma.$queryRawUnsafe<Array<{ query: string; count: number }>>( EMPTY_QUERY_SQL, sqlTimestamp( start ), sqlTimestamp( end ) ),
            this.queryOne<RetentionRow>( RETENTION_SQL, cohortStart( current.from ), sqlTimestamp( end ), today ),
            this.queryOne<RetentionRow>( RETENTION_SQL, cohortStart( previous.from ), sqlTimestamp( kstDayEnd( previous.to ) ), today ),
            this.queryOne<FrequencyRow>(
                FREQUENCY_SQL,
                sqlTimestamp( kstDayStart( frequencyPeriod.from ) ),
                sqlTimestamp( kstDayEnd( frequencyPeriod.to ) ),
            ),
        ] );

        return { since, activation, usage, viewSwitches, emptyQueries, retention, previousRetention, frequency, frequencyPeriod };
    }

    private async queryOne<T>( sql: string, ...params: unknown[] ): Promise<T> {
        const rows = await this.prisma.$queryRawUnsafe<T[]>( sql, ...params );
        return rows[ 0 ];
    }
}

/** UTC 로 저장된 timestamp 컬럼과 비교할 값. 세션 시간대 설정에 영향받지 않도록 시간대 없는 문자열로 넘긴다. */
function sqlTimestamp( date: Date ): string {
    return date.toISOString().slice( 0, 23 );
}

function maxDate( a: Date, b: Date ): Date {
    return a.getTime() >= b.getTime() ? a : b;
}

/**
 * $1~$2 에 가입한 회원 중
 * - reached: 가입 후 7일 안에 핵심 기능을 쓴 회원
 * - window_open: 가입 7일이 아직 안 지나 판정 중인 회원 ($3 = 지금)
 * - 첫 필터 적용까지 걸린 시간의 중앙값과 구간별 인원
 */
const ACTIVATION_SQL = `
    WITH cohort AS (
        SELECT u.user_id, u.created_at
        FROM users u
        WHERE u.created_at BETWEEN $1::timestamp AND $2::timestamp
    ),
    reached AS (
        SELECT DISTINCT c.user_id
        FROM cohort c
        JOIN user_activities a
          ON a.user_id = c.user_id
         AND a.occurred_at >= c.created_at
         AND a.occurred_at < c.created_at + INTERVAL '7 days'
         AND ${ CORE_FEATURE_SQL }
    ),
    first_filter AS (
        SELECT c.user_id, EXTRACT( EPOCH FROM MIN( a.occurred_at ) - c.created_at ) AS seconds
        FROM cohort c
        JOIN user_activities a
          ON a.user_id = c.user_id
         AND a.event_name = 'filter_apply'
         AND a.occurred_at >= c.created_at
        GROUP BY c.user_id, c.created_at
    )
    SELECT
        ( SELECT COUNT(*) FROM cohort )::int AS cohort,
        ( SELECT COUNT(*) FROM cohort WHERE created_at > $3::timestamp - INTERVAL '7 days' )::int AS window_open,
        ( SELECT COUNT(*) FROM reached )::int AS reached,
        ( SELECT percentile_cont( 0.5 ) WITHIN GROUP ( ORDER BY seconds ) FROM first_filter )::float AS median_seconds,
        ( SELECT COUNT(*) FROM first_filter WHERE seconds <= 600 )::int AS within_10m,
        ( SELECT COUNT(*) FROM first_filter WHERE seconds > 600 AND seconds <= 3600 )::int AS within_1h,
        ( SELECT COUNT(*) FROM first_filter WHERE seconds > 3600 AND seconds <= 86400 )::int AS within_1d,
        ( SELECT COUNT(*) FROM first_filter WHERE seconds > 86400 )::int AS after_1d
`;

/** 기간 내 세션·사용자 단위 사용량. 세션은 회원별로 구분한다. */
const USAGE_SQL = `
    SELECT
        COUNT( DISTINCT ( user_id, session_id ) )::int AS sessions,
        COUNT( DISTINCT user_id )::int AS users,
        COUNT(*) FILTER ( WHERE event_name = 'filter_apply' )::int AS filter_applies,
        COUNT( DISTINCT ( user_id, session_id ) ) FILTER ( WHERE event_name = 'filter_apply' )::int AS filter_sessions,
        COUNT( DISTINCT user_id ) FILTER ( WHERE event_name = 'screen_view' AND screen = 'market_view' )::int AS market_view_users,
        COUNT( DISTINCT user_id ) FILTER ( WHERE event_name = 'filter_apply' )::int AS filter_users,
        COUNT( DISTINCT user_id ) FILTER ( WHERE event_name = 'screen_view' AND screen = 'issue_theme' )::int AS issue_theme_users,
        COUNT( DISTINCT user_id ) FILTER ( WHERE event_name = 'search' )::int AS search_users,
        COUNT( DISTINCT ( user_id, session_id ) ) FILTER ( WHERE event_name = 'screen_view' AND screen = 'stock_detail' )::int AS detail_sessions,
        COUNT(*) FILTER ( WHERE event_name = 'search' )::int AS searches,
        COUNT(*) FILTER ( WHERE event_name = 'search' AND result_count = 0 )::int AS empty_searches
    FROM user_activities
    WHERE occurred_at BETWEEN $1::timestamp AND $2::timestamp
`;

const VIEW_SWITCH_SQL = `
    SELECT view_type AS key, COUNT(*)::int AS count
    FROM user_activities
    WHERE event_name = 'view_switch'
      AND view_type IS NOT NULL
      AND occurred_at BETWEEN $1::timestamp AND $2::timestamp
    GROUP BY view_type
    ORDER BY count DESC, key
`;

/** 결과 0건 검색어 상위 5개. 대소문자·앞뒤 공백만 다른 검색어는 하나로 센다. */
const EMPTY_QUERY_SQL = `
    SELECT LOWER( BTRIM( search_query ) ) AS query, COUNT(*)::int AS count
    FROM user_activities
    WHERE event_name = 'search'
      AND result_count = 0
      AND search_query IS NOT NULL
      AND occurred_at BETWEEN $1::timestamp AND $2::timestamp
    GROUP BY 1
    ORDER BY count DESC, query
    LIMIT 5
`;

/**
 * $1~$2 에 가입한 회원 코호트의 D7·D30 재방문.
 * - 재방문: 가입 다음 날부터 N일째(KST 날짜)까지 이벤트가 하나라도 있으면
 * - 대상(eligible): N일째가 다 지난 회원만 ($3 = 오늘 KST)
 */
const RETENTION_SQL = `
    WITH cohort AS (
        SELECT u.user_id, ( u.created_at + INTERVAL '9 hours' )::date AS signup_day
        FROM users u
        WHERE u.created_at BETWEEN $1::timestamp AND $2::timestamp
    ),
    judged AS (
        SELECT
            c.signup_day + 7 < $3::date AS d7_eligible,
            c.signup_day + 30 < $3::date AS d30_eligible,
            EXISTS (
                SELECT 1 FROM user_activities a
                WHERE a.user_id = c.user_id
                  AND a.occurred_at >= ( c.signup_day + 1 )::timestamp - INTERVAL '9 hours'
                  AND a.occurred_at < ( c.signup_day + 8 )::timestamp - INTERVAL '9 hours'
            ) AS d7_returned,
            EXISTS (
                SELECT 1 FROM user_activities a
                WHERE a.user_id = c.user_id
                  AND a.occurred_at >= ( c.signup_day + 1 )::timestamp - INTERVAL '9 hours'
                  AND a.occurred_at < ( c.signup_day + 31 )::timestamp - INTERVAL '9 hours'
            ) AS d30_returned
        FROM cohort c
    )
    SELECT
        COUNT(*) FILTER ( WHERE d7_eligible )::int AS d7_eligible,
        COUNT(*) FILTER ( WHERE d7_eligible AND d7_returned )::int AS d7_returned,
        COUNT(*) FILTER ( WHERE d30_eligible )::int AS d30_eligible,
        COUNT(*) FILTER ( WHERE d30_eligible AND d30_returned )::int AS d30_returned
    FROM judged
`;

/** 최근 4주 활동 회원을 활동일 수(KST 날짜)로 나눈다. */
const FREQUENCY_SQL = `
    WITH days AS (
        SELECT user_id, COUNT( DISTINCT ( occurred_at + INTERVAL '9 hours' )::date )::int AS active_days
        FROM user_activities
        WHERE occurred_at BETWEEN $1::timestamp AND $2::timestamp
        GROUP BY user_id
    )
    SELECT
        COUNT(*) FILTER ( WHERE active_days <= 11 )::int AS weekly1to2,
        COUNT(*) FILTER ( WHERE active_days BETWEEN 12 AND 19 )::int AS weekly3to4,
        COUNT(*) FILTER ( WHERE active_days >= 20 )::int AS almost_daily
    FROM days
`;
