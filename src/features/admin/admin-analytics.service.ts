import { readFileSync } from 'fs';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BetaAnalyticsDataClient, protos } from '@google-analytics/data';
import { KstPeriod } from './utils/kst-date.util';

type RunReportRequest = protos.google.analytics.data.v1beta.IRunReportRequest;
type RunReportResponse = protos.google.analytics.data.v1beta.IRunReportResponse;

const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 50;
const REQUEST_TIMEOUT_MS = 20_000;
const RESOLUTION_ROWS = 20;

/**
 * 시간대 구간 (기획서 6.6). GA4 의 hour 차원이 시 단위라 장중은 9~15시로 잡는다(15:30 마감 뒤 30분 포함).
 * 시각은 GA4 속성의 보고 시간대 기준이므로 속성 시간대가 Asia/Seoul 이어야 맞다.
 */
export const TIME_BANDS = [
    { key: 'preMarket', label: '장 시작 전 (06~09시)', hours: [ 6, 7, 8 ] },
    { key: 'market', label: '장중 (09~16시)', hours: [ 9, 10, 11, 12, 13, 14, 15 ] },
    { key: 'afterMarket', label: '장마감 후 (16~24시)', hours: [ 16, 17, 18, 19, 20, 21, 22, 23 ] },
    { key: 'night', label: '심야 (00~06시)', hours: [ 0, 1, 2, 3, 4, 5 ] },
] as const;

export interface Ga4Report {
    /** GA4 속성의 보고 시간대 (Asia/Seoul 이 아니면 날짜·시간대 경계가 KST 와 어긋난다) */
    timeZone: string | null;
    /** 사용자 수가 적어 GA4 가 일부 값을 가렸는지 (Google 신호 데이터 임계값) */
    thresholded: boolean;
    newUsers: { current: number; previous: number };
    activeUsers: { current: number; previous: number };
    /** userEngagementDuration 합계 (초) */
    engagementSeconds: { current: number; previous: number };
    /** 기간 종료일 기준 1·7·28일 활성 사용자 */
    rolling: { dau: number; wau: number; mau: number };
    /** 기간 내 일평균 활성 사용자, 일별 DAU/MAU 평균 (%) */
    daily: { avgDau: number; stickiness: number | null };
    /** 0~23시 세션 수 */
    hourlySessions: number[];
    /** 해상도별 활성 사용자 (많은 순) */
    resolutions: Array<{ key: string; count: number }>;
}

export type Ga4Result =
    | { status: 'ok'; fetchedAt: Date; report: Ga4Report }
    | { status: 'not_configured' | 'error'; message: string };

/**
 * GA4 Data API 로 서비스 현황의 방문·행동 지표를 가져온다 (기획서 6.8: 행동·세션·환경 데이터는 GA4 기준).
 *
 * 설정 (.env)
 * - GA4_PROPERTY_ID: GA4 속성 ID (숫자). 측정 ID(G-XXXX)가 아니다.
 * - GA4_KEY_FILE: 서비스 계정 JSON 키 파일의 절대 경로. 서비스 계정은 GA4 속성에 뷰어로 추가하고,
 *   GCP 프로젝트에서 Google Analytics Data API 를 사용 설정해야 한다.
 *
 * 둘 중 하나라도 없으면 'not_configured' 를 돌려주고, 조회 실패도 예외 대신 'error' 로 돌려준다.
 * 서비스 DB 지표는 GA4 상태와 상관없이 보여야 하기 때문이다.
 *
 * 키 파일은 직접 읽어 credentials 로 넘긴다. keyFilename 으로 넘기면 파일이 없을 때 라이브러리 안에서
 * 처리되지 않은 Promise 거부가 생겨(2026-12 확인) 앱 프로세스가 죽을 수 있다.
 * 키 파일이나 .env 를 바꾸면 앱을 재시작해야 반영된다.
 */
@Injectable()
export class AdminAnalyticsService {
    private readonly logger = new Logger( AdminAnalyticsService.name );
    private readonly cache = new Map<string, { expiresAt: number; result: Ga4Result }>();
    private client: BetaAnalyticsDataClient | null = null;

    constructor( private readonly config: ConfigService ) {}

