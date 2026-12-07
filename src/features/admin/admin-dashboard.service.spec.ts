import { BadRequestException } from '@nestjs/common';
import { ActivityRows } from './admin-activity-metrics.service';
import { Ga4Report } from './admin-analytics.service';
import { AdminDashboardService, buildAnalytics, buildBehavior, compare, groupInto, normalizeOsName, toShares } from './admin-dashboard.service';
import { toCsv } from './utils/csv.util';
import { resolvePeriodWithPrevious } from './utils/kst-date.util';

describe( 'resolvePeriodWithPrevious', () => {
    // 2026-11-19 09:30 KST
    const now = new Date( '2026-11-19T00:30:00.000Z' );

    it( 'defaults to the last 30 days including today in KST', () => {
        expect( resolvePeriodWithPrevious( undefined, undefined, { defaultDays: 30, maxDays: 366, now } ) ).toEqual( {
            current: { from: '2026-10-21', to: '2026-11-19', days: 30 },
            previous: { from: '2026-09-21', to: '2026-10-20', days: 30 },
        } );
    } );

    it( 'compares with the period of the same length right before', () => {
        expect( resolvePeriodWithPrevious( '2026-11-01', '2026-11-07', { defaultDays: 30, maxDays: 366, now } ) ).toEqual( {
            current: { from: '2026-11-01', to: '2026-11-07', days: 7 },
            previous: { from: '2026-10-25', to: '2026-10-31', days: 7 },
        } );
    } );

    it( 'rejects reversed or too long periods', () => {
        expect( () => resolvePeriodWithPrevious( '2026-11-08', '2026-11-07', { defaultDays: 30, maxDays: 366, now } ) ).toThrow(
            BadRequestException,
        );
        expect( () => resolvePeriodWithPrevious( '2025-01-01', '2026-11-07', { defaultDays: 30, maxDays: 366, now } ) ).toThrow(
            BadRequestException,
        );
    } );
} );

describe( 'dashboard grouping', () => {
    it( 'rounds shares to one decimal and returns 0 when there is no data', () => {
        expect( toShares( [ { key: 'A', count: 1 }, { key: 'B', count: 2 } ] ) ).toEqual( [
            { key: 'A', count: 1, share: 33.3 },
            { key: 'B', count: 2, share: 66.7 },
        ] );
        expect( toShares( [ { key: 'A', count: 0 } ] ) ).toEqual( [ { key: 'A', count: 0, share: 0 } ] );
    } );

    it( 'folds login OS values into the planned categories, other and unknown', () => {
        expect( normalizeOsName( 'ios18' ) ).toBe( 'iOS' );
        expect( normalizeOsName( 'Android 14' ) ).toBe( 'Android' );

        expect(
            groupInto(
                [
                    { key: 'ios18', count: 3 },
                    { key: 'ios17', count: 1 },
                    { key: 'Linux', count: 2 },
                    { key: null, count: 1 },
                ],
                [ 'iOS', 'Android', 'Windows', 'macOS' ],
                normalizeOsName,
            ),
        ).toEqual( [
            { key: 'iOS', count: 4 },
            { key: 'Android', count: 0 },
            { key: 'Windows', count: 0 },
            { key: 'macOS', count: 0 },
            { key: 'other', count: 2 },
            { key: 'unknown', count: 1 },
        ] );
    } );
} );

