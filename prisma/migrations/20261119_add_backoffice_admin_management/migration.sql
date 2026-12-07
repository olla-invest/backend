-- 백오피스: 관리자 계정 관리 · 감사 로그 전체 조회

-- 1. 관리자 계정 관리 행위 (PostgreSQL 12+ 는 트랜잭션 안에서도 값 추가 가능)
ALTER TYPE "admin_audit_action_enum" ADD VALUE IF NOT EXISTS 'ADMIN_CREATE';
ALTER TYPE "admin_audit_action_enum" ADD VALUE IF NOT EXISTS 'ADMIN_UPDATE';
ALTER TYPE "admin_audit_action_enum" ADD VALUE IF NOT EXISTS 'ADMIN_PASSWORD_RESET';
ALTER TYPE "admin_audit_action_enum" ADD VALUE IF NOT EXISTS 'ADMIN_PASSWORD_CHANGE';

-- 2. 감사 대상이 회원이 아닌 관리자 계정일 때의 대상
ALTER TABLE "admin_audit_logs" ADD COLUMN "target_admin_id" UUID;
ALTER TABLE "admin_audit_logs"
    ADD CONSTRAINT "admin_audit_logs_target_admin_id_fkey"
    FOREIGN KEY ( "target_admin_id" ) REFERENCES "admins" ( "admin_id" ) ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "idx_audit_target_admin" ON "admin_audit_logs" ( "target_admin_id", "created_at" DESC );

-- 3. 전체 감사 로그를 최신순으로 페이지 조회
CREATE INDEX "idx_audit_created_at" ON "admin_audit_logs" ( "created_at" DESC );

-- 4. 비밀번호 변경·재설정 시 그 전에 발급된 관리자 토큰을 만료시키기 위한 기준 시각
ALTER TABLE "admins" ADD COLUMN "password_changed_at" TIMESTAMP(3);
