-- 회원 행동 이벤트 (백오피스 서비스 현황: 핵심 기능 도달 · 탐색 깊이 · 재방문)
CREATE TABLE "user_activities" (
    "activity_id" BIGSERIAL NOT NULL,
    "user_id" UUID NOT NULL,
    "session_id" VARCHAR(64) NOT NULL,
    "event_name" VARCHAR(30) NOT NULL,
    "screen" VARCHAR(40),
    "view_type" VARCHAR(20),
    "search_query" VARCHAR(100),
    "result_count" INTEGER,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_activities_pkey" PRIMARY KEY ( "activity_id" )
);
CREATE INDEX "idx_user_activity_occurred" ON "user_activities" ( "occurred_at" );
CREATE INDEX "idx_user_activity_user" ON "user_activities" ( "user_id", "occurred_at" );
CREATE INDEX "idx_user_activity_event" ON "user_activities" ( "event_name", "occurred_at" );
ALTER TABLE "user_activities"
    ADD CONSTRAINT "user_activities_user_id_fkey"
    FOREIGN KEY ( "user_id" ) REFERENCES "users" ( "user_id" ) ON DELETE RESTRICT ON UPDATE CASCADE;
