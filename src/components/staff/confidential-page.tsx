"use client";

import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import { PageShell } from "@/components/layout/page-shell";
import { usePermissions } from "@/hooks/use-permissions";
import type { Permission } from "@/lib/permissions";

/** A page of confidential records. The server refuses anyone who doesn't deal with them;
 *  this says so, where an empty list would claim there are none. */
export function ConfidentialPage({ needs, title, children }: { needs: Permission; title: string; children: ReactNode }) {
  const { can } = usePermissions();
  if (can(needs)) return children;
  return (
    <PageShell title={title} showQuickCreate={false}>
      <p className="flex items-start gap-2 rounded-lg border bg-white p-4 text-sm text-[var(--cs-text-secondary)]">
        <Lock className="mt-0.5 h-4 w-4 shrink-0" /> These records are confidential. Only the people who deal with them can open this page.
      </p>
    </PageShell>
  );
}
