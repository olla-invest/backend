import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ActivityEventDto } from './dto/record-activities.dto';

/** 회원 1명이 1분에 저장할 수 있는 이벤트 수. 프론트 버그로 이벤트가 폭주해도 DB 를 지키기 위한 상한이다. */
export const EVENTS_PER_USER_PER_MINUTE = 120;
const WINDOW_MS = 60 * 1000;
const CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;
const LIMITER_SWEEP_SIZE = 5_000;

/**
 * 회원 행동 이벤트 저장 (백오피스 서비스 현황의 핵심 기능 도달·탐색 깊이·재방문 원천).
 * 로그인 회원만 받는다. 익명 방문·세션·환경은 GA4 가 맡는다.
 *
 * ACTIVITY_COLLECT_ENABLED=true 인 환경에서만 저장한다. 꺼져 있으면(기본값) 형식 검사만 하고
 * 아무것도 쓰지 않으므로, 프론트가 먼저 배포돼도 DB 에 쌓이지 않는다.
 */
@Injectable()
export class ActivityService {
    private readonly windows = new Map<string, { startedAt: number; count: number }>();
    private readonly collecting: boolean;

    constructor(
        private readonly prisma: PrismaService,
        config: ConfigService,
    ) {
        this.collecting = String( config.get( 'ACTIVITY_COLLECT_ENABLED', 'false' ) ) === 'true';
    }

    async record( userId: string, events: ActivityEventDto[], now = new Date() ) {
        if ( !this.collecting ) {
            return { collecting: false, accepted: 0, dropped: events.length };
        }

        const allowed = this.take( userId, events.length, now.getTime() );
        const rows = events.slice( 0, allowed ).map( ( event ) => toRow( userId, event, now ) );

        if ( rows.length > 0 ) {
            await this.prisma.userActivity.createMany( { data: rows } );
        }

        return { collecting: true, accepted: rows.length, dropped: events.length - rows.length };
    }

    /** 1분 고정 창에서 남은 만큼만 허용한다. */
    private take( userId: string, requested: number, now: number ): number {
        if ( this.windows.size > LIMITER_SWEEP_SIZE ) {
            for ( const [ key, window ] of this.windows ) {
                if ( now - window.startedAt >= WINDOW_MS ) this.windows.delete( key );
            }
        }

        let window = this.windows.get( userId );
        if ( !window || now - window.startedAt >= WINDOW_MS ) {
            window = { startedAt: now, count: 0 };
            this.windows.set( userId, window );
        }

        const allowed = Math.max( 0, Math.min( requested, EVENTS_PER_USER_PER_MINUTE - window.count ) );
        window.count += allowed;
        return allowed;
    }
}

/** 이벤트 종류에 맞는 필드만 남긴다 (예: screen_view 에 실려 온 검색어는 저장하지 않는다). */
export function toRow( userId: string, event: ActivityEventDto, now: Date ) {
    return {
        userId,
        sessionId: event.sessionId,
        eventName: event.name,
        screen: event.screen ?? null,
        viewType: event.name === 'view_switch' ? ( event.view ?? null ) : null,
        searchQuery: event.name === 'search' ? ( event.query ?? null ) : null,
        resultCount: event.name === 'search' ? ( event.resultCount ?? null ) : null,
        occurredAt: resolveOccurredAt( event.occurredAt, now ),
    };
}

/** 브라우저 시계가 크게 틀리거나 아주 오래 묵은 이벤트는 서버 수신 시각으로 둔다. */
export function resolveOccurredAt( occurredAt: string | undefined, now: Date ): Date {
    if ( !occurredAt ) return now;
    const parsed = new Date( occurredAt );
    const time = parsed.getTime();
    if ( Number.isNaN( time ) || Math.abs( time - now.getTime() ) > CLOCK_SKEW_MS ) return now;
    return parsed;
}
