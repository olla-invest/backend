import { AdminAuditAction } from '../../../generated/prisma';
import { buildAuditLogWhere, describeAuditLog, redactSearchKeyword } from './admin-audit.service';
import { describeExportScope } from './admin-users.service';

describe( 'describeAuditLog', () => {
    it( 'keeps the existing plan and status wording', () => {
        expect( describeAuditLog( AdminAuditAction.USER_PLAN_CHANGE, { planType: 'FREE' }, { planType: 'PRO' }, '이벤트' ) ).toBe(
            '플랜변경 (FREE) → (PRO)',
        );
        expect( describeAuditLog( AdminAuditAction.USER_UNMASK, null, null, 'CS 문의 대응' ) ).toBe(
            '개인정보 마스킹 해제 (사유 : CS 문의 대응)',
        );
    } );

    it( 'names the changed member fields without their values', () => {
        expect( describeAuditLog( AdminAuditAction.USER_PROFILE_UPDATE, null, { changedFields: [ 'email', 'phone' ] }, null ) ).toBe(
            '회원정보 수정 (이메일, 전화번호)',
        );
    } );

    it( 'describes admin account changes in Korean labels', () => {
        expect( describeAuditLog( AdminAuditAction.ADMIN_CREATE, null, { loginId: 'op', name: '홍길동', role: 'OPERATOR' }, null ) ).toBe(
            '관리자 계정 생성 (역할 : 운영자)',
        );
        expect(
            describeAuditLog(
                AdminAuditAction.ADMIN_UPDATE,
                { role: 'OPERATOR', isActive: true },
                { role: 'SUPER_ADMIN', isActive: false },
                null,
            ),
        ).toBe( '관리자 정보 변경 · 역할 (운영자) → (최고 관리자), 사용 여부 (사용) → (중지)' );
    } );
} );

describe( 'buildAuditLogWhere', () => {
    it( 'filters by KST day boundaries, admin, action and result', () => {
        expect(
            buildAuditLogWhere( {
                from: '2026-11-19',
                to: '2026-11-19',
                adminId: 'a0000000-0000-4000-8000-000000000001',
                action: AdminAuditAction.LOGIN,
                success: false,
            } ),
        ).toEqual( {
            createdAt: { gte: new Date( '2026-11-18T15:00:00.000Z' ), lte: new Date( '2026-11-19T14:59:59.999Z' ) },
            adminId: 'a0000000-0000-4000-8000-000000000001',
            action: AdminAuditAction.LOGIN,
            success: false,
        } );
    } );

    it( 'searches member and admin targets, and matches IDs exactly when given a UUID', () => {
        expect( buildAuditLogWhere( { target: 'ttaerin' } ).OR ).toHaveLength( 2 );

        const uuid = '6c7f3b3e-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
        expect( buildAuditLogWhere( { target: uuid } ).OR ).toEqual(
            expect.arrayContaining( [ { targetUserId: uuid }, { targetAdminId: uuid } ] ),
        );
    } );
} );

describe( 'search keywords in CSV audit scopes', () => {
    it( 'does not store the search keyword of a member export', () => {
        const scope = describeExportScope( 3, { search: '010-1234-5678', planType: 'PRO' as any, userIds: [ 'a', 'b' ] } );

        expect( scope ).not.toContain( '1234' );
        expect( scope ).toBe( '회원 목록 3건 / 조건: {"planType":"PRO","search":"(입력됨)","selectedUsers":2}' );
    } );

    it( 'hides keywords already stored by older exports', () => {
        expect( redactSearchKeyword( '회원 목록 1건 / 조건: {"search":"ttaerin92@gmail.com","includeDeleted":false}' ) ).toBe(
            '회원 목록 1건 / 조건: {"search":"(입력됨)","includeDeleted":false}',
        );
        // 300자에서 잘려 닫는 따옴표가 없는 경우도 가린다.
        expect( redactSearchKeyword( '회원 목록 1건 / 조건: {"search":"010-1234' ) ).toBe( '회원 목록 1건 / 조건: {"search":"(입력됨)"' );
    } );
} );
