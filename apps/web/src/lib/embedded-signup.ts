/**
 * Meta Embedded Signup (v4) in the browser. Every outcome ends in exactly one result or one clear error,
 * so the connect button can never stay "loading" forever.
 *
 * Meta's flow (developers.facebook.com, "Embedded Signup implementation"):
 * - FB.login(...) opens the popup; its callback receives a one-time `code` when the clinic clicks Finish,
 *   and no code if the popup is closed early.
 * - The popup also posts window messages `{ type: "WA_EMBEDDED_SIGNUP", event, data }`:
 *   FINISH (data: phone_number_id, waba_id, business_id), CANCEL (data: current_step),
 *   ERROR (data: error_message, error_code, session_id), and FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING
 *   (data: waba_id only; numbers on the WhatsApp Business app, which we don't support yet).
 */

export interface SignupConfig {
  appId: string;
  configId: string;
  graphVersion: string;
}
export interface SignupResult {
  code: string;
  wabaId: string;
  phoneNumberId: string;
  businessId?: string;
}

type FBLogin = (cb: (r: { authResponse?: { code?: string } | null }) => void, o: Record<string, unknown>) => void;
declare global {
  interface Window {
    FB?: { init: (o: Record<string, unknown>) => void; login: FBLogin };
    fbAsyncInit?: () => void;
  }
}

/** How long to wait for the account details after the popup returns a code. */
export const DETAILS_WAIT_MS = 30_000;
/** Absolute limit for the whole popup session. */
export const SESSION_LIMIT_MS = 20 * 60_000;
const SDK_LOAD_LIMIT_MS = 20_000;

/** The popup's messages come from Facebook (www., web., business. …) over HTTPS. */
export const isFacebookOrigin = (origin: string) => /^https:\/\/([a-z0-9-]+\.)*facebook\.com$/.test(origin);

const STEP_HINTS: Record<string, string> = {
  PHONE_NUMBER_SETUP: "while adding the phone number",
  PHONE_NUMBER_VERIFICATION: "while verifying the phone number",
  WABA_SETUP: "while setting up the WhatsApp Business account",
  BUSINESS_ACCOUNT_SELECTION: "while choosing the business",
};

export class SignupError extends Error {}

/** Loads Meta's JavaScript SDK once (only when the clinic chooses to connect). */
export function loadFacebookSdk(cfg: SignupConfig): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.FB) return resolve();
    const timer = window.setTimeout(() => reject(new SignupError("Facebook didn’t load. Check your internet connection or ad blocker, then try again.")), SDK_LOAD_LIMIT_MS);
    window.fbAsyncInit = () => {
      window.clearTimeout(timer);
      window.FB!.init({ appId: cfg.appId, autoLogAppEvents: true, xfbml: false, version: cfg.graphVersion });
      resolve();
    };
    const s = document.createElement("script");
    s.src = "https://connect.facebook.net/en_US/sdk.js";
    s.async = true;
    s.defer = true;
    s.crossOrigin = "anonymous";
    s.onerror = () => {
      window.clearTimeout(timer);
      reject(new SignupError("Could not load Facebook. Check your internet connection or ad blocker, then try again."));
    };
    document.body.appendChild(s);
  });
}

export function runEmbeddedSignup(cfg: SignupConfig): Promise<SignupResult> {
  return new Promise((resolve, reject) => {
    let code: string | null = null;
    let ids: Record<string, string> | null = null;
    let settled = false;
    let detailsTimer: number | undefined;

    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(sessionTimer);
      window.clearTimeout(detailsTimer);
    };
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new SignupError(message));
    };
    const tryFinish = () => {
      if (settled || !code || !ids) return;
      if (!ids.waba_id || !ids.phone_number_id) {
        return fail("Meta didn’t return a phone number for this connection. Open the setup again and make sure you add and verify a phone number before clicking Finish.");
      }
      settled = true;
      cleanup();
      resolve({ code, wabaId: ids.waba_id, phoneNumberId: ids.phone_number_id, businessId: ids.business_id || undefined });
    };

    const onMessage = (event: MessageEvent) => {
      if (!isFacebookOrigin(event.origin)) return;
      let data: { type?: string; event?: string; data?: Record<string, string> };
      try {
        data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      } catch {
        return; // not a signup message
      }
      if (!data || data.type !== "WA_EMBEDDED_SIGNUP") return;
      const d = data.data ?? {};
      switch (data.event) {
        case "FINISH":
          ids = d;
          return tryFinish();
        case "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING":
          return fail(
            "This number is used in the WhatsApp Business app on a phone. ClinicDesk can’t connect numbers that stay on the app yet. Use a number that isn’t on the WhatsApp Business app, or contact us.",
          );
        case "CANCEL": {
          const where = d.current_step ? (STEP_HINTS[d.current_step] ?? `at step “${d.current_step}”`) : "";
          return fail(`The WhatsApp setup was closed ${where ? `${where} ` : ""}before it finished. Nothing was connected; you can try again.`);
        }
        case "ERROR": {
          const ref = [d.error_code ? `code ${d.error_code}` : "", d.session_id ? `reference ${d.session_id}` : ""].filter(Boolean).join(", ");
          return fail(`Meta reported a problem during setup: ${d.error_message || "unknown error"}${ref ? ` (${ref})` : ""}. Try again, or contact us with this message.`);
        }
        default:
          return; // other events (progress updates, future additions) are ignored
      }
    };

    const sessionTimer = window.setTimeout(() => fail("The WhatsApp setup took too long and was stopped. Nothing was connected; please try again."), SESSION_LIMIT_MS);
    window.addEventListener("message", onMessage);

    try {
      window.FB!.login(
        (r) => {
          if (settled) return;
          if (r?.authResponse?.code) {
            code = r.authResponse.code;
            tryFinish();
            // The account details normally arrive just before the code; don't wait forever if they never do.
            if (!settled) detailsTimer = window.setTimeout(() => fail("Meta didn’t send the account details for this connection. Nothing was connected; please try again."), DETAILS_WAIT_MS);
          } else {
            fail("The WhatsApp setup was closed before it finished. Nothing was connected; you can try again.");
          }
        },
        { config_id: cfg.configId, response_type: "code", override_default_response_type: true, extras: { setup: {} } },
      );
    } catch (e) {
      fail(`Could not open the WhatsApp setup: ${(e as Error).message}`);
    }
  });
}