    async fetch( current: KstPeriod, previous: KstPeriod, now = new Date() ): Promise<Ga4Result> {
        const propertyId = this.config.get<string>( 'GA4_PROPERTY_ID' )?.trim();
        const keyFile = this.config.get<string>( 'GA4_KEY_FILE' )?.trim();

        if ( !propertyId || !keyFile ) {
            return { status: 'not_configured', message: 'GA4 연동 필요' };
        }
        if ( !/^\d+$/.test( propertyId ) ) {
            return { status: 'not_configured', message: 'GA4_PROPERTY_ID 는 숫자 속성 ID 여야 합니다 (측정 ID G-XXXX 아님).' };
        }

        const cacheKey = `${ current.from }~${ current.to }/${ previous.from }~${ previous.to }`;
        const cached = this.cache.get( cacheKey );
        if ( cached && cached.expiresAt > now.getTime() ) {
            return cached.result;
        }

        try {
            const [ response ] = await this.getClient( keyFile ).batchRunReports(
                { property: `properties/${ propertyId }`, requests: buildRequests( current, previous ) },
                { timeout: REQUEST_TIMEOUT_MS },
            );
            const result: Ga4Result = { status: 'ok', fetchedAt: now, report: parseReports( response.reports ?? [], current ) };
            this.remember( cacheKey, result, now );
            return result;
        } catch ( error ) {
            this.logger.error( `GA4 조회 실패 (${ cacheKey }): ${ ( error as Error )?.message ?? error }` );
            return { status: 'error', message: describeGa4Error( error ) };
        }
    }

    private getClient( keyFile: string ): BetaAnalyticsDataClient {
        this.client ??= new BetaAnalyticsDataClient( { credentials: readServiceAccountKey( keyFile ) } );
        return this.client;
    }

    private remember( key: string, result: Ga4Result, now: Date ) {
        if ( this.cache.size >= CACHE_MAX_ENTRIES ) {
            const oldest = this.cache.keys().next().value;
            if ( oldest !== undefined ) this.cache.delete( oldest );
        }
        this.cache.set( key, { expiresAt: now.getTime() + CACHE_TTL_MS, result } );
    }
}

/** batchRunReports 한 번(최대 5개 요청)으로 화면에 필요한 값을 모두 받는다. 순서는 parseReports 와 맞춘다. */
export function buildRequests( current: KstPeriod, previous: KstPeriod ): RunReportRequest[] {
    const currentRange = { startDate: current.from, endDate: current.to, name: 'current' };
    const previousRange = { startDate: previous.from, endDate: previous.to, name: 'previous' };

    return [
        {
            dateRanges: [ currentRange, previousRange ],
            metrics: [ { name: 'newUsers' }, { name: 'activeUsers' }, { name: 'userEngagementDuration' } ],
        },
        {
            dateRanges: [ currentRange ],
            metrics: [ { name: 'active1DayUsers' }, { name: 'active7DayUsers' }, { name: 'active28DayUsers' } ],
        },
        {
            dateRanges: [ currentRange ],
            dimensions: [ { name: 'date' } ],
            metrics: [ { name: 'activeUsers' }, { name: 'dauPerMau' } ],
        },
        {
            dateRanges: [ currentRange ],
            dimensions: [ { name: 'hour' } ],
            metrics: [ { name: 'sessions' } ],
        },
        {
            dateRanges: [ currentRange ],
            dimensions: [ { name: 'screenResolution' } ],
            metrics: [ { name: 'activeUsers' } ],
            orderBys: [ { metric: { metricName: 'activeUsers' }, desc: true } ],
            limit: RESOLUTION_ROWS,
        },
    ];
}

export function parseReports( reports: RunReportResponse[], current: KstPeriod ): Ga4Report {
    const [ totals, rolling, daily, hourly, resolutions ] = reports;

    const byRange = readByDateRange( totals );
    const pick = ( range: string, metric: string ) => byRange.get( range )?.[ metric ] ?? 0;

    const rollingRow = readRows( rolling )[ 0 ]?.metrics ?? {};

    const dailyRows = readRows( daily );
    const dailyUsers = dailyRows.reduce( ( sum, row ) => sum + ( row.metrics.activeUsers ?? 0 ), 0 );
    const stickinessValues = dailyRows.map( ( row ) => row.metrics.dauPerMau ).filter( ( value ): value is number => value !== undefined );

    const hourlySessions = Array.from( { length: 24 }, () => 0 );
    for ( const row of readRows( hourly ) ) {
        const hour = Number( row.dimensions.hour );
        if ( Number.isInteger( hour ) && hour >= 0 && hour < 24 ) {
            hourlySessions[ hour ] += row.metrics.sessions ?? 0;
        }
    }

    return {
        timeZone: totals?.metadata?.timeZone ?? null,
        thresholded: reports.some( ( report ) => report?.metadata?.subjectToThresholding === true ),
        newUsers: { current: pick( 'current', 'newUsers' ), previous: pick( 'previous', 'newUsers' ) },
        activeUsers: { current: pick( 'current', 'activeUsers' ), previous: pick( 'previous', 'activeUsers' ) },
        engagementSeconds: {
            current: pick( 'current', 'userEngagementDuration' ),
            previous: pick( 'previous', 'userEngagementDuration' ),
        },
        rolling: {
            dau: rollingRow.active1DayUsers ?? 0,
            wau: rollingRow.active7DayUsers ?? 0,
            mau: rollingRow.active28DayUsers ?? 0,
        },
        daily: {
            avgDau: current.days > 0 ? Math.round( dailyUsers / current.days ) : 0,
            stickiness: stickinessValues.length
                ? Math.round( ( stickinessValues.reduce( ( sum, value ) => sum + value, 0 ) / stickinessValues.length ) * 1000 ) / 10
                : null,
        },
        hourlySessions,
        resolutions: readRows( resolutions ).map( ( row ) => ( {
            key: row.dimensions.screenResolution ?? '(not set)',
            count: row.metrics.activeUsers ?? 0,
        } ) ),
    };
}

