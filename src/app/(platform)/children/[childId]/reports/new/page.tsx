"use client";

// ══════════════════════════════════════════════════════════════════════════════
// Cara — GENERATE NEW REPORT (CHILD-SCOPED)
//
// The same form as /cara/reports/new, for one child.
// ══════════════════════════════════════════════════════════════════════════════

import { use } from "react";
import Link from "next/link";
import { ArrowLeft, Sparkles } from "lucide-react";
import { ReportRequestForm, useReportChildName } from "@/components/cara/report-parts";
import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function ChildNewReportPage({ params }: { params: Promise<{ childId: string }> }) {
  const { childId } = use(params);
  const childName = useReportChildName()(childId);

  return (
    <PageShell title={`New Report — ${childName}`}>
      <div className="mx-auto max-w-2xl">
        <div className="mb-6 flex items-center gap-3">
          <Link href={`/children/${childId}/reports`}>
            <Button aria-label="Back" variant="ghost" size="sm">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <div
            className="flex h-10 w-10 items-center justify-center rounded-lg"
            style={{ backgroundColor: "var(--cs-cara-gold-bg)" }}
          >
            <Sparkles className="h-5 w-5" style={{ color: "var(--cs-cara-gold)" }} />
          </div>
          <div>
            <h1 className="text-xl font-semibold" style={{ color: "var(--cs-navy)" }}>
              Generate Report for {childName}
            </h1>
            <p className="text-sm" style={{ color: "var(--cs-text-muted)" }}>
              Cara will gather evidence and draft a report for review
            </p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report Details</CardTitle>
          </CardHeader>
          <CardContent>
            <ReportRequestForm childId={childId} />
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