describe( 'AdminDashboardService', () => {
    const now = new Date( '2026-11-19T00:30:00.000Z' );

    const build = ( ga4: any = { status: 'not_configured', message: 'GA4 연동 필요' }, activity: ActivityRows | null = null ) => {
        const prisma = {
            user: {
                groupBy: jest.fn().mockResolvedValue( [
                    { provider: 'KAKAO', _count: { _all: 6 } },
                    { provider: 'LOCAL', _count: { _all: 3 } },
                    { provider: 'NAVER', _count: { _all: 1 } },
                ] ),
                count: jest.fn().mockResolvedValue( 8 ),
            },
            userLoginHistory: {
                groupBy: jest
                    .fn()
                    .mockResolvedValueOnce( [ { deviceType: 'mobile', _count: { _all: 3 } }, { deviceType: 'desktop', _count: { _all: 1 } } ] )
                    .mockResolvedValueOnce( [ { osName: 'ios18', _count: { _all: 3 } }, { osName: 'Windows', _count: { _all: 1 } } ] ),
                findFirst: jest.fn().mockResolvedValue( { loggedInAt: new Date( '2026-10-02T03:00:00.000Z' ) } ),
            },
        };
        const audit = { record: jest.fn() };
        const analytics = { fetch: jest.fn().mockResolvedValue( ga4 ) };
        const activityMetrics = { load: jest.fn().mockResolvedValue( activity ) };
        return {
            service: new AdminDashboardService( prisma as any, audit as any, analytics as any, activityMetrics as any ),
            prisma,
            audit,
            analytics,
            activityMetrics,
        };
    };

    it( 'counts sign-ups against the previous period and picks the top sign-up route', async () => {
        const { service, prisma } = build();

        const result = await service.summary( { from: '2026-11-01', to: '2026-11-07' }, now );

        expect( prisma.user.groupBy.mock.calls[ 0 ][ 0 ].where.createdAt ).toEqual( {
            gte: new Date( '2026-10-31T15:00:00.000Z' ),
            lte: new Date( '2026-11-07T14:59:59.999Z' ),
        } );
        expect( prisma.user.count.mock.calls[ 0 ][ 0 ].where.createdAt ).toEqual( {
            gte: new Date( '2026-10-24T15:00:00.000Z' ),
            lte: new Date( '2026-10-31T14:59:59.999Z' ),
        } );
        expect( result.signups ).toEqual( {
            current: 10,
            previous: 8,
            change: 2,
            changeRate: 25,
            byProvider: [
                { key: 'LOCAL', count: 3, share: 30 },
                { key: 'KAKAO', count: 6, share: 60 },
                { key: 'NAVER', count: 1, share: 10 },
            ],
            topProvider: { key: 'KAKAO', count: 6, share: 60 },
        } );
        expect( result.environment.totalLogins ).toBe( 4 );
        expect( result.environment.devices[ 0 ] ).toEqual( { key: 'mobile', count: 3, share: 75 } );
        expect( result.analytics ).toEqual( { status: 'not_configured', message: 'GA4 연동 필요' } );
        expect( result.behavior ).toEqual( { since: null } );
    } );

    it( 'asks GA4 for the same current and previous periods', async () => {
        const { service, analytics } = build();

        await service.summary( { from: '2026-11-01', to: '2026-11-07' }, now );

        expect( analytics.fetch ).toHaveBeenCalledWith(
            { from: '2026-11-01', to: '2026-11-07', days: 7 },
            { from: '2026-10-25', to: '2026-10-31', days: 7 },
            now,
        );
    } );

    it( 'writes the CSV in long format and records the download', async () => {
        const { service, audit } = build();

        const result = await service.exportCsv( { adminId: 'admin-1' } as any, { from: '2026-11-01', to: '2026-11-07' }, {} as any );
        const lines = result.content.replace( /^\uFEFF/, '' ).split( '\r\n' );

        expect( lines[ 0 ] ).toBe( '"section","metric","dimension","value","unit","periodStart","periodEnd"' );
        expect( lines[ 1 ] ).toBe( '"유입·가입","가입 완료","","10","명","2026-11-01","2026-11-07"' );
        expect( lines[ 2 ] ).toBe( '"유입·가입","가입 완료","","8","명","2026-10-25","2026-10-31"' );
        expect( audit.record ).toHaveBeenCalledWith( expect.objectContaining( { targetScope: '서비스 현황 2026-11-01 ~ 2026-11-07' } ) );
        expect( lines.some( ( line ) => line.includes( 'GA4' ) ) ).toBe( false );
    } );

    it( 'adds the GA4 rows to the CSV once GA4 is connected', async () => {
        const { service } = build( { status: 'ok', fetchedAt: now, report: sampleReport() } );

        const result = await service.exportCsv( { adminId: 'admin-1' } as any, { from: '2026-11-01', to: '2026-11-07' }, {} as any );
        const lines = result.content.replace( /^\uFEFF/, '' ).split( '\r\n' );

        expect( lines ).toContain( '"유입·가입(GA4)","신규 사용자","","40","명","2026-11-01","2026-11-07"' );
        expect( lines ).toContain( '"유입·가입(GA4)","랜딩 → 가입 전환율","","25","%","2026-11-01","2026-11-07"' );
        expect( lines ).toContain( '"재방문(GA4)","시간대별 세션","장중 (09~16시)","70","회","2026-11-01","2026-11-07"' );
        expect( lines ).toContain( '"이용 환경(GA4)","해상도별 사용자","other","3","명","2026-11-01","2026-11-07"' );
    } );
} );

