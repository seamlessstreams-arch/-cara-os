import { getYPName } from "@/lib/seed-data";

function inWords(value: unknown): string | null {
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (Array.isArray(value)) {
    if (value.length === 0) return null;
    return value.every((item) => typeof item === "string") ? value.join(", ") : String(value.length);
  }
  if (typeof value === "string" || typeof value === "number") return String(value).trim() || null;
  return null;
}

/** What an audit entry recorded, in plain words: "child: Alex", "staff signature: yes", "records: 4".
 *  Blanks and record numbers are left out, because they tell the reader nothing. */
export function auditDetailInWords(detail: Record<string, unknown>): string[] {
  return Object.entries(detail).flatMap(([key, value]) => {
    if (key === "child_id") return value ? [`child: ${getYPName(String(value))}`] : [];
    const words = key.endsWith("_id") ? null : inWords(value);
    return words ? [`${key}: ${words}`.replace(/_/g, " ")] : [];
  });
}
