import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminRole } from '../../../generated/prisma';
import { Public } from '../../common/auth/decorators/public.decorator';
import { AdminAuditService } from './admin-audit.service';
import { AdminJwtGuard } from './guards/admin-jwt.guard';
import { AdminRolesGuard } from './guards/admin-roles.guard';
import { AdminRoles } from './decorators/admin-roles.decorator';
import { AdminAuditLogListQuery } from './dto/admin-audit-log-list.query';

@ApiTags( '백오피스 - 운영 감사 로그' )
@ApiBearerAuth( 'access-token' )
@Controller( 'admin/audit-logs' )
@Public() // 전역 회원용 JwtAuthGuard 를 건너뛰고 관리자 전용 가드를 사용한다.
@UseGuards( AdminJwtGuard, AdminRolesGuard )
@AdminRoles( AdminRole.SUPER_ADMIN ) // [확인 필요] 열람 권한 (기획서 5.4) — 우선 최고 관리자만
export class AdminAuditLogsController {
    constructor( private readonly auditService: AdminAuditService ) {}

    @Get()
    @ApiOperation( {
        summary: '감사 로그 전체 조회',
        description: '기간·관리자·행위·대상·결과로 걸러 최신순으로 반환한다. 개인정보 원문과 비밀번호는 기록되어 있지 않다.',
    } )
    list( @Query() query: AdminAuditLogListQuery ) {
        return this.auditService.list( query );
    }
}
