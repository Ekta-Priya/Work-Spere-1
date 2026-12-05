import { z } from "zod";

export function getApiBaseUrl(): string {
  return process.env.NEXT_PUBLIC_API_BASE_URL
    ?? (process.env.NODE_ENV === "production" ? "" : "http://localhost:4000");
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

let accessToken: string | null = null;
let refreshInFlight: Promise<string | null> | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

async function rotateAccessToken(): Promise<string | null> {
  if (!refreshInFlight) {
    refreshInFlight = fetch(`${getApiBaseUrl()}/api/v1/auth/refresh`, {
      method: "POST",
      credentials: "include",
    })
      .then(async (response) => {
        if (response.status === 204 || !response.ok) return null;
        const body: unknown = await response.json();
        const parsed = z.object({ data: z.object({ accessToken: z.string() }) }).safeParse(body);
        return parsed.success ? parsed.data.data.accessToken : null;
      })
      .finally(() => {
        refreshInFlight = null;
      });
  }
  accessToken = await refreshInFlight;
  return accessToken;
}

export function refreshAccessToken(): Promise<string | null> {
  return rotateAccessToken();
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  retry = true,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  const response = await fetch(`${getApiBaseUrl()}${path}`, {
    ...options,
    headers,
    credentials: "include",
  });
  if (response.status === 401 && retry && !path.includes("/auth/")) {
    const refreshed = await rotateAccessToken();
    if (refreshed) return apiRequest<T>(path, options, false);
  }
  if (response.status === 204) return undefined as T;
  const body: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const parsedError = z.object({
      error: z.object({ code: z.string(), message: z.string() }),
    }).safeParse(body);
    throw new ApiError(
      response.status,
      parsedError.success ? parsedError.data.error.code : "REQUEST_FAILED",
      parsedError.success ? parsedError.data.error.message : "The request failed. Please try again.",
    );
  }
  return body as T;
}
