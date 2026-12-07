import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/auth/decorators/current-user.decorator';
import { ActivityService, EVENTS_PER_USER_PER_MINUTE } from './activity.service';
import { RecordActivitiesDto } from './dto/record-activities.dto';

@ApiTags( '행동 이벤트' )
@ApiBearerAuth( 'access-token' )
@Controller( 'activities' )
export class ActivityController {
    constructor( private readonly activityService: ActivityService ) {}

    @Post()
    @HttpCode( 202 )
    @ApiOperation( {
        summary: '행동 이벤트 기록 (로그인 회원)',
        description:
            '백오피스 서비스 현황(핵심 기능 도달·탐색 깊이·재방문) 집계용. 여러 건을 모아 한 번에 보내도 된다(1~20건). ' +
            '서버에 ACTIVITY_COLLECT_ENABLED=true 가 아니면 형식 검사만 하고 저장하지 않는다(collecting: false). ' +
            `회원당 1분에 ${ EVENTS_PER_USER_PER_MINUTE }건을 넘는 이벤트는 저장하지 않고 dropped 로 센다. ` +
            '실패해도 화면 동작에는 영향이 없도록 응답을 기다리거나 재시도하지 않는다.',
    } )
    record( @CurrentUser( 'userId' ) userId: string, @Body() body: RecordActivitiesDto ) {
        return this.activityService.record( userId, body.events );
    }
}
