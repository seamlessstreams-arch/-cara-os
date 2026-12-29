/**
 * Supabase audit log writer
 *
 * Writes to the audit_log table for sensitive actions. Does nothing in the demo.
 * Never throws: the action it describes has already happened. An entry that is
 * refused is named in the server log, without its contents.
 */

import { createHash } from "node:crypto";
import { createServerClient } from "./server";
import { idOrNull, logRecordingFailure } from "./recording";
import { homeFor } from "./tenant";
import type { Json } from "./types";

interface AuditEntry {
  home_id: string;
  entity_type: string;
  entity_id: string;
  action: "create" | "update" | "delete" | "sign_off" | "escalate" | "complete" | "view" | "oversight";
  changes?: Record<string, unknown>;
  performed_by?: string | null;
}

/** Where a record's entries are filed. The logs only take a uuid, and many records
 *  have ids like "cmp_…", so theirs is made from the id: the same one every time. */
export const filedUnder = (id: string) => idOrNull(id) ?? createHash("sha256").update(id).digest("hex").slice(0, 32);

export async function writeAuditLog(entry: AuditEntry): Promise<void> {
  const supabase = createServerClient();
  if (!supabase) return; // no-op in in-memory mode

  const changes = idOrNull(entry.entity_id) ? entry.changes ?? null : { ...entry.changes, record_id: entry.entity_id };
  try {
    const { error } = await supabase.from("audit_log").insert({
      home_id: homeFor(entry.home_id),
      entity_type: entry.entity_type,
      entity_id: filedUnder(entry.entity_id),
      action: entry.action,
      changes: changes as Json, // JSON-serialised at the wire; boundary cast only
      performed_by: idOrNull(entry.performed_by),
      // Not captured at this server-side seam
      ip_address: null,
      user_agent: null,
    });
    if (error) logRecordingFailure(`Audit entry for ${entry.entity_type} not written`, error);
  } catch (err) {
    logRecordingFailure(`Audit entry for ${entry.entity_type} not written`, err);
  }
}
