import { Injectable } from '@nestjs/common';
import { Request } from 'express';
import { AdminAuditAction, AuthProvider } from '../../../generated/prisma';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ActivityRows, AdminActivityMetricsService, FEATURES } from './admin-activity-metrics.service';
import { AdminAnalyticsService, Ga4Result, TIME_BANDS } from './admin-analytics.service';
import { AdminAuditService } from './admin-audit.service';
import { AuthenticatedAdmin } from './decorators/current-admin.decorator';
import { AdminDashboardQuery } from './dto/admin-dashboard.query';
import { toCsv } from './utils/csv.util';
import { buildKstDateRange, KstPeriod, resolvePeriodWithPrevious } from './utils/kst-date.util';

const DEFAULT_PERIOD_DAYS = 30;
const MAX_PERIOD_DAYS = 366;

const PROVIDERS: AuthProvider[] = [ AuthProvider.LOCAL, AuthProvider.KAKAO, AuthProvider.NAVER ];
const DEVICE_KEYS = [ 'mobile', 'desktop', 'tablet' ] as const;
const OS_KEYS = [ 'iOS', 'Android', 'Windows', 'macOS' ] as const;
const UNKNOWN = 'unknown';
const OTHER = 'other';
const TOP_RESOLUTIONS = 4;

export interface Share {
    key: string;
    count: number;
    /** 비중 (%), 소수 첫째 자리. 전체가 0 이면 0 */
    share: number;
}

export interface Comparison {
    current: number;
    previous: number;
    change: number;
    /** 직전 기간 대비 증감률 (%). 직전 값이 0 이면 null */
    changeRate: number | null;
}

/**
 * 서비스 현황 (기획서 6장).
 *
 * 서비스 DB
 * - 유입·가입: 가입 완료 수와 직전 동일 길이 기간 대비 증감, 가입경로별 비중
 * - 이용 환경: 회원 로그인 기록(user_login_histories) 기준 기기·OS 비중.
 *   GA4 의 방문 기준 값과 다르며, 로그인 기록이 쌓이기 시작한 날 이전은 비어 있다.
 *
 * GA4 (설정돼 있을 때만, AdminAnalyticsService)
 * - 신규 사용자, 랜딩 → 가입 전환율(DB 가입 ÷ GA4 신규 사용자), 평균 참여 시간,
 *   DAU·WAU·MAU, 고착도, 시간대별 세션 분포, 해상도
 *
 * 회원 행동 이벤트 (프론트 → POST /activities, AdminActivityMetricsService)
 * - 핵심 기능 도달(도달률·첫 필터까지·세션당 필터·기능별 사용률·소요시간 분포)
 * - 탐색 깊이(종목 상세 진입률·검색 무매칭률·뷰 전환 비중·결과 0건 검색어)
 * - 재방문(D7·D30·접속 빈도). 이벤트가 하나도 없으면 behavior.since 가 null 이다.
 */
