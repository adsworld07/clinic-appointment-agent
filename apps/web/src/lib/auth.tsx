"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, getStoredTenant, refreshSession, setAccessToken, setSessionExpiredHandler, setStoredTenant } from "./api";
import type { Me, Membership } from "./types";

type Status = "loading" | "authenticated" | "anonymous";

interface AuthState {
  status: Status;
  user: Me | null;
  /** The clinic the user is working in right now (server re-checks membership on every request). */
  tenant: Membership | null;
  login: (email: string, password: string, code?: string) => Promise<Me>;
  logout: () => Promise<void>;
  reloadUser: () => Promise<Me | null>;
  selectTenant: (id: string) => void;
}

const AuthContext = createContext<AuthState | null>(null);

function pickTenant(user: Me): Membership | null {
  const stored = getStoredTenant();
  const found = user.memberships.find((m) => m.id === stored) ?? user.memberships[0] ?? null;
  setStoredTenant(found?.id ?? null);
  return found;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<Me | null>(null);
  const [tenant, setTenant] = useState<Membership | null>(null);

  const clear = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setTenant(null);
    setStatus("anonymous");
    queryClient.clear();
  }, [queryClient]);

  const apply = useCallback((me: Me) => {
    setUser(me);
    setTenant(pickTenant(me));
    setStatus("authenticated");
  }, []);

  const reloadUser = useCallback(async () => {
    try {
      const me = await api<Me>("/auth/me", { tenant: false });
      apply(me);
      return me;
    } catch {
      clear();
      return null;
    }
  }, [apply, clear]);

  // Restore the session on page load using the httpOnly refresh cookie.
  useEffect(() => {
    setSessionExpiredHandler(clear);
    let cancelled = false;
    (async () => {
      if (await refreshSession()) {
        if (!cancelled) await reloadUser();
      } else if (!cancelled) setStatus("anonymous");
    })();
    return () => {
      cancelled = true;
      setSessionExpiredHandler(null);
    };
  }, [clear, reloadUser]);

  const login = useCallback(
    async (email: string, password: string, code?: string) => {
      const res = await api<{ accessToken: string; user: Me }>("/auth/login", {
        method: "POST",
        body: code ? { email, password, code } : { email, password },
        tenant: false,
        credentials: true,
      });
      setAccessToken(res.accessToken);
      apply(res.user);
      return res.user;
    },
    [apply],
  );

  const logout = useCallback(async () => {
    await api("/auth/logout", { method: "POST", tenant: false, credentials: true }).catch(() => undefined);
    clear();
  }, [clear]);

  const selectTenant = useCallback(
    (id: string) => {
      if (!user) return;
      const m = user.memberships.find((x) => x.id === id);
      if (!m) return;
      setStoredTenant(id);
      setTenant(m);
      queryClient.clear();
    },
    [user, queryClient],
  );

  const value = useMemo(
    () => ({ status, user, tenant, login, logout, reloadUser, selectTenant }),
    [status, user, tenant, login, logout, reloadUser, selectTenant],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
