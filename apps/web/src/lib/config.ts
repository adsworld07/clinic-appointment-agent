/** Working product name. Change here once the brand is decided. */
export const APP_NAME = "ClinicDesk";
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
/** Shown on the privacy and terms pages. Set NEXT_PUBLIC_CONTACT_EMAIL at build time. */
export const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL ?? "";
/** Set NEXT_PUBLIC_LEGAL_REVIEWED=true once a lawyer has approved the privacy and terms pages; until then they show a draft notice. */
export const LEGAL_REVIEWED = process.env.NEXT_PUBLIC_LEGAL_REVIEWED === "true";
/** Set by scripts/demo.sh and docker-compose.yml: shows the demo login and a "Demo data" label. Never set it for real clinics. */
export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "true";
export const DEMO_LOGIN = { email: "demo@clinicdesk.example", password: "demo-clinic-2026" };