@Injectable()
export class AdminDashboardService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly auditService: AdminAuditService,
        private readonly analyticsService: AdminAnalyticsService,
        private readonly activityMetrics: AdminActivityMetricsService,
    ) {}

    async summary( query: AdminDashboardQuery, now = new Date() ) {
        const { current, previous } = resolvePeriodWithPrevious( query.from, query.to, {
            defaultDays: DEFAULT_PERIOD_DAYS,
            maxDays: MAX_PERIOD_DAYS,
            now,
        } );

        const [ currentByProvider, previousSignups, devices, osNames, firstLogin, ga4, activity ] = await Promise.all( [
            this.prisma.user.groupBy( {
                by: [ 'provider' ],
                where: { createdAt: rangeOf( current ) },
                _count: { _all: true },
            } ),
            this.prisma.user.count( { where: { createdAt: rangeOf( previous ) } } ),
            this.prisma.userLoginHistory.groupBy( {
                by: [ 'deviceType' ],
                where: { loggedInAt: rangeOf( current ) },
                _count: { _all: true },
            } ),
            this.prisma.userLoginHistory.groupBy( {
                by: [ 'osName' ],
                where: { loggedInAt: rangeOf( current ) },
                _count: { _all: true },
            } ),
            this.prisma.userLoginHistory.findFirst( {
                orderBy: { loggedInAt: 'asc' },
                select: { loggedInAt: true },
            } ),
            this.analyticsService.fetch( current, previous, now ),
            this.activityMetrics.load( current, previous, now ),
        ] );

        const providerCounts = new Map( currentByProvider.map( ( row ) => [ row.provider as string, row._count._all ] ) );
        const byProvider = toShares( PROVIDERS.map( ( provider ) => ( { key: provider, count: providerCounts.get( provider ) ?? 0 } ) ) );
        const signups = byProvider.reduce( ( sum, item ) => sum + item.count, 0 );
        const topProvider = [ ...byProvider ].sort( ( a, b ) => b.count - a.count )[ 0 ];

        const deviceShares = toShares(
            groupInto( devices.map( ( row ) => ( { key: row.deviceType, count: row._count._all } ) ), DEVICE_KEYS, ( key ) => key ),
        );
        const osShares = toShares(
            groupInto( osNames.map( ( row ) => ( { key: row.osName, count: row._count._all } ) ), OS_KEYS, normalizeOsName ),
        );

        return {
            period: current,
            previousPeriod: previous,
            generatedAt: now,
            signups: {
                ...compare( signups, previousSignups ),
                byProvider,
                topProvider: topProvider && topProvider.count > 0 ? topProvider : null,
            },
            environment: {
                basis: 'login' as const,
                loginHistorySince: firstLogin?.loggedInAt ?? null,
                totalLogins: deviceShares.reduce( ( sum, item ) => sum + item.count, 0 ),
                devices: deviceShares,
                os: osShares,
            },
            analytics: buildAnalytics( ga4, compare( signups, previousSignups ), current ),
            behavior: buildBehavior( activity ),
        };
    }

    /** 화면과 같은 집계를 long format CSV 로 내려준다 (기획서 6.9). */
    async exportCsv( admin: AuthenticatedAdmin, query: AdminDashboardQuery, request: Request ) {
        const summary = await this.summary( query );
        const { period, previousPeriod } = summary;

        const header = [ 'section', 'metric', 'dimension', 'value', 'unit', 'periodStart', 'periodEnd' ];
        const row = ( section: string, metric: string, dimension: string, value: number, unit: string, target: KstPeriod = period ) =>
            [ section, metric, dimension, value, unit, target.from, target.to ];

        const rows = [
            row( '유입·가입', '가입 완료', '', summary.signups.current, '명' ),
            row( '유입·가입', '가입 완료', '', summary.signups.previous, '명', previousPeriod ),
            ...summary.signups.byProvider.flatMap( ( item ) => [
                row( '유입·가입', '가입경로별 가입', item.key, item.count, '명' ),
                row( '유입·가입', '가입경로별 비중', item.key, item.share, '%' ),
            ] ),
            ...summary.environment.devices.flatMap( ( item ) => [
                row( '이용 환경(로그인 기준)', '기기별 로그인', item.key, item.count, '회' ),
                row( '이용 환경(로그인 기준)', '기기별 비중', item.key, item.share, '%' ),
            ] ),
            ...summary.environment.os.flatMap( ( item ) => [
                row( '이용 환경(로그인 기준)', 'OS별 로그인', item.key, item.count, '회' ),
                row( '이용 환경(로그인 기준)', 'OS별 비중', item.key, item.share, '%' ),
            ] ),
            ...analyticsCsvRows( summary.analytics, row, previousPeriod ),
            ...behaviorCsvRows( summary.behavior, row, previousPeriod ),
        ];

        await this.auditService.record( {
            adminId: admin.adminId,
            action: AdminAuditAction.DASHBOARD_EXPORT,
            targetScope: `서비스 현황 ${ period.from } ~ ${ period.to }`,
            request,
        } );

        return {
            filename: `olla-dashboard-${ period.from }_${ period.to }.csv`,
            content: toCsv( [ header, ...rows ] ),
            rowCount: rows.length,
        };
    }
}

type CsvCell = string | number;
type CsvRow = ( section: string, metric: string, dimension: string, value: number, unit: string, target?: KstPeriod ) => CsvCell[];