interface ParsedRow {
    dimensions: Record<string, string>;
    metrics: Record<string, number>;
}

function readRows( report: RunReportResponse | undefined ): ParsedRow[] {
    if ( !report ) return [];

    const dimensionNames = ( report.dimensionHeaders ?? [] ).map( ( header ) => header.name ?? '' );
    const metricNames = ( report.metricHeaders ?? [] ).map( ( header ) => header.name ?? '' );

    return ( report.rows ?? [] ).map( ( row ) => ( {
        dimensions: Object.fromEntries( dimensionNames.map( ( name, index ) => [ name, row.dimensionValues?.[ index ]?.value ?? '' ] ) ),
        metrics: Object.fromEntries( metricNames.map( ( name, index ) => [ name, toNumber( row.metricValues?.[ index ]?.value ) ] ) ),
    } ) );
}

/** 기간을 여러 개 요청하면 GA4 가 dateRange 차원(기간 이름)을 붙여 준다. 기간이 하나면 그 차원이 없다. */
function readByDateRange( report: RunReportResponse | undefined ): Map<string, Record<string, number>> {
    return new Map( readRows( report ).map( ( row ) => [ row.dimensions.dateRange ?? 'current', row.metrics ] ) );
}

/** 키 파일 설정 문제. 사유를 그대로 관리자 화면에 보여 준다. */
export class Ga4SetupError extends Error {}

export function readServiceAccountKey( keyFile: string ): { client_email: string; private_key: string } {
    let parsed: Record<string, unknown>;
    try {
        parsed = JSON.parse( readFileSync( keyFile, 'utf8' ) );
    } catch ( error ) {
        throw new Ga4SetupError(
            ( error as NodeJS.ErrnoException )?.code === 'ENOENT'
                ? 'GA4 서비스 계정 키 파일을 찾을 수 없습니다 (GA4_KEY_FILE 확인).'
                : 'GA4 서비스 계정 키 파일을 읽을 수 없습니다 (JSON 파일·권한 확인).',
        );
    }

    const { client_email: clientEmail, private_key: privateKey } = parsed ?? {};
    if ( typeof clientEmail !== 'string' || typeof privateKey !== 'string' ) {
        throw new Ga4SetupError( 'GA4 서비스 계정 키 파일에 client_email·private_key 가 없습니다.' );
    }
    return { client_email: clientEmail, private_key: privateKey };
}

function toNumber( value: string | null | undefined ): number {
    const parsed = Number( value );
    return Number.isFinite( parsed ) ? parsed : 0;
}

/** 관리자 화면에 보여 줄 실패 사유. 원문은 서버 로그에만 남긴다. */
export function describeGa4Error( error: unknown ): string {
    if ( error instanceof Ga4SetupError ) {
        return error.message;
    }

    const code = ( error as { code?: number | string } )?.code;
    switch ( code ) {
    case 2: // UNKNOWN — 개인 키 형식이 깨졌을 때 'Getting metadata from plugin failed' 로 온다.
        return /metadata from plugin/i.test( ( error as Error )?.message ?? '' )
            ? 'GA4 서비스 계정 키가 올바르지 않습니다.'
            : 'GA4 조회에 실패했습니다.';
    case 3: // INVALID_ARGUMENT
        return 'GA4 가 요청을 거부했습니다 (속성 ID 확인).';
    case 4: // DEADLINE_EXCEEDED
    case 14: // UNAVAILABLE
        return 'GA4 응답이 늦습니다. 잠시 후 다시 시도하세요.';
    case 7: // PERMISSION_DENIED
        return '서비스 계정에 GA4 속성 조회 권한이 없거나 Google Analytics Data API 가 꺼져 있습니다.';
    case 8: // RESOURCE_EXHAUSTED
        return 'GA4 조회 한도를 넘었습니다. 잠시 후 다시 시도하세요.';
    case 16: // UNAUTHENTICATED
        return 'GA4 서비스 계정 키가 올바르지 않습니다.';
    default:
        return 'GA4 조회에 실패했습니다.';
    }
}
