-- CreateEnum
CREATE TYPE "KnowledgeCategory" AS ENUM ('FAQ', 'SERVICES', 'POLICY', 'INSURANCE', 'DIRECTIONS', 'OTHER');

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "pending_action" JSONB;

-- CreateTable
CREATE TABLE "ai_settings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "assistant_name" TEXT NOT NULL DEFAULT 'Clinic Assistant',
    "greeting" TEXT,
    "extra_instructions" TEXT,
    "emergency_number" TEXT NOT NULL DEFAULT '112',
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ai_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "category" "KnowledgeCategory" NOT NULL DEFAULT 'FAQ',
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "is_published" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "knowledge_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_usage_logs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "conversation_id" UUID,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL,
    "output_tokens" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_usage_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_settings_tenant_id_key" ON "ai_settings"("tenant_id");

-- CreateIndex
CREATE INDEX "knowledge_items_tenant_id_is_published_idx" ON "knowledge_items"("tenant_id", "is_published");

-- CreateIndex
CREATE INDEX "ai_usage_logs_tenant_id_created_at_idx" ON "ai_usage_logs"("tenant_id", "created_at");

-- AddForeignKey
ALTER TABLE "ai_settings" ADD CONSTRAINT "ai_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_items" ADD CONSTRAINT "knowledge_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ═════════════ Knowledge base search ═════════════
-- Full-text search (English) over title + content, kept up to date by Postgres itself.
ALTER TABLE "knowledge_items"
  ADD COLUMN search tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') || setweight(to_tsvector('english', coalesce(content, '')), 'B')
  ) STORED;
CREATE INDEX knowledge_items_search_idx ON "knowledge_items" USING gin (search);
ALTER TABLE "knowledge_items" ADD CONSTRAINT knowledge_items_len_chk CHECK (length(title) <= 200 AND length(content) <= 8000);
ALTER TABLE "ai_settings" ADD CONSTRAINT ai_settings_len_chk CHECK (length(coalesce(extra_instructions, '')) <= 2000 AND length(coalesce(greeting, '')) <= 500);

-- ═════════════ Row Level Security ═════════════
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_settings','knowledge_items','ai_usage_logs']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())', t);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'clinic_app') THEN
    REVOKE UPDATE, DELETE ON "ai_usage_logs" FROM clinic_app;
  END IF;
END $$;