/** GA4 값은 연동돼 있을 때만 CSV 에 넣는다. 값이 없는 지표(null)는 행을 만들지 않는다. */
function analyticsCsvRows( analytics: ReturnType<typeof buildAnalytics>, row: CsvRow, previousPeriod: KstPeriod ): CsvCell[][] {
    if ( analytics.status !== 'ok' ) return [];

    const optional = ( section: string, metric: string, value: number | null, unit: string, target?: KstPeriod ) =>
        value === null ? [] : [ row( section, metric, '', value, unit, target ) ];
    const bandLabel = new Map<string, string>( TIME_BANDS.map( ( band ) => [ band.key, band.label ] ) );

    return [
        row( '유입·가입(GA4)', '신규 사용자', '', analytics.newUsers.current, '명' ),
        row( '유입·가입(GA4)', '신규 사용자', '', analytics.newUsers.previous, '명', previousPeriod ),
        ...optional( '유입·가입(GA4)', '랜딩 → 가입 전환율', analytics.signupConversion.current, '%' ),
        ...optional( '유입·가입(GA4)', '랜딩 → 가입 전환율', analytics.signupConversion.previous, '%', previousPeriod ),
        ...optional( '탐색 깊이(GA4)', '평균 참여 시간', analytics.avgEngagementSeconds.current, '초' ),
        ...optional( '탐색 깊이(GA4)', '평균 참여 시간', analytics.avgEngagementSeconds.previous, '초', previousPeriod ),
        row( '재방문(GA4)', 'DAU(종료일 기준)', '', analytics.activeUsers.dau, '명' ),
        row( '재방문(GA4)', 'WAU(종료일 기준 7일)', '', analytics.activeUsers.wau, '명' ),
        row( '재방문(GA4)', 'MAU(종료일 기준 28일)', '', analytics.activeUsers.mau, '명' ),
        row( '재방문(GA4)', '일평균 활성 사용자', '', analytics.activeUsers.avgDau, '명' ),
        ...optional( '재방문(GA4)', '고착도 DAU/MAU', analytics.stickiness, '%' ),
        ...analytics.timeBands.flatMap( ( item ) => [
            row( '재방문(GA4)', '시간대별 세션', bandLabel.get( item.key ) ?? item.key, item.count, '회' ),
            row( '재방문(GA4)', '시간대별 비중', bandLabel.get( item.key ) ?? item.key, item.share, '%' ),
        ] ),
        ...analytics.resolutions.flatMap( ( item ) => [
            row( '이용 환경(GA4)', '해상도별 사용자', item.key, item.count, '명' ),
            row( '이용 환경(GA4)', '해상도별 비중', item.key, item.share, '%' ),
        ] ),
    ];
}

/** GA4 조회 결과를 화면 단위로 바꾼다. 연동 전·실패 시에는 상태와 사유만 내려 카드가 대기 표시를 하게 한다. */
export function buildAnalytics( result: Ga4Result, signups: Comparison, current: KstPeriod ) {
    if ( result.status !== 'ok' ) {
        return { status: result.status, message: result.message };
    }

    const { report } = result;
    const conversion = ( signupCount: number, newUsers: number ) => ( newUsers > 0 ? round1( ( signupCount / newUsers ) * 100 ) : null );
    const engagement = ( seconds: number, users: number ) => ( users > 0 ? Math.round( seconds / users ) : null );

    const conversionCurrent = conversion( signups.current, report.newUsers.current );
    const conversionPrevious = conversion( signups.previous, report.newUsers.previous );
    const engagementCurrent = engagement( report.engagementSeconds.current, report.activeUsers.current );
    const engagementPrevious = engagement( report.engagementSeconds.previous, report.activeUsers.previous );

    const topResolutions = report.resolutions.slice( 0, TOP_RESOLUTIONS );
    const otherResolutions = report.resolutions.slice( TOP_RESOLUTIONS ).reduce( ( sum, item ) => sum + item.count, 0 );

    return {
        status: 'ok' as const,
        fetchedAt: result.fetchedAt,
        timeZone: report.timeZone,
        thresholded: report.thresholded,
        newUsers: compare( report.newUsers.current, report.newUsers.previous ),
        /** 가입 완료(서비스 DB) ÷ 신규 사용자(GA4) × 100 */
        signupConversion: {
            current: conversionCurrent,
            previous: conversionPrevious,
            changePp: conversionCurrent !== null && conversionPrevious !== null ? round1( conversionCurrent - conversionPrevious ) : null,
        },
        /** 활성 사용자 1명당 참여 시간 (초) */
        avgEngagementSeconds: {
            current: engagementCurrent,
            previous: engagementPrevious,
            change: engagementCurrent !== null && engagementPrevious !== null ? engagementCurrent - engagementPrevious : null,
        },
        activeUsers: { asOf: current.to, ...report.rolling, avgDau: report.daily.avgDau },
        /** 기간 내 일별 DAU/MAU 평균 (%) */
        stickiness: report.daily.stickiness,
        timeBands: toShares(
            TIME_BANDS.map( ( band ) => ( {
                key: band.key,
                count: band.hours.reduce( ( sum: number, hour ) => sum + report.hourlySessions[ hour ], 0 ),
            } ) ),
        ),
        hourlySessions: report.hourlySessions,
        resolutions: toShares( otherResolutions > 0 ? [ ...topResolutions, { key: OTHER, count: otherResolutions } ] : topResolutions ),
    };
}