function sampleReport(): Ga4Report {
    const hourlySessions = Array.from( { length: 24 }, () => 0 );
    hourlySessions[ 7 ] = 10; // 장 시작 전
    hourlySessions[ 10 ] = 50; // 장중
    hourlySessions[ 15 ] = 20; // 장중 (15시대)
    hourlySessions[ 21 ] = 15; // 장마감 후
    hourlySessions[ 2 ] = 5; // 심야

    return {
        timeZone: 'Asia/Seoul',
        thresholded: false,
        newUsers: { current: 40, previous: 0 },
        activeUsers: { current: 60, previous: 30 },
        engagementSeconds: { current: 6000, previous: 2700 },
        rolling: { dau: 12, wau: 45, mau: 90 },
        daily: { avgDau: 14, stickiness: 15.6 },
        hourlySessions,
        resolutions: [
            { key: '390x844', count: 20 },
            { key: '1920x1080', count: 15 },
            { key: '393x852', count: 10 },
            { key: '1440x900', count: 5 },
            { key: '412x915', count: 2 },
            { key: '(not set)', count: 1 },
        ],
    };
}

describe( 'buildAnalytics', () => {
    const period = { from: '2026-11-01', to: '2026-11-07', days: 7 };

    it( 'passes the GA4 status through when it is not connected or failed', () => {
        expect( buildAnalytics( { status: 'error', message: 'GA4 조회에 실패했습니다.' }, compare( 1, 1 ), period ) ).toEqual( {
            status: 'error',
            message: 'GA4 조회에 실패했습니다.',
        } );
    } );

    it( 'divides sign-ups by GA4 new users and engagement by active users', () => {
        const result = buildAnalytics(
            { status: 'ok', fetchedAt: new Date( 0 ), report: sampleReport() },
            compare( 10, 3 ),
            period,
        );
        if ( result.status !== 'ok' ) throw new Error( 'expected ok' );

        expect( result.newUsers ).toEqual( { current: 40, previous: 0, change: 40, changeRate: null } );
        // 직전 기간 신규 사용자가 0 이면 전환율을 만들 수 없다.
        expect( result.signupConversion ).toEqual( { current: 25, previous: null, changePp: null } );
        expect( result.avgEngagementSeconds ).toEqual( { current: 100, previous: 90, change: 10 } );
        expect( result.activeUsers ).toEqual( { asOf: '2026-11-07', dau: 12, wau: 45, mau: 90, avgDau: 14 } );
    } );

    it( 'folds hours into market time bands and keeps the top four resolutions', () => {
        const result = buildAnalytics( { status: 'ok', fetchedAt: new Date( 0 ), report: sampleReport() }, compare( 0, 0 ), period );
        if ( result.status !== 'ok' ) throw new Error( 'expected ok' );

        expect( result.timeBands ).toEqual( [
            { key: 'preMarket', count: 10, share: 10 },
            { key: 'market', count: 70, share: 70 },
            { key: 'afterMarket', count: 15, share: 15 },
            { key: 'night', count: 5, share: 5 },
        ] );
        expect( result.resolutions.map( ( item ) => [ item.key, item.count ] ) ).toEqual( [
            [ '390x844', 20 ],
            [ '1920x1080', 15 ],
            [ '393x852', 10 ],
            [ '1440x900', 5 ],
            [ 'other', 3 ],
        ] );
    } );
} );

