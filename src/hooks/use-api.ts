"use client";
import { currentUserId } from "@/lib/auth/current-user";

// Base API client — all hooks use this
const BASE = "/api/v1";

/** Identity header from the demo session (localStorage). Server routes that need
 *  the acting user (e.g. Comms Centre access control) read `x-user-id`. */
function userHeader(): Record<string, string> {
  if (typeof window === "undefined") return {};
  return { "x-user-id": currentUserId() };
}

/** The two refusals the server words for developers, in words for whoever is reading. */
const PLAIN_REFUSALS: Record<string, string> = {
  Unauthorized: "Cara couldn't confirm who you are. Try again, or sign in again.",
  Forbidden: "Your role doesn't include this. Ask your manager if you need it.",
};

export async function apiFetch<T = unknown>(
  path: string,
  options?: RequestInit
): Promise<T> {
  // Absolute app paths ("/api/cara/…", or an "/api/v1/…" constant) pass
  // through unprefixed, so every caller can route through this client — it is
  // the one place that throws on a non-2xx instead of parsing the error body
  // as if it were the result.
  const url = path.startsWith("/api/") ? path : `${BASE}${path}`;
  const res = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...userHeader(), ...(options?.headers ?? {}) },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Request failed" }));
    const said = err.userExplanation || err.error || `API error ${res.status}`;
    throw new Error(PLAIN_REFUSALS[said] ?? said);
  }
  return res.json();
}

export const api = {
  get: <T>(path: string) => apiFetch<T>(path),
  post: <T>(path: string, body: unknown) =>
    apiFetch<T>(path, { method: "POST", body: JSON.stringify(body) }),
  put: <T>(path: string, body: unknown) =>
    apiFetch<T>(path, { method: "PUT", body: JSON.stringify(body) }),
  patch: <T>(path: string, body: unknown) =>
    apiFetch<T>(path, { method: "PATCH", body: JSON.stringify(body) }),
  delete: <T>(path: string) =>
    apiFetch<T>(path, { method: "DELETE" }),
};