const FEATURE_LABELS: Record<( typeof FEATURES )[ number ], string> = {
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
const FREQUENCY_LABELS: Record<string, string> = {
    weekly1to2: '주 1~2회',
    weekly3to4: '주 3~4회',
    almostDaily: '거의 매일',
};

/** 회원 행동 이벤트 집계를 화면 단위로 바꾼다. 이벤트가 아직 없으면 since: null 만 내린다. */
export function buildBehavior( rows: ActivityRows | null ) {
    if ( !rows ) {
        return { since: null };
    }

    const { activation, usage, retention, previousRetention, frequency } = rows;
    const usedFilter = activation.within_10m + activation.within_1h + activation.within_1d + activation.after_1d;
    const featureUsers: Record<( typeof FEATURES )[ number ], number> = {
        market_view: usage.market_view_users,
        filter: usage.filter_users,
        issue_theme: usage.issue_theme_users,
        search: usage.search_users,
    };

    return {
        since: rows.since,
        activation: {
            /** 이벤트 수집 시작 이후 기간 내 가입자 */
            cohort: activation.cohort,
            /** 가입 7일이 아직 안 지나 도달 여부가 바뀔 수 있는 가입자 */
            windowOpen: activation.window_open,
            reached: activation.reached,
            reachRate: percent( activation.reached, activation.cohort ),
            medianSecondsToFirstFilter: activation.median_seconds === null ? null : Math.round( activation.median_seconds ),
            firstFilterBuckets: toShares( [
                { key: 'within10m', count: activation.within_10m },
                { key: 'within1h', count: activation.within_1h },
                { key: 'within1d', count: activation.within_1d },
                { key: 'after1d', count: activation.after_1d },
                { key: 'never', count: Math.max( 0, activation.cohort - usedFilter ) },
            ] ),
            filtersPerSession: usage.filter_sessions > 0 ? round1( usage.filter_applies / usage.filter_sessions ) : null,
            /** 기간 내 이벤트를 남긴 회원 (기능별 사용률의 분모) */
            activeUsers: usage.users,
            featureUsage: FEATURES.map( ( key ) => ( {
                key,
                count: featureUsers[ key ],
                share: percent( featureUsers[ key ], usage.users ) ?? 0,
            } ) ),
        },
        depth: {
            sessions: usage.sessions,
            detailSessions: usage.detail_sessions,
            detailRate: percent( usage.detail_sessions, usage.sessions ),
            searches: usage.searches,
            emptySearches: usage.empty_searches,
            emptySearchRate: percent( usage.empty_searches, usage.searches ),
            viewSwitches: toShares( rows.viewSwitches ),
            topEmptyQueries: rows.emptyQueries,
        },
        retention: {
            d7: retentionOf( retention.d7_returned, retention.d7_eligible, previousRetention.d7_returned, previousRetention.d7_eligible ),
            d30: retentionOf( retention.d30_returned, retention.d30_eligible, previousRetention.d30_returned, previousRetention.d30_eligible ),
            frequency: {
                ...rows.frequencyPeriod,
                activeUsers: frequency.weekly1to2 + frequency.weekly3to4 + frequency.almost_daily,
                buckets: toShares( [
                    { key: 'weekly1to2', count: frequency.weekly1to2 },
                    { key: 'weekly3to4', count: frequency.weekly3to4 },
                    { key: 'almostDaily', count: frequency.almost_daily },
                ] ),
            },
        },
    };
}

function retentionOf( returned: number, eligible: number, previousReturned: number, previousEligible: number ) {
    const rate = percent( returned, eligible );
    const previousRate = percent( previousReturned, previousEligible );
    return {
        eligible,
        returned,
        rate,
        previousRate,
        changePp: rate !== null && previousRate !== null ? round1( rate - previousRate ) : null,
    };
}

function percent( part: number, whole: number ): number | null {
    return whole > 0 ? round1( ( part / whole ) * 100 ) : null;
}

/** 행동 이벤트 지표 CSV 행. 이벤트가 없으면 행을 만들지 않는다. */
function behaviorCsvRows( behavior: ReturnType<typeof buildBehavior>, row: CsvRow, previousPeriod: KstPeriod ): CsvCell[][] {
    if ( !( 'activation' in behavior ) || !behavior.activation ) return [];

    const { activation, depth, retention } = behavior;
    const optional = ( section: string, metric: string, value: number | null, unit: string, target?: KstPeriod ) =>
        value === null ? [] : [ row( section, metric, '', value, unit, target ) ];
    const frequencyPeriod = { ...retention.frequency, days: 28 };

    return [
        ...optional( '핵심 기능 도달', '핵심 기능 도달률', activation.reachRate, '%' ),
        row( '핵심 기능 도달', '도달률 대상 가입자', '', activation.cohort, '명' ),
        ...optional( '핵심 기능 도달', '첫 필터 적용까지 (중앙값)', activation.medianSecondsToFirstFilter, '초' ),
        ...optional( '핵심 기능 도달', '세션당 필터 적용', activation.filtersPerSession, '회' ),
        ...activation.featureUsage.map( ( item ) => row( '핵심 기능 도달', '기능별 사용률', FEATURE_LABELS[ item.key ], item.share, '%' ) ),
        ...activation.firstFilterBuckets.map( ( item ) =>
            row( '핵심 기능 도달', '첫 필터 적용까지 분포', FIRST_FILTER_LABELS[ item.key ] ?? item.key, item.share, '%' ),
        ),
        ...optional( '탐색 깊이', '종목 상세 진입률', depth.detailRate, '%' ),
        ...optional( '탐색 깊이', '검색 무매칭률', depth.emptySearchRate, '%' ),
        ...depth.viewSwitches.map( ( item ) => row( '탐색 깊이', '뷰 전환 비중', item.key, item.share, '%' ) ),
        ...depth.topEmptyQueries.map( ( item ) => row( '탐색 깊이', '결과 0건 검색어', item.query, item.count, '회' ) ),
        ...optional( '재방문', 'D7 재방문율', retention.d7.rate, '%' ),
        ...optional( '재방문', 'D7 재방문율', retention.d7.previousRate, '%', previousPeriod ),
        ...optional( '재방문', 'D30 재방문율', retention.d30.rate, '%' ),
        ...optional( '재방문', 'D30 재방문율', retention.d30.previousRate, '%', previousPeriod ),
        ...retention.frequency.buckets.map( ( item ) =>
            row( '재방문', '접속 빈도 분포(최근 4주)', FREQUENCY_LABELS[ item.key ] ?? item.key, item.share, '%', frequencyPeriod ),
        ),
    ];
}

export function compare( current: number, previous: number ): Comparison {
    return {
        current,
        previous,
        change: current - previous,
        changeRate: previous > 0 ? round1( ( ( current - previous ) / previous ) * 100 ) : null,
    };
}

function rangeOf( period: KstPeriod ) {
    return buildKstDateRange( period.from, period.to );
}

function round1( value: number ): number {
    return Math.round( value * 10 ) / 10;
}

export function toShares( items: Array<{ key: string; count: number }> ): Share[] {
    const total = items.reduce( ( sum, item ) => sum + item.count, 0 );
    return items.map( ( item ) => ( {
        key: item.key,
        count: item.count,
        share: total > 0 ? round1( ( item.count / total ) * 100 ) : 0,
    } ) );
}

/** 정해진 항목 순서로 묶고, 나머지는 기타, 값이 없으면 알 수 없음으로 모은다. 0건인 기타·알 수 없음은 뺀다. */
export function groupInto(
    rows: Array<{ key: string | null; count: number }>,
    keys: readonly string[],
    normalize: ( key: string ) => string,
): Array<{ key: string; count: number }> {
    const counts = new Map<string, number>( [ ...keys, OTHER, UNKNOWN ].map( ( key ) => [ key, 0 ] ) );

    for ( const row of rows ) {
        const normalized = row.key ? normalize( row.key ) : UNKNOWN;
        const bucket = keys.includes( normalized ) ? normalized : row.key ? OTHER : UNKNOWN;
        counts.set( bucket, ( counts.get( bucket ) ?? 0 ) + row.count );
    }

    return [ ...counts.entries() ]
        .filter( ( [ key, count ] ) => keys.includes( key ) || count > 0 )
        .map( ( [ key, count ] ) => ( { key, count } ) );
}

/** 로그인 기록의 OS 값(ios18, Android 14 등)을 기획서 분류(iOS, Android, Windows, macOS)로 맞춘다. */
export function normalizeOsName( osName: string ): string {
    if ( /^ios/i.test( osName ) ) return 'iOS';
    if ( /^android/i.test( osName ) ) return 'Android';
    if ( /^windows/i.test( osName ) ) return 'Windows';
    if ( /^mac/i.test( osName ) ) return 'macOS';
    return osName;
}
