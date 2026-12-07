import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
    AdminAnalyticsService,
    buildRequests,
    describeGa4Error,
    Ga4SetupError,
    parseReports,
    readServiceAccountKey,
} from './admin-analytics.service';

const current = { from: '2026-11-01', to: '2026-11-07', days: 7 };
const previous = { from: '2026-10-25', to: '2026-10-31', days: 7 };

const header = ( ...names: string[] ) => names.map( ( name ) => ( { name } ) );
const row = ( dimensions: string[], metrics: Array<number | string> ) => ( {
    dimensionValues: dimensions.map( ( value ) => ( { value } ) ),
    metricValues: metrics.map( ( value ) => ( { value: String( value ) } ) ),
} );

/** batchRunReports 가 돌려주는 순서 그대로 (buildRequests 순서) */
function sampleResponse() {
    return [
        {
            dimensionHeaders: header( 'dateRange' ),
            metricHeaders: header( 'newUsers', 'activeUsers', 'userEngagementDuration' ),
            rows: [ row( [ 'current' ], [ 40, 60, 6000 ] ), row( [ 'previous' ], [ 20, 30, 2700 ] ) ],
            metadata: { timeZone: 'Asia/Seoul', subjectToThresholding: false },
        },
        {
            metricHeaders: header( 'active1DayUsers', 'active7DayUsers', 'active28DayUsers' ),
            rows: [ row( [], [ 12, 45, 90 ] ) ],
        },
        {
            dimensionHeaders: header( 'date' ),
            metricHeaders: header( 'activeUsers', 'dauPerMau' ),
            // 7일 중 3일만 방문 — 방문 없는 날도 일평균 분모에 들어간다.
            rows: [ row( [ '20261101' ], [ 20, 0.1 ] ), row( [ '20261102' ], [ 30, 0.2 ] ), row( [ '20261105' ], [ 20, 0.15 ] ) ],
        },
        {
            dimensionHeaders: header( 'hour' ),
            metricHeaders: header( 'sessions' ),
            rows: [ row( [ '09' ], [ 30 ] ), row( [ '21' ], [ 5 ] ), row( [ '(other)' ], [ 1 ] ) ],
        },
        {
            dimensionHeaders: header( 'screenResolution' ),
            metricHeaders: header( 'activeUsers' ),
            rows: [ row( [ '390x844' ], [ 25 ] ), row( [ '1920x1080' ], [ 10 ] ) ],
            metadata: { subjectToThresholding: true },
        },
    ];
}

describe( 'GA4 report requests', () => {
    it( 'fits every card into one batch of at most five reports with KST dates', () => {
        const requests = buildRequests( current, previous );

        expect( requests ).toHaveLength( 5 );
        expect( requests[ 0 ].dateRanges ).toEqual( [
            { startDate: '2026-11-01', endDate: '2026-11-07', name: 'current' },
            { startDate: '2026-10-25', endDate: '2026-10-31', name: 'previous' },
        ] );
    } );

    it( 'reads totals per date range, rolling users, daily averages, hours and resolutions', () => {
        const report = parseReports( sampleResponse() as any, current );

        expect( report ).toEqual( {
            timeZone: 'Asia/Seoul',
            thresholded: true,
            newUsers: { current: 40, previous: 20 },
            activeUsers: { current: 60, previous: 30 },
            engagementSeconds: { current: 6000, previous: 2700 },
            rolling: { dau: 12, wau: 45, mau: 90 },
            daily: { avgDau: 10, stickiness: 15 },
            hourlySessions: expect.any( Array ),
            resolutions: [
                { key: '390x844', count: 25 },
                { key: '1920x1080', count: 10 },
            ],
        } );
        expect( report.hourlySessions[ 9 ] ).toBe( 30 );
        expect( report.hourlySessions[ 21 ] ).toBe( 5 );
        expect( report.hourlySessions.reduce( ( sum, value ) => sum + value, 0 ) ).toBe( 35 );
    } );

    it( 'returns zeros instead of failing when GA4 has no rows yet', () => {
        const report = parseReports( [ {}, {}, {}, {}, {} ] as any, current );

        expect( report.newUsers ).toEqual( { current: 0, previous: 0 } );
        expect( report.daily ).toEqual( { avgDau: 0, stickiness: null } );
        expect( report.resolutions ).toEqual( [] );
    } );
} );

