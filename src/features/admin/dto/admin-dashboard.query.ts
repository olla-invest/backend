import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional } from 'class-validator';

export class AdminDashboardQuery {
    @ApiPropertyOptional( { description: '시작일 (yyyy-mm-dd, KST). 미지정 시 종료일 포함 최근 30일', example: '2026-10-21' } )
    @IsOptional()
    @IsISO8601()
    from?: string;

    @ApiPropertyOptional( { description: '종료일 (yyyy-mm-dd, KST, 해당일 포함). 미지정 시 오늘', example: '2026-11-19' } )
    @IsOptional()
    @IsISO8601()
    to?: string;
}
