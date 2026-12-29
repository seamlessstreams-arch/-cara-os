"use client";

// ══════════════════════════════════════════════════════════════════════════════
// Cara — GENERATE NEW REPORT
//
// Asks which child, what kind of report, who it is for and which dates. The report
// opens for review once it is stored.
// ══════════════════════════════════════════════════════════════════════════════

import Link from "next/link";
import { ArrowLeft, Sparkles } from "lucide-react";
import { ReportRequestForm } from "@/components/cara/report-parts";
import { PageShell } from "@/components/layout/page-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function CaraReportNewPage() {
  return (
    <PageShell title="Generate Report" subtitle="Create a new Cara intelligence report">
      <Link
        href="/cara/reports"
        className="inline-flex items-center gap-1.5 text-xs text-[var(--cs-text-muted)] hover:text-blue-600 mb-6 transition-colors"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Reports
      </Link>

      <div className="max-w-2xl mx-auto">
        <Card className="border-[var(--cs-cara-gold-soft)]">
          <CardHeader className="pb-4">
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4 w-4 text-[var(--cs-cara-gold)]" />
              Report Configuration
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="rounded-lg border border-[var(--cs-cara-gold-soft)] bg-[var(--cs-cara-gold-bg)] p-3 mb-6 text-xs text-[var(--cs-cara-gold)]">
              Cara reads this child&apos;s records for the dates you choose and writes a draft for you to check. It stays
              a draft until a manager approves it.
            </p>
            <ReportRequestForm />
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
