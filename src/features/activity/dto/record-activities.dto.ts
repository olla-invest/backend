import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsIn,
    IsInt,
    IsISO8601,
    IsNotEmpty,
    IsOptional,
    IsString,
    Matches,
    Max,
    Min,
    ValidateIf,
    ValidateNested,
} from 'class-validator';

export const ACTIVITY_EVENTS = [ 'screen_view', 'filter_apply', 'search', 'view_switch' ] as const;
export type ActivityEventName = ( typeof ACTIVITY_EVENTS )[ number ];

export const MAX_EVENTS_PER_REQUEST = 20;
export const SEARCH_QUERY_MAX_LENGTH = 100;

const KEY_PATTERN = /^[a-z][a-z0-9_]*$/;

export class ActivityEventDto {
    @ApiProperty( {
        enum: ACTIVITY_EVENTS,
        description:
            'screen_view: 화면·탭 진입 / filter_apply: 실시간 차트 필터 적용 / search: 검색 실행 / view_switch: 보기 방식 전환',
        example: 'screen_view',
    } )
    @IsIn( ACTIVITY_EVENTS )
    name: ActivityEventName;

    @ApiProperty( {
        description: '브라우저 세션 ID (영문·숫자·-·_ 8~64자). 탭을 열 때 만들고 30분 동안 이벤트가 없으면 새로 만든다.',
        example: '3f1c2a9e-5d7b-4e1a-9c33-0b8f6a2d4e11',
    } )
    @IsString()
    @Matches( /^[A-Za-z0-9_-]{8,64}$/ )
    sessionId: string;

    @ApiPropertyOptional( {
        description: '발생 시각 (ISO 8601). 생략하거나 서버 시각과 24시간 넘게 차이 나면 서버 수신 시각으로 저장한다.',
        example: '2026-12-07T06:30:00.000Z',
    } )
    @IsOptional()
    @IsISO8601( { strict: true } )
    occurredAt?: string;

    @ApiPropertyOptional( {
        description:
            '화면 키 (소문자·숫자·_ 40자 이내). screen_view 는 필수. live_chart / market_view / issue_theme / my_watch / stock_detail / theme_detail',
        example: 'market_view',
    } )
    @ValidateIf( ( event: ActivityEventDto ) => event.name === 'screen_view' || event.screen !== undefined )
    @IsString()
    @Matches( KEY_PATTERN )
    @Matches( /^.{1,40}$/ )
    screen?: string;

    @ApiPropertyOptional( { description: 'view_switch 필수. 바꾼 뒤의 보기 (heatmap / ranking / list, 20자 이내)', example: 'heatmap' } )
    @ValidateIf( ( event: ActivityEventDto ) => event.name === 'view_switch' || event.view !== undefined )
    @IsString()
    @Matches( KEY_PATTERN )
    @Matches( /^.{1,20}$/ )
    view?: string;

    @ApiPropertyOptional( { description: 'search 필수. 검색어 (앞뒤 공백 제거, 100자 넘으면 잘라 저장)', example: '2차전지' } )
    @ValidateIf( ( event: ActivityEventDto ) => event.name === 'search' || event.query !== undefined )
    @Transform( ( { value } ) => ( typeof value === 'string' ? value.trim().slice( 0, SEARCH_QUERY_MAX_LENGTH ) : value ) )
    @IsString()
    @IsNotEmpty()
    query?: string;

    @ApiPropertyOptional( { description: 'search 필수. 검색 결과 건수 (0 이면 무매칭)', example: 0 } )
    @ValidateIf( ( event: ActivityEventDto ) => event.name === 'search' || event.resultCount !== undefined )
    @IsInt()
    @Min( 0 )
    @Max( 1_000_000 )
    resultCount?: number;
}

export class RecordActivitiesDto {
    @ApiProperty( { type: [ ActivityEventDto ], description: `한 번에 1~${ MAX_EVENTS_PER_REQUEST }건` } )
    @IsArray()
    @ArrayMinSize( 1 )
    @ArrayMaxSize( MAX_EVENTS_PER_REQUEST )
    @ValidateNested( { each: true } )
    @Type( () => ActivityEventDto )
    events: ActivityEventDto[];
}
