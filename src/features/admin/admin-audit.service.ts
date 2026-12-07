import { Injectable, Logger } from '@nestjs/common';
import { Request } from 'express';
import { Prisma, AdminAuditAction, AdminRole } from '../../../generated/prisma';
import { PrismaService } from '../../common/prisma/prisma.service';
import { extractClientInfo } from './utils/client-info.util';
import { buildKstDateRange } from './utils/kst-date.util';
import { AdminAuditLogListQuery } from './dto/admin-audit-log-list.query';

export interface RecordAuditParams {
    adminId: string;
    action: AdminAuditAction;
    targetUserId?: string | null;
    targetAdminId?: string | null;
    targetScope?: string | null;
    before?: Prisma.InputJsonValue | null;
    after?: Prisma.InputJsonValue | null;
    reason?: string | null;
    success?: boolean;
    failureCode?: string | null;
    request?: Request;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 운영 감사 로그 (기획서 5.4)
 *
 * 개인정보 원문과 비밀번호·재설정 토큰은 절대 기록하지 않는다.
 * 기록 실패가 본 작업을 실패시키지 않도록 예외는 삼킨 뒤 로그만 남긴다.
 */
@Injectable()
export class AdminAuditService {
    private readonly logger = new Logger( AdminAuditService.name );

    constructor( private readonly prisma: PrismaService ) {}

    async record( params: RecordAuditParams ): Promise<void> {
        const client = params.request ? extractClientInfo( params.request ) : null;

        try {
            await this.prisma.adminAuditLog.create( {
                data: {
                    adminId: params.adminId,
                    action: params.action,
                    targetUserId: params.targetUserId ?? null,
                    targetAdminId: params.targetAdminId ?? null,
                    targetScope: params.targetScope ?? null,
                    beforeValue: params.before ?? Prisma.DbNull,
                    afterValue: params.after ?? Prisma.DbNull,
                    reason: params.reason ?? null,
                    success: params.success ?? true,
                    failureCode: params.failureCode ?? null,
                    ipAddress: client?.ipAddress ?? null,
                    userAgent: client?.userAgent ?? null,
                },
            } );
        } catch ( error ) {
            this.logger.error(
                `감사 로그 기록 실패 (action=${ params.action }, admin=${ params.adminId })`,
                error instanceof Error ? error.stack : String( error ),
            );
        }
    }

    /** 회원 상세 화면에 노출할 감사 로그를 최신순으로 조회한다. */
    async findByTargetUser( userId: string, limit = 20 ) {
        const logs = await this.prisma.adminAuditLog.findMany( {
            where: { targetUserId: userId },
            orderBy: { createdAt: 'desc' },
            take: limit,
            include: { admin: { select: { loginId: true, name: true } } },
        } );

        return logs.map( ( log ) => ( {
            logId: log.logId,
            createdAt: log.createdAt,
            adminLoginId: log.admin.loginId,
            adminName: log.admin.name,
            action: log.action,
            description: describeAuditLog( log.action, log.beforeValue, log.afterValue, log.reason ),
            reason: log.reason,
            success: log.success,
        } ) );
    }

