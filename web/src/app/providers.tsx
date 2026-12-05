"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { apiRequest, refreshAccessToken, setAccessToken } from "@/lib/api";

interface AuthContextValue {
  ready: boolean;
  authenticated: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (input: { email: string; password: string; displayName: string; organizationName: string }) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AppProviders");
  return value;
}

function AuthProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);

  const signIn = useCallback(async (email: string, password: string) => {
    const result = await apiRequest<{ data: { accessToken: string } }>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }, false);
    setAccessToken(result.data.accessToken);
    setAuthenticated(true);
  }, []);

  const signUp = useCallback(async (input: { email: string; password: string; displayName: string; organizationName: string }) => {
    const result = await apiRequest<{ data: { accessToken: string } }>("/api/v1/auth/register", {
      method: "POST",
      body: JSON.stringify(input),
    }, false);
    setAccessToken(result.data.accessToken);
    setAuthenticated(true);
  }, []);

  const signOut = useCallback(async () => {
    try {
      await apiRequest("/api/v1/auth/logout", { method: "POST" }, false);
    } finally {
      setAccessToken(null);
      setAuthenticated(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    refreshAccessToken()
      .then((token) => {
        if (active) {
          setAccessToken(token);
          setAuthenticated(Boolean(token));
        }
      })
      .catch(() => {
        if (active) {
          setAccessToken(null);
          setAuthenticated(false);
        }
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const value = useMemo(() => ({ ready, authenticated, signIn, signUp, signOut }), [ready, authenticated, signIn, signUp, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
  }));
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  );
}
