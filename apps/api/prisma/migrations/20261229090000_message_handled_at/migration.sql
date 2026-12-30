-- When a patient's message was answered or passed to staff. NULL = still waiting for the assistant.
-- Adding the column with a default marks every existing message as handled without an UPDATE (row-level
-- security is forced on this table, so an UPDATE without a clinic would change nothing).
ALTER TABLE "messages" ADD COLUMN "handled_at" TIMESTAMPTZ(3) DEFAULT now();
ALTER TABLE "messages" ALTER COLUMN "handled_at" DROP DEFAULT;
