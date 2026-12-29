"use client";

import { useParams, useRouter } from "next/navigation";
import { UniversalChildEntry } from "@/components/forms/universal-child-entry";

export default function UniversalRecordPage() {
  const { childId } = useParams<{ childId: string }>();
  const router = useRouter();

  return (
    <div className="max-w-2xl mx-auto py-6 px-4">
      <div className="mb-6">
        <h1 className="text-lg font-bold text-[var(--cs-navy)]">Record for Child</h1>
        <p className="text-sm text-[var(--cs-text-muted)]">
          Just write what happened. Cara suggests what type of record it is, and you can change that before you save.
        </p>
      </div>
      <UniversalChildEntry childId={childId} onCancel={() => router.back()} />
    </div>
  );
}
