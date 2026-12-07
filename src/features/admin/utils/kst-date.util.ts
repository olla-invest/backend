import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../../../generated/prisma';

/** 백오피스 화면의 날짜(yyyy-mm-dd)는 모두 KST 기준이다 (기획서 5.1). */
export const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** yyyy-mm-dd 의 KST 00:00:00.000 */
export function kstDayStart( date: string ): Date {
    return new Date( `${ date.slice( 0, 10 ) }T00:00:00.000+09:00` );
}

/** yyyy-mm-dd 의 KST 23:59:59.999 (종료일 당일 포함) */
export function kstDayEnd( date: string ): Date {
    return new Date( `${ date.slice( 0, 10 ) }T23:59:59.999+09:00` );
}

export function buildKstDateRange( from?: string, to?: string ): Prisma.DateTimeFilter | undefined {
    if ( !from && !to ) {
        return undefined;
    }

    const filter: Prisma.DateTimeFilter = {};
    if ( from ) {
        filter.gte = kstDayStart( from );
    }
    if ( to ) {
        filter.lte = kstDayEnd( to );
    }

    return filter;
}

/** Date → KST yyyy-mm-dd */
export function formatKstDate( date: Date ): string {
    return new Date( date.getTime() + KST_OFFSET_MS ).toISOString().slice( 0, 10 );
}

/** Date → KST yyyy-mm-dd HH:mm:ss */
export function formatKstDateTime( date: Date ): string {
    return new Date( date.getTime() + KST_OFFSET_MS ).toISOString().replace( 'T', ' ' ).slice( 0, 19 );
}

export function todayKst( now = new Date() ): string {
    return formatKstDate( now );
}

export function addDays( date: string, days: number ): string {
    const base = new Date( `${ date.slice( 0, 10 ) }T00:00:00.000Z` );
    base.setUTCDate( base.getUTCDate() + days );
    return base.toISOString().slice( 0, 10 );
}

/** from~to 의 일수 (양 끝 포함) */
export function countDays( from: string, to: string ): number {
    return Math.round( ( kstDayStart( to ).getTime() - kstDayStart( from ).getTime() ) / DAY_MS ) + 1;
}

export interface KstPeriod {
    from: string;
    to: string;
    days: number;
}

/**
 * 조회 기간과 바로 앞의 같은 길이 기간 (기획서 6.2 증감 비교).
 * 기간을 주지 않으면 오늘까지 최근 defaultDays 일을 쓴다.
 */
export function resolvePeriodWithPrevious(
    from: string | undefined,
    to: string | undefined,
    options: { defaultDays: number; maxDays: number; now?: Date },
): { current: KstPeriod; previous: KstPeriod } {
    const end = to?.slice( 0, 10 ) ?? todayKst( options.now );
    const start = from?.slice( 0, 10 ) ?? addDays( end, -( options.defaultDays - 1 ) );

    if ( start > end ) {
        throw new BadRequestException( '시작일은 종료일보다 늦을 수 없습니다.' );
    }

    const days = countDays( start, end );
    if ( days > options.maxDays ) {
        throw new BadRequestException( `조회 기간은 최대 ${ options.maxDays }일입니다.` );
    }

    return {
        current: { from: start, to: end, days },
        previous: { from: addDays( start, -days ), to: addDays( start, -1 ), days },
    };
}
