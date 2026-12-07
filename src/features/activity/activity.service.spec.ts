import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ActivityService, EVENTS_PER_USER_PER_MINUTE, resolveOccurredAt, toRow } from './activity.service';
import { RecordActivitiesDto } from './dto/record-activities.dto';

const SESSION = '3f1c2a9e-5d7b-4e1a-9c33-0b8f6a2d4e11';

function validate( body: unknown ) {
    const dto = plainToInstance( RecordActivitiesDto, body );
    const errors = validateSync( dto, { whitelist: true, forbidNonWhitelisted: true } );
    return { dto, errors };
}

describe( 'RecordActivitiesDto', () => {
    it( 'accepts the four events with the fields each one needs', () => {
        const { errors } = validate( {
            events: [
                { name: 'screen_view', sessionId: SESSION, screen: 'market_view', occurredAt: '2026-12-07T06:30:00.000Z' },
                { name: 'filter_apply', sessionId: SESSION, screen: 'live_chart' },
                { name: 'search', sessionId: SESSION, screen: 'issue_theme', query: '2차전지', resultCount: 0 },
                { name: 'view_switch', sessionId: SESSION, screen: 'issue_theme', view: 'heatmap' },
            ],
        } );

        expect( errors ).toEqual( [] );
    } );

    it( 'requires screen for screen_view, view for view_switch, query and resultCount for search', () => {
        const { errors } = validate( {
            events: [
                { name: 'screen_view', sessionId: SESSION },
                { name: 'view_switch', sessionId: SESSION },
                { name: 'search', sessionId: SESSION, query: '   ' },
            ],
        } );
        const failed = errors[ 0 ].children!.map( ( child ) => [ child.property, child.children!.map( ( field ) => field.property ) ] );

        expect( failed ).toEqual( [
            [ '0', [ 'screen' ] ],
            [ '1', [ 'view' ] ],
            [ '2', [ 'query', 'resultCount' ] ],
        ] );
    } );

    it( 'rejects unknown events, odd session ids, unknown fields and too many events', () => {
        expect( validate( { events: [ { name: 'click', sessionId: SESSION } ] } ).errors ).not.toEqual( [] );
        expect( validate( { events: [ { name: 'filter_apply', sessionId: 'abc' } ] } ).errors ).not.toEqual( [] );
        expect( validate( { events: [ { name: 'filter_apply', sessionId: SESSION, email: 'a@b.c' } ] } ).errors ).not.toEqual( [] );
        expect( validate( { events: [ { name: 'screen_view', sessionId: SESSION, screen: 'Market View' } ] } ).errors ).not.toEqual( [] );
        expect(
            validate( { events: Array.from( { length: 21 }, () => ( { name: 'filter_apply', sessionId: SESSION } ) ) } ).errors,
        ).not.toEqual( [] );
        expect( validate( { events: [] } ).errors ).not.toEqual( [] );
    } );

    it( 'trims the search query and cuts it at 100 characters', () => {
        const { dto, errors } = validate( {
            events: [ { name: 'search', sessionId: SESSION, query: `  ${ 'a'.repeat( 150 ) }  `, resultCount: 3 } ],
        } );

        expect( errors ).toEqual( [] );
        expect( dto.events[ 0 ].query ).toBe( 'a'.repeat( 100 ) );
    } );
} );

describe( 'ActivityService', () => {
    const now = new Date( '2026-12-07T06:30:00.000Z' );

    const build = ( env: Record<string, string> = { ACTIVITY_COLLECT_ENABLED: 'true' } ) => {
        const prisma = { userActivity: { createMany: jest.fn().mockResolvedValue( { count: 0 } ) } };
        const config = { get: jest.fn( ( key: string, fallback?: string ) => env[ key ] ?? fallback ) };
        return { service: new ActivityService( prisma as any, config as any ), prisma };
    };

    it( 'stores nothing unless ACTIVITY_COLLECT_ENABLED is true', async () => {
        for ( const env of [ {}, { ACTIVITY_COLLECT_ENABLED: 'false' }, { ACTIVITY_COLLECT_ENABLED: '1' } ] ) {
            const { service, prisma } = build( env );
            const events = [ { name: 'filter_apply', sessionId: SESSION } ] as any;

            await expect( service.record( 'user-1', events, now ) ).resolves.toEqual( { collecting: false, accepted: 0, dropped: 1 } );
            expect( prisma.userActivity.createMany ).not.toHaveBeenCalled();
        }
    } );

    it( 'stores only the fields that belong to each event', async () => {
        const { service, prisma } = build();

        await service.record(
            'user-1',
            [
                { name: 'screen_view', sessionId: SESSION, screen: 'market_view', query: 'ignored', view: 'ignored' },
                { name: 'search', sessionId: SESSION, screen: 'live_chart', query: '삼성', resultCount: 4 },
            ] as any,
            now,
        );

        expect( prisma.userActivity.createMany.mock.calls[ 0 ][ 0 ].data ).toEqual( [
            {
                userId: 'user-1',
                sessionId: SESSION,
                eventName: 'screen_view',
                screen: 'market_view',
                viewType: null,
                searchQuery: null,
                resultCount: null,
                occurredAt: now,
            },
            {
                userId: 'user-1',
                sessionId: SESSION,
                eventName: 'search',
                screen: 'live_chart',
                viewType: null,
                searchQuery: '삼성',
                resultCount: 4,
                occurredAt: now,
            },
        ] );
    } );

    it( 'caps each member at the per-minute limit and reports the dropped events', async () => {
        const { service, prisma } = build();
        const batch = Array.from( { length: 20 }, () => ( { name: 'filter_apply', sessionId: SESSION } ) ) as any;

        let accepted = 0;
        for ( let i = 0; i < 7; i++ ) {
            accepted += ( await service.record( 'user-1', batch, now ) ).accepted;
        }
        const overLimit = await service.record( 'user-1', batch, now );
        const otherUser = await service.record( 'user-2', batch, now );
        const nextMinute = await service.record( 'user-1', batch, new Date( now.getTime() + 60_000 ) );

        expect( accepted ).toBe( EVENTS_PER_USER_PER_MINUTE );
        expect( overLimit ).toEqual( { collecting: true, accepted: 0, dropped: 20 } );
        expect( otherUser.accepted ).toBe( 20 );
        expect( nextMinute.accepted ).toBe( 20 );
        // 저장할 것이 없으면 DB 를 부르지 않는다.
        expect( prisma.userActivity.createMany ).toHaveBeenCalledTimes( 6 + 1 + 1 );
    } );

    it( 'falls back to the server time when the browser clock is far off', () => {
        expect( resolveOccurredAt( '2026-12-07T06:00:00.000Z', now ) ).toEqual( new Date( '2026-12-07T06:00:00.000Z' ) );
        expect( resolveOccurredAt( '2026-12-09T06:00:00.000Z', now ) ).toBe( now );
        expect( resolveOccurredAt( '2026-11-01T06:00:00.000Z', now ) ).toBe( now );
        expect( resolveOccurredAt( undefined, now ) ).toBe( now );
        expect( toRow( 'user-1', { name: 'filter_apply', sessionId: SESSION } as any, now ).occurredAt ).toBe( now );
    } );
} );
