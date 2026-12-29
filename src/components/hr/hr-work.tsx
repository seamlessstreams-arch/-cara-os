"use client";

import { useQuery } from "@tanstack/react-query";
import { FeedError } from "@/components/audit/feed-error";
import { useAuthContext } from "@/contexts/auth-context";
import { api } from "@/hooks/use-api";
import { can, hrRoleFor, type HrAction } from "@/lib/hr/permissions";
import { APP_ROLE_LABELS } from "@/lib/permissions";
import { formatDate } from "@/lib/utils";

/** The person signed in, and the HR work their job includes. */
export function useHrActor() {
  const { currentUser, currentRole } = useAuthContext();
  const role = hrRoleFor(currentRole);
  return {
    name: currentUser?.full_name ?? "",
    title: APP_ROLE_LABELS[currentRole],
    role,
    can: (action: HrAction) => can(role, action),
  };
}

/** Whose name goes on what is done here, or that it isn't part of their job. */
export function SignedInAs({ needs }: { needs: HrAction }) {
  const actor = useHrActor();
  return (
    <p className="text-xs text-[var(--cs-text-muted)]">
      Signed in as <span className="font-medium text-[var(--cs-text-secondary)]">{actor.name}</span> ({actor.title}).{" "}
      {actor.can(needs) ? "What you do here is recorded in your name." : "Your role doesn't include this HR work."}
    </p>
  );
}

interface SavedItem { id: string; status: string; created_at: string; letter_type?: string; draft_subject?: string }

export const savedKey = (path: string, staffId: string) => ["hr-saved", path, staffId];

/** What is already kept about somebody, newest first. The person who approves a
 *  letter or a check is often not the one who drafted it, so they need to find it. */
export function SavedForPerson({ path, staffId, what, label, onOpen }: {
  path: string;
  staffId: string;
  what: string;
  label: (item: SavedItem) => string;
  onOpen: (id: string) => void;
}) {
  const { data, error } = useQuery({
    queryKey: savedKey(path, staffId),
    queryFn: () => api.get<{ data: SavedItem[]; kept: boolean }>(`${path}?staffId=${encodeURIComponent(staffId)}`),
    enabled: staffId !== "",
  });
  if (!staffId) return null;
  return (
    <div className="rounded-md border border-[var(--cs-border)] p-3 text-sm text-[var(--cs-text-secondary)]">
      <div className="mb-1 text-xs font-semibold">Saved {what} about this person</div>
      {error ? <FeedError error={error} />
        : !data ? "Loading…"
        : data.data.length === 0 ? (data.kept ? "None yet." : `The demo doesn't keep ${what}.`)
        : (
          <ul className="space-y-1">
            {data.data.map((item) => (
              <li key={item.id}>
                <button type="button" className="text-left underline" onClick={() => onOpen(item.id)}>{label(item)}</button>
                {" "}{formatDate(item.created_at)}, {item.status.replace(/_/g, " ")}
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