function sampleActivity(): ActivityRows {
    return {
        since: new Date( '2026-12-08T00:00:00.000Z' ),
        activation: {
            cohort: 10,
            window_open: 2,
            reached: 6,
            median_seconds: 754.4,
            within_10m: 3,
            within_1h: 2,
            within_1d: 1,
            after_1d: 1,
        },
        usage: {
            sessions: 40,
            users: 20,
            filter_applies: 30,
            filter_sessions: 12,
            market_view_users: 15,
            filter_users: 10,
            issue_theme_users: 8,
            search_users: 5,
            detail_sessions: 18,
            searches: 25,
            empty_searches: 4,
        },
        viewSwitches: [ { key: 'heatmap', count: 3 }, { key: 'ranking', count: 1 } ],
        emptyQueries: [ { query: '없는종목', count: 3 } ],
        retention: { d7_eligible: 8, d7_returned: 4, d30_eligible: 0, d30_returned: 0 },
        previousRetention: { d7_eligible: 5, d7_returned: 1, d30_eligible: 4, d30_returned: 2 },
        frequency: { weekly1to2: 6, weekly3to4: 3, almost_daily: 1 },
        frequencyPeriod: { from: '2026-11-10', to: '2026-12-07' },
    };
}

describe( 'buildBehavior', () => {
    it( 'turns the event aggregates into rates, medians and distributions', () => {
        const result = buildBehavior( sampleActivity() );
        if ( !result.activation ) throw new Error( 'expected activity' );

        expect( result.activation ).toMatchObject( {
            cohort: 10,
            windowOpen: 2,
            reachRate: 60,
            medianSecondsToFirstFilter: 754,
            filtersPerSession: 2.5,
            activeUsers: 20,
        } );
        // 필터를 한 번도 안 쓴 가입자 = 10 - 7
        expect( result.activation.firstFilterBuckets.find( ( item ) => item.key === 'never' ) ).toEqual( { key: 'never', count: 3, share: 30 } );
        expect( result.activation.featureUsage ).toEqual( [
            { key: 'market_view', count: 15, share: 75 },
            { key: 'filter', count: 10, share: 50 },
            { key: 'issue_theme', count: 8, share: 40 },
            { key: 'search', count: 5, share: 25 },
        ] );
        expect( result.depth ).toMatchObject( { detailRate: 45, emptySearchRate: 16, topEmptyQueries: [ { query: '없는종목', count: 3 } ] } );
        expect( result.retention.d7 ).toEqual( { eligible: 8, returned: 4, rate: 50, previousRate: 20, changePp: 30 } );
        // 아직 30일이 지난 가입자가 없으면 비율을 만들지 않는다.
        expect( result.retention.d30 ).toEqual( { eligible: 0, returned: 0, rate: null, previousRate: 50, changePp: null } );
        expect( result.retention.frequency ).toMatchObject( { from: '2026-11-10', to: '2026-12-07', activeUsers: 10 } );
    } );

    it( 'adds the event metrics to the CSV once events exist', async () => {
        const prisma = {
            user: { groupBy: jest.fn().mockResolvedValue( [] ), count: jest.fn().mockResolvedValue( 0 ) },
            userLoginHistory: { groupBy: jest.fn().mockResolvedValue( [] ), findFirst: jest.fn().mockResolvedValue( null ) },
        };
        const service = new AdminDashboardService(
            prisma as any,
            { record: jest.fn() } as any,
            { fetch: jest.fn().mockResolvedValue( { status: 'not_configured', message: '' } ) } as any,
            { load: jest.fn().mockResolvedValue( sampleActivity() ) } as any,
        );

        const result = await service.exportCsv( { adminId: 'admin-1' } as any, { from: '2026-11-08', to: '2026-12-07' }, {} as any );
        const lines = result.content.replace( /^\uFEFF/, '' ).split( '\r\n' );

        expect( lines ).toContain( '"핵심 기능 도달","핵심 기능 도달률","","60","%","2026-11-08","2026-12-07"' );
        expect( lines ).toContain( '"재방문","D7 재방문율","","20","%","2026-10-09","2026-11-07"' );
        expect( lines ).toContain( '"재방문","접속 빈도 분포(최근 4주)","주 1~2회","60","%","2026-11-10","2026-12-07"' );
    } );
} );

describe( 'toCsv', () => {
    it( 'prefixes cells that a spreadsheet would run as a formula', () => {
        expect( toCsv( [ [ '=SUM(A1)', '+1', '@x', 'ok', -3 ] ] ) ).toBe( '\uFEFF"\'=SUM(A1)","\'+1","\'@x","ok","-3"' );
    } );
} );