    /** 감사 로그 전체 조회 (기간·관리자·행위·대상·결과 조건, 최신순 페이지). */
    async list( query: AdminAuditLogListQuery ) {
        const page = query.page ?? 1;
        const pageSize = query.pageSize ?? 20;
        const where = buildAuditLogWhere( query );

        const [ totalCount, logs ] = await Promise.all( [
            this.prisma.adminAuditLog.count( { where } ),
            this.prisma.adminAuditLog.findMany( {
                where,
                orderBy: [ { createdAt: 'desc' }, { logId: 'desc' } ],
                skip: ( page - 1 ) * pageSize,
                take: pageSize,
                include: {
                    admin: { select: { adminId: true, loginId: true, name: true } },
                    targetUser: { select: { userId: true, username: true } },
                    targetAdmin: { select: { adminId: true, loginId: true, name: true } },
                },
            } ),
        ] );

        return {
            logs: logs.map( ( log ) => ( {
                logId: log.logId,
                createdAt: log.createdAt,
                action: log.action,
                actionLabel: AUDIT_ACTION_LABELS[ log.action ] ?? log.action,
                description: describeAuditLog( log.action, log.beforeValue, log.afterValue, log.reason ),
                admin: log.admin,
                target: describeTarget( log ),
                reason: log.reason,
                success: log.success,
                failureCode: log.failureCode,
                ipAddress: log.ipAddress,
            } ) ),
            page,
            pageSize,
            totalCount,
            totalPages: Math.max( 1, Math.ceil( totalCount / pageSize ) ),
        };
    }
}

export function buildAuditLogWhere( query: AdminAuditLogListQuery ): Prisma.AdminAuditLogWhereInput {
    const where: Prisma.AdminAuditLogWhereInput = {};

    const createdAt = buildKstDateRange( query.from, query.to );
    if ( createdAt ) {
        where.createdAt = createdAt;
    }
    if ( query.adminId ) {
        where.adminId = query.adminId;
    }
    if ( query.action ) {
        where.action = query.action;
    }
    if ( query.success !== undefined ) {
        where.success = query.success;
    }

    // 대상 검색: 회원 ID(username)·관리자 로그인 ID 부분 일치, UUID 면 회원·관리자 식별자 일치
    const keyword = query.target?.trim();
    if ( keyword ) {
        where.OR = [
            { targetUser: { username: { contains: keyword, mode: 'insensitive' } } },
            { targetAdmin: { loginId: { contains: keyword, mode: 'insensitive' } } },
            ...( UUID_PATTERN.test( keyword ) ? [ { targetUserId: keyword }, { targetAdminId: keyword } ] : [] ),
        ];
    }

    return where;
}

type AuditTarget =
    | { type: 'user'; userId: string; username: string }
    | { type: 'admin'; adminId: string; loginId: string; name: string }
    | { type: 'scope'; label: string }
    | null;

function describeTarget( log: {
    targetUser: { userId: string; username: string } | null;
    targetAdmin: { adminId: string; loginId: string; name: string } | null;
    targetScope: string | null;
} ): AuditTarget {
    if ( log.targetUser ) {
        return { type: 'user', ...log.targetUser };
    }
    if ( log.targetAdmin ) {
        return { type: 'admin', ...log.targetAdmin };
    }
    if ( log.targetScope ) {
        return { type: 'scope', label: redactSearchKeyword( log.targetScope ) };
    }

    return null;
}

/** 예전 CSV 감사 로그는 조건 JSON 에 검색어 원문이 들어 있어 화면에 보이기 전에 가린다. */
export function redactSearchKeyword( scope: string ): string {
    return scope.replace( /"search":"(?:[^"\\]|\\.)*"?/g, '"search":"(입력됨)"' );
}

export const AUDIT_ACTION_LABELS: Record<AdminAuditAction, string> = {
    LOGIN: '관리자 로그인',
    USER_DETAIL_VIEW: '회원 상세 조회',
    USER_LIST_EXPORT: '회원 목록 CSV 다운로드',
    USER_UNMASK: '개인정보 마스킹 해제',
    USER_PLAN_CHANGE: '플랜변경',
    USER_STATUS_CHANGE: '상태변경',
    USER_PASSWORD_RESET: '비밀번호 초기화',
    USER_PROFILE_UPDATE: '회원정보 수정',
    DASHBOARD_EXPORT: '서비스 현황 CSV 다운로드',
    ADMIN_CREATE: '관리자 계정 생성',
    ADMIN_UPDATE: '관리자 정보 변경',
    ADMIN_PASSWORD_RESET: '관리자 비밀번호 재설정',
    ADMIN_PASSWORD_CHANGE: '본인 비밀번호 변경',
};

