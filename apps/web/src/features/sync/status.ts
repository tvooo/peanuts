import type { DeviceSync } from "@/app/sync";

const ERRORS: Record<string, string> = {
  bad_code: "That code is wrong or has expired.",
  slow_down: "Too many attempts. Wait a minute.",
  network: "The server can’t be reached.",
  cross_origin: "The server refused this page.",
  unauthorized: "This device isn’t paired anymore.",
  bad_request: "The server doesn’t understand this version of Peanuts.",
  unsupported_protocol: "The server doesn’t understand this version of Peanuts.",
  cursor_ahead: "The server lost data this device has. Its operator must restore a backup.",
  no_identity: "This device isn’t set up yet.",
};

export const errorText = (code: string | undefined) =>
  code ? (ERRORS[code] ?? `The server refused it (${code}).`) : "";

/** A few words on how syncing goes */
export function statusText(sync: DeviceSync): string {
  if (sync.phase === "local") return "On this device only";
  if (sync.phase === "wrong-person") return "Paired as someone else";
  if (sync.phase === "unpaired") return "Not paired";
  if (sync.identity === "other") return "Setup needed";
  if (sync.phase === "syncing") return "Syncing…";
  if (sync.phase === "offline") return "Offline";
  if (sync.phase === "stopped") return "Sync stopped";
  return "Synced";
}
