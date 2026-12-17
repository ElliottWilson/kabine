import { t } from "@lingui/core/macro";
import type { ApiErrorBody } from "../shared/types";
import { loadClub } from "./club";
import { currentLocale } from "./i18n";
import { noteNetworkError, noteResponse } from "./offline";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** The answer of the API when it is a success; anything else is thrown as ApiError. */
async function send(method: Method, path: string, body?: unknown): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      // FormData sets the content type (multipart with boundary) itself
      headers: {
        // Language of the app, for server texts when the account has none set
        "x-kabine-locale": currentLocale(),
        ...(body instanceof FormData ? {} : body instanceof Blob ? { "content-type": body.type } : body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body instanceof FormData || body instanceof Blob ? body : body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    noteNetworkError();
    throw new ApiError(0, "offline", t`No connection. Please check your internet connection.`);
  }
  noteResponse(res);
  if (!res.ok) {
    const err = (parseJson(await res.text()) as ApiErrorBody | null)?.error;
    if (res.status === 401) window.dispatchEvent(new CustomEvent("kabine:unauthorized"));
    if (res.status === 503 && (err?.code === "maintenance" || err?.code === "updating")) {
      window.dispatchEvent(new CustomEvent("kabine:maintenance", { detail: { updating: err.code === "updating" } }));
    }
    // The club switched the chat off since the profile was loaded: load it again, the chat disappears (src/app.tsx)
    if (res.status === 404 && err?.code === "chat_off") void loadClub();
    throw new ApiError(res.status, err?.code ?? "error", err?.message ?? t`An error occurred.`);
  }
  return res;
}

function parseJson(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  return parseJson(await (await send(method, path, body)).text()) as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T = { ok: true }>(path: string, body: unknown = {}) => request<T>("POST", path, body),
  put: <T = { ok: true }>(path: string, body: unknown = {}) => request<T>("PUT", path, body),
  patch: <T = { ok: true }>(path: string, body: unknown = {}) => request<T>("PATCH", path, body),
  del: <T = { ok: true }>(path: string, body?: unknown) => request<T>("DELETE", path, body),
  /** A file as it is (e.g. a document), for further use in the app. */
  file: async (path: string) => (await send("GET", path)).blob(),
  /** Upload a file unchanged (e.g. an image). */
  upload: <T = { ok: true }>(path: string, file: Blob) => request<T>("PUT", path, file),
  /** Form with files (multipart). */
  form: <T = { ok: true }>(path: string, form: FormData) => request<T>("POST", path, form),
};

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof DOMException && err.name === "NotAllowedError") return t`The operation was cancelled.`;
  if (err instanceof Error && err.message) return err.message;
  return t`An error occurred.`;
}
