/**
 * 백오피스 CSV 공통 형식 (기획서 5.3)
 * - Excel 에서 한글이 깨지지 않도록 UTF-8 BOM 을 붙인다.
 * - =, +, -, @ 등으로 시작하는 셀은 수식으로 실행되지 않도록 앞에 ' 를 붙인다.
 */
export function toCsv( rows: Array<Array<string | number | null | undefined>> ): string {
    const body = rows
        .map( ( row ) => row.map( ( cell ) => `"${ escapeFormula( cell ).replace( /"/g, '""' ) }"` ).join( ',' ) )
        .join( '\r\n' );

    return `\uFEFF${ body }`;
}

function escapeFormula( cell: string | number | null | undefined ): string {
    if ( cell === null || cell === undefined ) {
        return '';
    }
    // 숫자 셀은 음수여도 그대로 둔다.
    if ( typeof cell === 'number' ) {
        return String( cell );
    }

    return /^[=+\-@\t\r]/.test( cell ) ? `'${ cell }` : cell;
}
