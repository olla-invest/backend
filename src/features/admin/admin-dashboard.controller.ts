import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { Public } from '../../common/auth/decorators/public.decorator';
import { AdminDashboardService } from './admin-dashboard.service';
import { AdminJwtGuard } from './guards/admin-jwt.guard';
import { AdminRolesGuard } from './guards/admin-roles.guard';
import { AuthenticatedAdmin, CurrentAdmin } from './decorators/current-admin.decorator';
import { AdminDashboardQuery } from './dto/admin-dashboard.query';

@ApiTags( '백오피스 - 서비스 현황' )
@ApiBearerAuth( 'access-token' )
@Controller( 'admin/dashboard' )
@Public() // 전역 회원용 JwtAuthGuard 를 건너뛰고 관리자 전용 가드를 사용한다.
@UseGuards( AdminJwtGuard, AdminRolesGuard )
export class AdminDashboardController {
    constructor( private readonly dashboardService: AdminDashboardService ) {}

    @Get()
    @ApiOperation( {
        summary: '서비스 현황 지표',
        description:
            '가입 완료·가입경로 비중(직전 동일 기간 대비)과 로그인 기준 이용 환경을 반환한다. ' +
            'GA4 가 설정돼 있으면 analytics 에 신규 사용자·전환율·참여 시간·DAU/WAU/MAU·고착도·시간대·해상도를 함께 준다 ' +
            '(미설정 not_configured, 조회 실패 error). 기간 미지정 시 최근 30일.',
    } )
    summary( @Query() query: AdminDashboardQuery ) {
        return this.dashboardService.summary( query );
    }

    @Get( 'export' )
    @ApiOperation( { summary: '서비스 현황 CSV 다운로드', description: 'section·metric·dimension·value·unit·periodStart·periodEnd 형식이며 다운로드 이력을 감사 로그에 남긴다.' } )
    async export(
        @CurrentAdmin() admin: AuthenticatedAdmin,
        @Query() query: AdminDashboardQuery,
        @Req() request: Request,
        @Res() response: Response,
    ) {
        const result = await this.dashboardService.exportCsv( admin, query, request );

        response.setHeader( 'Content-Type', 'text/csv; charset=utf-8' );
        response.setHeader( 'Content-Disposition', `attachment; filename="${ result.filename }"` );
        response.setHeader( 'X-Total-Rows', String( result.rowCount ) );
        response.send( result.content );
    }
}
