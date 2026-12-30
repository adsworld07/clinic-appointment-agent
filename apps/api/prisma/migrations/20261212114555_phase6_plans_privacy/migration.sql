-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "message_retention_days" INTEGER,
ADD COLUMN     "plan_id" UUID;

-- CreateTable
CREATE TABLE "plans" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price_monthly" DECIMAL(12,2) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "max_doctors" INTEGER,
    "max_team_members" INTEGER,
    "max_conversations_per_month" INTEGER,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "plans_code_key" ON "plans"("code");

-- AddForeignKey
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "tenants" ADD CONSTRAINT tenants_retention_chk CHECK (message_retention_days IS NULL OR message_retention_days BETWEEN 30 AND 3650);
ALTER TABLE "plans" ADD CONSTRAINT plans_limits_chk CHECK (
  price_monthly >= 0 AND coalesce(max_doctors, 1) >= 1 AND coalesce(max_team_members, 1) >= 1 AND coalesce(max_conversations_per_month, 1) >= 1
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clinic_app') THEN
    -- Plans are platform data, changed by platform admins only.
    REVOKE INSERT, UPDATE, DELETE ON "plans" FROM clinic_app;
  END IF;
END $$;
