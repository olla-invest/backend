import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { AdminRole } from '../../../../generated/prisma';

/** 영문·숫자·특수문자를 모두 포함한 8~64자 */
export const ADMIN_PASSWORD_PATTERN = /^(?=.*[A-Za-z])(?=.*\d)(?=.*[^A-Za-z0-9\s])\S{8,64}$/;
const ADMIN_PASSWORD_MESSAGE = '비밀번호는 영문·숫자·특수문자를 모두 포함해 8~64자로 입력해주세요.';

export class CreateAdminDto {
    @ApiProperty( { example: 'operator01', description: '로그인 ID (영문·숫자·._- 4~50자)' } )
    @IsString()
    @Matches( /^[A-Za-z0-9._-]{4,50}$/, { message: '로그인 ID는 영문·숫자·._- 로 4~50자여야 합니다.' } )
    loginId: string;

    @ApiProperty( { example: '홍길동', description: '관리자 이름' } )
    @IsString()
    @IsNotEmpty( { message: '이름을 입력해주세요.' } )
    @MaxLength( 50 )
    name: string;

    @ApiProperty( { enum: AdminRole, description: '역할' } )
    @IsEnum( AdminRole )
    role: AdminRole;

    @ApiProperty( { description: '초기 비밀번호' } )
    @IsString()
    @Matches( ADMIN_PASSWORD_PATTERN, { message: ADMIN_PASSWORD_MESSAGE } )
    password: string;
}

export class UpdateAdminDto {
    @ApiPropertyOptional( { description: '관리자 이름' } )
    @IsOptional()
    @IsString()
    @IsNotEmpty( { message: '이름을 입력해주세요.' } )
    @MaxLength( 50 )
    name?: string;

    @ApiPropertyOptional( { enum: AdminRole, description: '역할' } )
    @IsOptional()
    @IsEnum( AdminRole )
    role?: AdminRole;

    @ApiPropertyOptional( { description: '사용 여부 (false 면 즉시 로그인·세션 차단)' } )
    @IsOptional()
    @IsBoolean()
    isActive?: boolean;
}

export class ResetAdminPasswordDto {
    @ApiProperty( { description: '새 비밀번호' } )
    @IsString()
    @Matches( ADMIN_PASSWORD_PATTERN, { message: ADMIN_PASSWORD_MESSAGE } )
    password: string;
}

export class ChangeOwnPasswordDto {
    @ApiProperty( { description: '현재 비밀번호' } )
    @IsString()
    @IsNotEmpty( { message: '현재 비밀번호를 입력해주세요.' } )
    currentPassword: string;

    @ApiProperty( { description: '새 비밀번호' } )
    @IsString()
    @Matches( ADMIN_PASSWORD_PATTERN, { message: ADMIN_PASSWORD_MESSAGE } )
    newPassword: string;
}
