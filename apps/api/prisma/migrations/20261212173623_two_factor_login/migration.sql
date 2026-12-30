-- AlterTable
ALTER TABLE "users" ADD COLUMN     "recovery_codes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "totp_enabled_at" TIMESTAMPTZ(3),
ADD COLUMN     "totp_last_step" INTEGER,
ADD COLUMN     "totp_secret_enc" TEXT;

-- The clinic-scoped role may read only non-secret user columns (never password hashes,
-- authenticator secrets or recovery codes). Login and two-step checks use clinic_admin.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'clinic_app') THEN
    REVOKE SELECT ON "users" FROM clinic_app;
    GRANT SELECT ("id", "email", "name", "email_verified_at", "platform_role", "last_login_at", "created_at", "updated_at", "totp_enabled_at") ON "users" TO clinic_app;
  END IF;
END $$;
