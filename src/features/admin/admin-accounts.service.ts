import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Request } from 'express';
import * as bcrypt from 'bcrypt';
import { Admin, AdminAuditAction, Prisma } from '../../../generated/prisma';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AdminAuditService } from './admin-audit.service';
import { AuthenticatedAdmin } from './decorators/current-admin.decorator';
import { ChangeOwnPasswordDto, CreateAdminDto, ResetAdminPasswordDto, UpdateAdminDto } from './dto/admin-account.dto';

const BCRYPT_ROUNDS = 10;

/**
 * 관리자 계정 관리 (최고 관리자 전용).
 *
 * - 본인 계정의 역할·사용 여부는 바꿀 수 없다. 최고 관리자만 이 기능을 쓰므로
 *   이 규칙만으로 사용 중인 최고 관리자가 항상 1명 이상 남는다.
 * - 계정은 삭제하지 않고 사용 중지한다 (감사 로그의 수행자로 남아 있어야 한다).
 * - 비밀번호를 바꾸면 그 전에 발급된 토큰은 다음 요청부터 거부된다 (AdminJwtStrategy).
 */
@Injectable()
export class AdminAccountsService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly auditService: AdminAuditService,
    ) {}

    async list() {
        const admins = await this.prisma.admin.findMany( {
            where: { deletedAt: null },
            orderBy: [ { isActive: 'desc' }, { createdAt: 'asc' } ],
        } );

        return { admins: admins.map( toAdminRow ) };
    }

    async create( actor: AuthenticatedAdmin, dto: CreateAdminDto, request: Request ) {
        const loginId = dto.loginId.trim();
        await this.assertLoginIdAvailable( loginId );

        const created = await this.prisma.admin.create( {
            data: {
                loginId,
                name: dto.name.trim(),
                role: dto.role,
                password: await bcrypt.hash( dto.password, BCRYPT_ROUNDS ),
                passwordChangedAt: new Date(),
            },
        } );

        await this.auditService.record( {
            adminId: actor.adminId,
            action: AdminAuditAction.ADMIN_CREATE,
            targetAdminId: created.adminId,
            after: { loginId: created.loginId, name: created.name, role: created.role },
            request,
        } );

        return toAdminRow( created );
    }

    async update( actor: AuthenticatedAdmin, adminId: string, dto: UpdateAdminDto, request: Request ) {
        const target = await this.findAdminOrThrow( adminId );
        const isSelf = target.adminId === actor.adminId;

        // 바뀐 항목만 저장하고 감사 로그에 변경 전·후로 남긴다.
        const before: Record<string, string | boolean> = {};
        const after: Record<string, string | boolean> = {};
        const data: Prisma.AdminUpdateInput = {};

        const name = dto.name?.trim();
        if ( name !== undefined && name !== target.name ) {
            before.name = target.name;
            after.name = name;
            data.name = name;
        }
        if ( dto.role !== undefined && dto.role !== target.role ) {
            if ( isSelf ) {
                throw new BadRequestException( '본인 계정의 역할은 바꿀 수 없습니다.' );
            }
            before.role = target.role;
            after.role = dto.role;
            data.role = dto.role;
        }
        if ( dto.isActive !== undefined && dto.isActive !== target.isActive ) {
            if ( isSelf ) {
                throw new BadRequestException( '본인 계정은 사용 중지할 수 없습니다.' );
            }
            before.isActive = target.isActive;
            after.isActive = dto.isActive;
            data.isActive = dto.isActive;
        }

        if ( Object.keys( after ).length === 0 ) {
            throw new BadRequestException( '변경된 내용이 없습니다.' );
        }

        const updated = await this.prisma.admin.update( { where: { adminId }, data } );

        await this.auditService.record( {
            adminId: actor.adminId,
            action: AdminAuditAction.ADMIN_UPDATE,
            targetAdminId: adminId,
            before,
            after,
            request,
        } );

        return toAdminRow( updated );
    }

    /** 다른 관리자의 비밀번호를 재설정한다. 본인 비밀번호는 현재 비밀번호를 확인하는 changeOwnPassword 로만 바꾼다. */
    async resetPassword( actor: AuthenticatedAdmin, adminId: string, dto: ResetAdminPasswordDto, request: Request ) {
        const target = await this.findAdminOrThrow( adminId );
        if ( target.adminId === actor.adminId ) {
            throw new BadRequestException( '본인 비밀번호는 \'내 비밀번호 변경\'에서 바꿔주세요.' );
        }

        await this.prisma.admin.update( {
            where: { adminId },
            data: {
                password: await bcrypt.hash( dto.password, BCRYPT_ROUNDS ),
                passwordChangedAt: new Date(),
            },
        } );

        // 비밀번호 원문은 감사 로그에 남기지 않는다.
        await this.auditService.record( {
            adminId: actor.adminId,
            action: AdminAuditAction.ADMIN_PASSWORD_RESET,
            targetAdminId: adminId,
            request,
        } );

        return { adminId, reset: true };
    }

    async changeOwnPassword( actor: AuthenticatedAdmin, dto: ChangeOwnPasswordDto, request: Request ) {
        const admin = await this.findAdminOrThrow( actor.adminId );

        if ( !( await bcrypt.compare( dto.currentPassword, admin.password ) ) ) {
            await this.auditService.record( {
                adminId: admin.adminId,
                action: AdminAuditAction.ADMIN_PASSWORD_CHANGE,
                targetAdminId: admin.adminId,
                success: false,
                failureCode: 'INVALID_CURRENT_PASSWORD',
                request,
            } );
            throw new BadRequestException( '현재 비밀번호가 올바르지 않습니다.' );
        }
        if ( dto.currentPassword === dto.newPassword ) {
            throw new BadRequestException( '새 비밀번호가 현재 비밀번호와 같습니다.' );
        }

        await this.prisma.admin.update( {
            where: { adminId: admin.adminId },
            data: {
                password: await bcrypt.hash( dto.newPassword, BCRYPT_ROUNDS ),
                passwordChangedAt: new Date(),
            },
        } );

        await this.auditService.record( {
            adminId: admin.adminId,
            action: AdminAuditAction.ADMIN_PASSWORD_CHANGE,
            targetAdminId: admin.adminId,
            request,
        } );

        // 기존 토큰은 만료되므로 화면에서 다시 로그인하게 한다.
        return { changed: true, reloginRequired: true };
    }

    private async findAdminOrThrow( adminId: string ): Promise<Admin> {
        const admin = await this.prisma.admin.findFirst( { where: { adminId, deletedAt: null } } );
        if ( !admin ) {
            throw new NotFoundException( '관리자 계정을 찾을 수 없습니다.' );
        }
        return admin;
    }

    /** (login_id, deleted_at) 유니크 인덱스는 deleted_at 이 NULL 이면 중복을 막지 못해 직접 확인한다. */
    private async assertLoginIdAvailable( loginId: string ) {
        const existing = await this.prisma.admin.findFirst( {
            where: { loginId: { equals: loginId, mode: 'insensitive' }, deletedAt: null },
            select: { adminId: true },
        } );
        if ( existing ) {
            throw new ConflictException( '이미 사용 중인 로그인 ID입니다.' );
        }
    }
}

function toAdminRow( admin: Admin ) {
    return {
        adminId: admin.adminId,
        loginId: admin.loginId,
        name: admin.name,
        role: admin.role,
        isActive: admin.isActive,
        lastLoginAt: admin.lastLoginAt,
        createdAt: admin.createdAt,
    };
}
