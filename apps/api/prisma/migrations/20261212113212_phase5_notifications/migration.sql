-- CreateEnum
CREATE TYPE "NotificationKind" AS ENUM ('REMINDER_24H', 'REMINDER_2H', 'CONFIRMED', 'RESCHEDULED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('SENT', 'SKIPPED', 'FAILED');

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "notify_on_changes" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "reminder_24h" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "reminder_2h" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "wa_templates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "meta_template_id" TEXT,
    "reason" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointment_notifications" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "kind" "NotificationKind" NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "NotificationStatus" NOT NULL,
    "detail" TEXT,
    "message_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointment_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_cards" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "unit_price" DECIMAL(14,6) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rate_cards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "wa_templates_meta_template_id_idx" ON "wa_templates"("meta_template_id");

-- CreateIndex
CREATE UNIQUE INDEX "wa_templates_tenant_id_name_language_key" ON "wa_templates"("tenant_id", "name", "language");

-- CreateIndex
CREATE INDEX "appointment_notifications_tenant_id_created_at_idx" ON "appointment_notifications"("tenant_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "appointment_notifications_appointment_id_kind_starts_at_key" ON "appointment_notifications"("appointment_id", "kind", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "rate_cards_key_key" ON "rate_cards"("key");

-- AddForeignKey
ALTER TABLE "wa_templates" ADD CONSTRAINT "wa_templates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_notifications" ADD CONSTRAINT "appointment_notifications_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ═════════════ Row Level Security ═════════════
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_templates','appointment_notifications']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())', t);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clinic_app') THEN
    -- The notification log is an audit trail; the price list is edited by platform admins only.
    REVOKE DELETE ON "appointment_notifications" FROM clinic_app;
    REVOKE INSERT, UPDATE, DELETE ON "rate_cards" FROM clinic_app;
  END IF;
END $$;
