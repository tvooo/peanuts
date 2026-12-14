import type { SyncError, SyncResponse, Transport } from "./client";

/** A server's answer: its status and JSON body. */
export interface Answer {
  status: number;
  body: Record<string, unknown>;
}

/** Posts JSON to a server path; rejects on network failure. */
export type Post = (path: string, body: unknown) => Promise<Answer>;

/** Posts to `base`, with the cookie, or with a bearer token if given (docs/sync.md §4). */
export function httpPost(base = "", token?: string): Post {
  return async (path, body) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${base}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    // Proxies answer without JSON
    const parsed = await response.json().catch(() => ({ error: "network" }));
    return { status: response.status, body: parsed };
  };
}

export const syncTransport =
  (post: Post): Transport =>
  async (request) => {
    const { status, body } = await post("/sync", request);
    return { status, body: body as unknown as SyncResponse | SyncError };
  };

/** The error code of an answer that isn't a 200; `network` for 5xx and answers without one. */
export const errorOf = ({ status, body }: Answer) =>
  status >= 500 || typeof body.error !== "string" ? "network" : body.error;

export interface Person {
  id: string;
  name: string;
}

export interface Pairing {
  database: string;
  person: Person;
  /** For native clients; the web gets a cookie. */
  token?: string;
}

/** Pairs this device with a code; gives the pairing or an error code. */
export async function pair(
  post: Post,
  code: string,
  device: string,
  client: "web" | "native"
): Promise<Pairing | { error: string }> {
  try {
    const answer = await post("/pair", { code: code.trim(), device, client });
    return answer.status === 200 ? (answer.body as unknown as Pairing) : { error: errorOf(answer) };
  } catch {
    return { error: "network" };
  }
}

/** A pairing code for the caller's own person. */
export async function requestCode(
  post: Post
): Promise<{ code: string; expires: number } | { error: string }> {
  try {
    const answer = await post("/codes", {});
    return answer.status === 200
      ? (answer.body as { code: string; expires: number })
      : { error: errorOf(answer) };
  } catch {
    return { error: "network" };
  }
}
