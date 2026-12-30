
-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationKind" ADD VALUE 'FOLLOW_UP';
ALTER TYPE "NotificationKind" ADD VALUE 'NO_SHOW';
ALTER TYPE "NotificationKind" ADD VALUE 'FEEDBACK';
ALTER TYPE "NotificationKind" ADD VALUE 'DOCTOR_UNAVAILABLE';

-- DropIndex
DROP INDEX "patients_tenant_id_phone_key";

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "feedback_link" TEXT,
ADD COLUMN     "feedback_message" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "follow_up_message" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "no_show_message" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "tenant_users" ADD COLUMN     "handover_alerts" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "contact_id" UUID,
ADD COLUMN     "member_key" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "relation" TEXT;

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "follow_up_on" DATE;

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "alerted_at" TIMESTAMPTZ(3),
ADD COLUMN     "handed_over_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "review_note" TEXT,
ADD COLUMN     "review_verdict" TEXT,
ADD COLUMN     "reviewed_at" TIMESTAMPTZ(3),
ADD COLUMN     "reviewed_by_user_id" UUID;

-- AlterTable
ALTER TABLE "ai_settings" ADD COLUMN     "auto_handback_minutes" INTEGER NOT NULL DEFAULT 240,
ADD COLUMN     "notice" TEXT,
ADD COLUMN     "notice_until" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "handover_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "handover_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "handover_events_tenant_id_created_at_idx" ON "handover_events"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "patients_tenant_id_contact_id_idx" ON "patients"("tenant_id", "contact_id");

-- CreateIndex
CREATE UNIQUE INDEX "patients_tenant_id_phone_member_key_key" ON "patients"("tenant_id", "phone", "member_key");

-- CreateIndex
CREATE INDEX "messages_tenant_id_review_verdict_idx" ON "messages"("tenant_id", "review_verdict");

-- AddForeignKey
ALTER TABLE "patients" ADD CONSTRAINT "patients_tenant_id_contact_id_fkey" FOREIGN KEY ("tenant_id", "contact_id") REFERENCES "patients"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "handover_events" ADD CONSTRAINT "handover_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "handover_events" ADD CONSTRAINT "handover_events_tenant_id_conversation_id_fkey" FOREIGN KEY ("tenant_id", "conversation_id") REFERENCES "conversations"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ═════════════ Row Level Security ═════════════
ALTER TABLE "handover_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "handover_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "handover_events" USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());
