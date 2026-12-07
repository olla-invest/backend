import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AdminRole } from '../../../generated/prisma';
import { Public } from '../../common/auth/decorators/public.decorator';
import { AdminAccountsService } from './admin-accounts.service';
import { AdminJwtGuard } from './guards/admin-jwt.guard';
import { AdminRolesGuard } from './guards/admin-roles.guard';
import { AdminRoles } from './decorators/admin-roles.decorator';
import { AuthenticatedAdmin, CurrentAdmin } from './decorators/current-admin.decorator';
import { CreateAdminDto, ResetAdminPasswordDto, UpdateAdminDto } from './dto/admin-account.dto';

@ApiTags( '백오피스 - 관리자 계정 관리' )
@ApiBearerAuth( 'access-token' )
@Controller( 'admin/admins' )
@Public() // 전역 회원용 JwtAuthGuard 를 건너뛰고 관리자 전용 가드를 사용한다.
@UseGuards( AdminJwtGuard, AdminRolesGuard )
@AdminRoles( AdminRole.SUPER_ADMIN )
export class AdminAccountsController {
    constructor( private readonly adminAccountsService: AdminAccountsService ) {}

    @Get()
    @ApiOperation( { summary: '관리자 계정 목록', description: '최고 관리자만 조회할 수 있다.' } )
    list() {
        return this.adminAccountsService.list();
    }

    @Post()
    @ApiOperation( { summary: '관리자 계정 생성' } )
    create( @CurrentAdmin() admin: AuthenticatedAdmin, @Body() dto: CreateAdminDto, @Req() request: Request ) {
        return this.adminAccountsService.create( admin, dto, request );
    }

    @Patch( ':adminId' )
    @ApiOperation( { summary: '관리자 이름·역할·사용 여부 변경', description: '본인 계정의 역할과 사용 여부는 바꿀 수 없다. 사용 중지하면 다음 요청부터 차단된다.' } )
    update(
        @CurrentAdmin() admin: AuthenticatedAdmin,
        @Param( 'adminId', ParseUUIDPipe ) adminId: string,
        @Body() dto: UpdateAdminDto,
        @Req() request: Request,
    ) {
        return this.adminAccountsService.update( admin, adminId, dto, request );
    }

    @Post( ':adminId/password' )
    @HttpCode( HttpStatus.OK )
    @ApiOperation( { summary: '관리자 비밀번호 재설정', description: '대상 관리자의 기존 로그인 세션은 만료된다.' } )
    resetPassword(
        @CurrentAdmin() admin: AuthenticatedAdmin,
        @Param( 'adminId', ParseUUIDPipe ) adminId: string,
        @Body() dto: ResetAdminPasswordDto,
        @Req() request: Request,
    ) {
        return this.adminAccountsService.resetPassword( admin, adminId, dto, request );
    }
}
