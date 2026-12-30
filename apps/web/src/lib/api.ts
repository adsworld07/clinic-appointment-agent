import { API_URL } from "./config";

/**
 * Thin fetch wrapper for the API.
 * - The access token lives only in memory (never localStorage), so injected scripts can't steal it from storage.
 * - The refresh token is an httpOnly cookie the browser sends to /auth/* automatically.
 * - On a 401 the client refreshes once (shared across concurrent calls) and retries.
 */

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

let accessToken: string | null = null;
let refreshInFlight: Promise<boolean> | null = null;
let onSessionExpired: (() => void) | null = null;

export const setAccessToken = (t: string | null) => {
  accessToken = t;
};
export const setSessionExpiredHandler = (fn: (() => void) | null) => {
  onSessionExpired = fn;
};

const TENANT_KEY = "clinic.currentTenant";
export const getStoredTenant = () => (typeof window === "undefined" ? null : window.localStorage.getItem(TENANT_KEY));
export const setStoredTenant = (id: string | null) => {
  if (id) window.localStorage.setItem(TENANT_KEY, id);
  else window.localStorage.removeItem(TENANT_KEY);
};

function messageFrom(body: unknown, status: number): { message: string; code?: string } {
  if (body && typeof body === "object") {
    const b = body as { message?: unknown; code?: string };
    if (typeof b.message === "string") return { message: b.message, code: b.code };
    if (Array.isArray(b.message)) {
      const first = b.message[0] as unknown;
      if (typeof first === "string") return { message: first };
      if (first && typeof first === "object" && "message" in first) return { message: String((first as { message: unknown }).message) };
    }
  }
  if (status === 429) return { message: "Too many attempts. Please wait a minute and try again." };
  if (status >= 500) return { message: "Something went wrong on our side. Please try again." };
  return { message: "Request failed" };
}

/** Exchanges the refresh cookie for a new access token. Returns false if there is no valid session. */
export function refreshSession(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    try {
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: { "X-Requested-With": "fetch" },
      });
      if (!res.ok) {
        accessToken = null;
        return false;
      }
      accessToken = ((await res.json()) as { accessToken: string }).accessToken;
      return true;
    } catch {
      return false;
    } finally {
      setTimeout(() => (refreshInFlight = null), 0);
    }
  })();
  return refreshInFlight;
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  /** Send the current clinic header (default true). */
  tenant?: boolean | string;
  /** Include cookies (auth endpoints). */
  credentials?: boolean;
}

export async function api<T = unknown>(path: string, opts: RequestOptions = {}, retried = false): Promise<T> {
  const headers: Record<string, string> = { "X-Requested-With": "fetch" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const tenantId = typeof opts.tenant === "string" ? opts.tenant : opts.tenant === false ? null : getStoredTenant();
  if (tenantId) headers["X-Tenant-Id"] = tenantId;

  const res = await fetch(`${API_URL}${path}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    credentials: opts.credentials ? "include" : "omit",
  });

  if (res.status === 401 && !retried && !path.startsWith("/auth/login")) {
    if (await refreshSession()) return api<T>(path, opts, true);
    onSessionExpired?.();
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const { message, code } = messageFrom(body, res.status);
    throw new ApiError(res.status, message, code);
  }
  return body as T;
}

/** Fetches a file (e.g. a patient's photo) with the session, as a blob URL. Revoke it when done. */
export async function fetchBlobUrl(path: string, retried = false): Promise<string> {
  const headers: Record<string, string> = { "X-Requested-With": "fetch" };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const tenantId = getStoredTenant();
  if (tenantId) headers["X-Tenant-Id"] = tenantId;
  const res = await fetch(`${API_URL}${path}`, { headers, credentials: "omit" });
  if (res.status === 401 && !retried && (await refreshSession())) return fetchBlobUrl(path, true);
  if (!res.ok) {
    const { message, code } = messageFrom(await res.json().catch(() => null), res.status);
    throw new ApiError(res.status, message, code);
  }
  return URL.createObjectURL(await res.blob());
}

/** Fetches a JSON export from the API and saves it as a file. */
export async function downloadJson(path: string, filename: string) {
  const data = await api<unknown>(path);
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
