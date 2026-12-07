import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { AdminAuditAction } from '../../../../generated/prisma';

const toBoolean = ( { value }: { value: unknown } ) => {
    if ( value === true || value === 'true' ) return true;
    if ( value === false || value === 'false' ) return false;
    return value;
};

export class AdminAuditLogListQuery {
    @ApiPropertyOptional( { description: '시작일 (yyyy-mm-dd, KST)', example: '2026-11-01' } )
    @IsOptional()
    @IsISO8601()
    from?: string;

    @ApiPropertyOptional( { description: '종료일 (yyyy-mm-dd, KST, 해당일 포함)', example: '2026-11-19' } )
    @IsOptional()
    @IsISO8601()
    to?: string;

    @ApiPropertyOptional( { description: '수행한 관리자 ID' } )
    @IsOptional()
    @IsUUID()
    adminId?: string;

    @ApiPropertyOptional( { description: '행위 유형', enum: AdminAuditAction } )
    @IsOptional()
    @IsEnum( AdminAuditAction )
    action?: AdminAuditAction;

    @ApiPropertyOptional( { description: '대상 회원 ID(username)·관리자 로그인 ID 부분 일치 또는 UUID' } )
    @IsOptional()
    @IsString()
    @MaxLength( 100 )
    target?: string;

    @ApiPropertyOptional( { description: '결과 (true = 성공, false = 실패)' } )
    @IsOptional()
    @Transform( toBoolean )
    @IsBoolean()
    success?: boolean;

    @ApiPropertyOptional( { default: 1 } )
    @IsOptional()
    @Type( () => Number )
    @IsInt()
    @Min( 1 )
    page?: number;

    @ApiPropertyOptional( { default: 20, maximum: 100 } )
    @IsOptional()
    @Type( () => Number )
    @IsInt()
    @Min( 1 )
    @Max( 100 )
    pageSize?: number;
}