export const ADMIN_ROLE_LABELS: Record<AdminRole, string> = {
    SUPER_ADMIN: '최고 관리자',
    OPERATOR: '운영자',
    VIEWER: '조회 전용',
};

const PROFILE_FIELD_LABELS: Record<string, string> = {
    name: '이름',
    email: '이메일',
    phone: '전화번호',
};

const ADMIN_FIELD_LABELS: Record<string, string> = {
    name: '이름',
    role: '역할',
    isActive: '사용 여부',
};

/**
 * 감사 로그 표기 문구 (기획서 8.6)
 * - 개인정보 마스킹 해제 (사유 : CS 문의 대응)
 * - 플랜변경 (변경 전 플랜) → (변경 후 플랜)
 * - 상태변경 (변경 전 상태) → (변경 후 상태)
 * - 비밀번호 초기화 (사유: ...)
 * - 관리자 정보 변경 · 역할 (운영자) → (최고 관리자)
 */
export function describeAuditLog(
    action: AdminAuditAction,
    before: Prisma.JsonValue | null,
    after: Prisma.JsonValue | null,
    reason: string | null,
): string {
    const label = AUDIT_ACTION_LABELS[ action ] ?? action;

    if ( action === AdminAuditAction.USER_PLAN_CHANGE || action === AdminAuditAction.USER_STATUS_CHANGE ) {
        const from = readValue( before );
        const to = readValue( after );
        if ( from && to ) {
            return `${ label } (${ from }) → (${ to })`;
        }
    }

    if ( action === AdminAuditAction.USER_PROFILE_UPDATE ) {
        const fields = asRecord( after )?.changedFields;
        if ( Array.isArray( fields ) && fields.length > 0 ) {
            return `${ label } (${ fields.map( ( field ) => PROFILE_FIELD_LABELS[ String( field ) ] ?? String( field ) ).join( ', ' ) })`;
        }
    }

    if ( action === AdminAuditAction.ADMIN_CREATE ) {
        const role = asRecord( after )?.role;
        if ( typeof role === 'string' ) {
            return `${ label } (역할 : ${ ADMIN_ROLE_LABELS[ role as AdminRole ] ?? role })`;
        }
    }

    if ( action === AdminAuditAction.ADMIN_UPDATE ) {
        const from = asRecord( before ) ?? {};
        const to = asRecord( after ) ?? {};
        const changes = Object.keys( to ).map(
            ( key ) => `${ ADMIN_FIELD_LABELS[ key ] ?? key } (${ formatAdminField( key, from[ key ] ) }) → (${ formatAdminField( key, to[ key ] ) })`,
        );
        if ( changes.length > 0 ) {
            return `${ label } · ${ changes.join( ', ' ) }`;
        }
    }

    if ( reason ) {
        return `${ label } (사유 : ${ reason })`;
    }

    return label;
}

function formatAdminField( key: string, value: unknown ): string {
    if ( value === undefined || value === null ) {
        return '-';
    }
    if ( key === 'role' ) {
        return ADMIN_ROLE_LABELS[ value as AdminRole ] ?? String( value );
    }
    if ( key === 'isActive' ) {
        return value ? '사용' : '중지';
    }

    return String( value );
}

function asRecord( value: Prisma.JsonValue | null ): Record<string, unknown> | null {
    return value !== null && typeof value === 'object' && !Array.isArray( value ) ? ( value as Record<string, unknown> ) : null;
}

function readValue( value: Prisma.JsonValue | null ): string | null {
    if ( value === null || value === undefined ) {
        return null;
    }
    if ( typeof value === 'string' ) {
        return value;
    }
    if ( typeof value === 'object' && !Array.isArray( value ) ) {
        const record = value as Record<string, unknown>;
        const first = record.planType ?? record.status ?? Object.values( record )[ 0 ];
        return first === undefined || first === null ? null : String( first );
    }

    return String( value );
}
