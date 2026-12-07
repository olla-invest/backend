import * as bcrypt from 'bcrypt';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { AdminAuditAction, AdminRole } from '../../../generated/prisma';
import { AdminAccountsService } from './admin-accounts.service';
import { isIssuedBeforePasswordChange } from './strategies/admin-jwt.strategy';

const actor = { adminId: 'a0000000-0000-4000-8000-000000000001', loginId: 'root', name: '최고', role: AdminRole.SUPER_ADMIN };

const target = {
    adminId: 'a0000000-0000-4000-8000-000000000002',
    loginId: 'operator01',
    password: 'hashed',
    name: '홍길동',
    role: AdminRole.OPERATOR,
    isActive: true,
    lastLoginAt: null,
    passwordChangedAt: null,
    createdAt: new Date( '2026-11-01T00:00:00.000Z' ),
    updatedAt: new Date( '2026-11-01T00:00:00.000Z' ),
    deletedAt: null,
};

describe( 'AdminAccountsService', () => {
    const build = ( found: Record<string, unknown> | null = target ) => {
        const prisma = {
            admin: {
                findMany: jest.fn().mockResolvedValue( [ target ] ),
                findFirst: jest.fn().mockResolvedValue( found ),
                create: jest.fn().mockImplementation( ( { data } ) => ( { ...target, ...data, adminId: 'new-admin' } ) ),
                update: jest.fn().mockImplementation( ( { data } ) => ( { ...target, ...data } ) ),
            },
        };
        const audit = { record: jest.fn() };
        const service = new AdminAccountsService( prisma as any, audit as any );
        return { service, prisma, audit };
    };

    it( 'rejects a login ID that is already used, ignoring case', async () => {
        const { service, prisma } = build( { adminId: 'other' } );

        await expect(
            service.create( actor, { loginId: 'Operator01', name: '새 운영자', role: AdminRole.VIEWER, password: 'abcd1234!' }, {} as any ),
        ).rejects.toBeInstanceOf( ConflictException );
        expect( prisma.admin.findFirst.mock.calls[ 0 ][ 0 ].where.loginId ).toEqual( { equals: 'Operator01', mode: 'insensitive' } );
        expect( prisma.admin.create ).not.toHaveBeenCalled();
    } );

    it( 'creates an admin with a hashed password and records who created it', async () => {
        const { service, prisma, audit } = build( null );

        const created = await service.create(
            actor,
            { loginId: 'viewer01', name: ' 김조회 ', role: AdminRole.VIEWER, password: 'abcd1234!' },
            {} as any,
        );

        const data = prisma.admin.create.mock.calls[ 0 ][ 0 ].data;
        expect( data.name ).toBe( '김조회' );
        expect( await bcrypt.compare( 'abcd1234!', data.password ) ).toBe( true );
        expect( created ).not.toHaveProperty( 'password' );
        expect( audit.record ).toHaveBeenCalledWith( expect.objectContaining( {
            action: AdminAuditAction.ADMIN_CREATE,
            targetAdminId: 'new-admin',
            after: { loginId: 'viewer01', name: '김조회', role: AdminRole.VIEWER },
        } ) );
    } );

    it( 'stores and audits only the fields that changed', async () => {
        const { service, prisma, audit } = build();

        await service.update( actor, target.adminId, { name: '홍길동', role: AdminRole.VIEWER, isActive: false }, {} as any );

        expect( prisma.admin.update.mock.calls[ 0 ][ 0 ].data ).toEqual( { role: AdminRole.VIEWER, isActive: false } );
        expect( audit.record ).toHaveBeenCalledWith( expect.objectContaining( {
            action: AdminAuditAction.ADMIN_UPDATE,
            targetAdminId: target.adminId,
            before: { role: AdminRole.OPERATOR, isActive: true },
            after: { role: AdminRole.VIEWER, isActive: false },
        } ) );
    } );

    it( 'does not let an admin change their own role or deactivate themselves', async () => {
        const self = { ...target, adminId: actor.adminId, role: AdminRole.SUPER_ADMIN };

        await expect(
            build( self ).service.update( actor, actor.adminId, { role: AdminRole.OPERATOR }, {} as any ),
        ).rejects.toBeInstanceOf( BadRequestException );
        await expect(
            build( self ).service.update( actor, actor.adminId, { isActive: false }, {} as any ),
        ).rejects.toBeInstanceOf( BadRequestException );

        // 이름은 본인도 바꿀 수 있다.
        const { service, prisma } = build( self );
        await service.update( actor, actor.adminId, { name: '새 이름' }, {} as any );
        expect( prisma.admin.update.mock.calls[ 0 ][ 0 ].data ).toEqual( { name: '새 이름' } );
    } );

    it( 'rejects an update with nothing to change', async () => {
        const { service, prisma } = build();

        await expect( service.update( actor, target.adminId, { role: AdminRole.OPERATOR }, {} as any ) ).rejects.toBeInstanceOf(
            BadRequestException,
        );
        expect( prisma.admin.update ).not.toHaveBeenCalled();
    } );

    it( 'resets another admin password and moves the session cut-off forward', async () => {
        const { service, prisma, audit } = build();

        await service.resetPassword( actor, target.adminId, { password: 'newPass123!' }, {} as any );

        const data = prisma.admin.update.mock.calls[ 0 ][ 0 ].data;
        expect( await bcrypt.compare( 'newPass123!', data.password ) ).toBe( true );
        expect( data.passwordChangedAt ).toBeInstanceOf( Date );
        expect( audit.record.mock.calls[ 0 ][ 0 ] ).not.toHaveProperty( 'after' );
    } );

    it( 'sends an admin to the own-password flow instead of resetting their own password', async () => {
        const { service } = build( { ...target, adminId: actor.adminId } );

        await expect( service.resetPassword( actor, actor.adminId, { password: 'newPass123!' }, {} as any ) ).rejects.toBeInstanceOf(
            BadRequestException,
        );
    } );

    it( 'records a failed own-password change when the current password is wrong', async () => {
        const self = { ...target, adminId: actor.adminId, password: await bcrypt.hash( 'current1!', 4 ) };
        const { service, prisma, audit } = build( self );

        await expect(
            service.changeOwnPassword( actor, { currentPassword: 'wrong1!', newPassword: 'newPass123!' }, {} as any ),
        ).rejects.toBeInstanceOf( BadRequestException );
        expect( prisma.admin.update ).not.toHaveBeenCalled();
        expect( audit.record ).toHaveBeenCalledWith( expect.objectContaining( {
            action: AdminAuditAction.ADMIN_PASSWORD_CHANGE,
            success: false,
            failureCode: 'INVALID_CURRENT_PASSWORD',
        } ) );
    } );
} );

describe( 'isIssuedBeforePasswordChange', () => {
    const changedAt = new Date( '2026-11-19T03:00:00.700Z' );
    const seconds = Math.floor( changedAt.getTime() / 1000 );

    it( 'rejects tokens issued before the password change', () => {
        expect( isIssuedBeforePasswordChange( seconds - 1, changedAt ) ).toBe( true );
    } );

    it( 'accepts tokens issued in the same second or later', () => {
        expect( isIssuedBeforePasswordChange( seconds, changedAt ) ).toBe( false );
        expect( isIssuedBeforePasswordChange( seconds + 5, changedAt ) ).toBe( false );
    } );

    it( 'accepts every token when the password was never changed', () => {
        expect( isIssuedBeforePasswordChange( 1, null ) ).toBe( false );
    } );
} );