describe( 'AdminAnalyticsService', () => {
    const now = new Date( '2026-11-08T00:00:00.000Z' );

    const build = ( env: Record<string, string | undefined> ) => {
        const config = { get: jest.fn( ( key: string ) => env[ key ] ) };
        const service = new AdminAnalyticsService( config as any );
        const batchRunReports = jest.fn().mockResolvedValue( [ { reports: sampleResponse() } ] );
        ( service as any ).client = { batchRunReports };
        return { service, batchRunReports };
    };

    it( 'reports not_configured without calling GA4 when the property or key file is missing', async () => {
        const { service, batchRunReports } = build( { GA4_PROPERTY_ID: '123456789' } );

        await expect( service.fetch( current, previous, now ) ).resolves.toEqual( { status: 'not_configured', message: 'GA4 연동 필요' } );
        expect( batchRunReports ).not.toHaveBeenCalled();
    } );

    it( 'rejects a measurement ID given as the property ID', async () => {
        const { service } = build( { GA4_PROPERTY_ID: 'G-ABC123', GA4_KEY_FILE: '/keys/ga4.json' } );

        await expect( service.fetch( current, previous, now ) ).resolves.toMatchObject( { status: 'not_configured' } );
    } );

    it( 'queries the property once and serves the same period from cache for ten minutes', async () => {
        const { service, batchRunReports } = build( { GA4_PROPERTY_ID: '123456789', GA4_KEY_FILE: '/keys/ga4.json' } );

        const first = await service.fetch( current, previous, now );
        await service.fetch( current, previous, new Date( now.getTime() + 9 * 60 * 1000 ) );
        await service.fetch( current, previous, new Date( now.getTime() + 11 * 60 * 1000 ) );

        expect( first.status ).toBe( 'ok' );
        expect( batchRunReports ).toHaveBeenCalledTimes( 2 );
        expect( batchRunReports.mock.calls[ 0 ][ 0 ].property ).toBe( 'properties/123456789' );
    } );

    it( 'turns GA4 failures into a readable status instead of throwing, and does not cache them', async () => {
        const { service, batchRunReports } = build( { GA4_PROPERTY_ID: '123456789', GA4_KEY_FILE: '/keys/ga4.json' } );
        batchRunReports.mockRejectedValueOnce( Object.assign( new Error( '7 PERMISSION_DENIED' ), { code: 7 } ) );

        await expect( service.fetch( current, previous, now ) ).resolves.toEqual( {
            status: 'error',
            message: '서비스 계정에 GA4 속성 조회 권한이 없거나 Google Analytics Data API 가 꺼져 있습니다.',
        } );
        await expect( service.fetch( current, previous, now ) ).resolves.toMatchObject( { status: 'ok' } );
    } );

    it( 'reports a missing key file as an error without creating the GA4 client', async () => {
        const config = { get: jest.fn( ( key: string ) => ( { GA4_PROPERTY_ID: '123456789', GA4_KEY_FILE: '/nonexistent/ga4.json' } )[ key ] ) };
        const service = new AdminAnalyticsService( config as any );

        await expect( service.fetch( current, previous, now ) ).resolves.toEqual( {
            status: 'error',
            message: 'GA4 서비스 계정 키 파일을 찾을 수 없습니다 (GA4_KEY_FILE 확인).',
        } );
        expect( ( service as any ).client ).toBeNull();
    } );
} );

describe( 'readServiceAccountKey', () => {
    const dir = mkdtempSync( join( tmpdir(), 'ga4-key-' ) );
    afterAll( () => rmSync( dir, { recursive: true, force: true } ) );

    it( 'reads only the e-mail and private key from the JSON key file', () => {
        const file = join( dir, 'key.json' );
        writeFileSync( file, JSON.stringify( { type: 'service_account', client_email: 'bo@x.iam.gserviceaccount.com', private_key: 'KEY' } ) );

        expect( readServiceAccountKey( file ) ).toEqual( { client_email: 'bo@x.iam.gserviceaccount.com', private_key: 'KEY' } );
    } );

    it( 'rejects files that are not a service account key', () => {
        const broken = join( dir, 'broken.json' );
        const other = join( dir, 'other.json' );
        writeFileSync( broken, '{ not json' );
        writeFileSync( other, JSON.stringify( { client_id: 'oauth-client' } ) );

        expect( () => readServiceAccountKey( broken ) ).toThrow( Ga4SetupError );
        expect( () => readServiceAccountKey( other ) ).toThrow( 'client_email·private_key' );
    } );

    it( 'recognizes a malformed private key reported by gRPC', () => {
        const error = Object.assign( new Error( '2 UNKNOWN: Getting metadata from plugin failed with error: key must be a string' ), { code: 2 } );
        expect( describeGa4Error( error ) ).toBe( 'GA4 서비스 계정 키가 올바르지 않습니다.' );
    } );
} );
