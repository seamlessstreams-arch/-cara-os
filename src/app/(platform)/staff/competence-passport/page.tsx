"use client";

import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ilFetch } from "@/lib/intelligence/il-fetch";
import { useAuthContext } from "@/contexts/auth-context";
import { CreateTaskDialog } from "@/components/workflow/create-task-dialog";
import {
  ScheduleSupervisionDialog, RestrictDutyDialog,
} from "@/components/workflow/competence-action-dialogs";
import { PageShell } from "@/components/layout/page-shell";
import { CaraPanel } from "@/components/cara/cara-panel";
import { CaraStudioQuickActionButton } from "@/components/cara/studio-quick-action-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn, formatDate } from "@/lib/utils";
import { rate } from "@/lib/metrics/rate";
import { PERMISSIONS } from "@/lib/permissions";
import { toastSuccess } from "@/lib/toast";
import { usePermissions } from "@/hooks/use-permissions";
import { FeedError } from "@/components/audit/feed-error";
import { useStaff, useStaffName } from "@/components/staff/staff-select";
import {
  Shield,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  GraduationCap,
  UserCheck,
  Calendar,
  Star,
  FileCheck,
  Award,
  Ban,
  ThumbsUp,
} from "lucide-react";

// ── inlined intelligence layer hooks ──────────────────────────────────────────

function useCompetencePassports() {
  return useQuery({
    queryKey: ["il", "competence", "passports"],
    queryFn: () => ilFetch<{ ok: boolean; richRecords: StaffRecord[] }>("/competence?passports=1"),
  });
}

function useCreateCompetenceRecord() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      ilFetch("/competence", { method: "POST", body: JSON.stringify(data) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["il", "competence"] });
      toastSuccess("Saved to their competence passport");
    },
  });
}

// ── Types ────────────────────────────────────────────────────────────────────

type ComplianceStatus = "valid" | "expiring" | "expired" | "not_started" | "in_progress" | "not_recorded";

interface PassportItem {
  label: string;
  status: ComplianceStatus;
  detail: string;
  expiryDate?: string;
}

interface CompetencyFlag {
  label: string;
  granted: boolean;
  grantedDate?: string;
}

interface Warning {
  id: string;
  severity: "low" | "medium" | "high" | "critical";
  title: string;
  description: string;
  date: string;
}

interface Restriction {
  id: string;
  restriction: string;
  reason: string;
  appliedDate: string;
  appliedBy: string;
}

interface Compliment {
  id: string;
  text: string;
  from: string;
  date: string;
}

interface StaffRecord {
  id: string;
  name: string;
  role: string;
  startDate: string;
  passport: PassportItem[];
  competencyFlags: CompetencyFlag[];
  warnings: Warning[];
  restrictions: Restriction[];
  compliments: Compliment[];
}

// ── Constants ────────────────────────────────────────────────────────────────

const STATUS_META: Record<ComplianceStatus, { label: string; color: string; icon: React.ReactNode }> = {
  valid: { label: "Valid", color: "bg-green-100 text-green-800", icon: <CheckCircle2 className="h-3.5 w-3.5 text-green-600" /> },
  expiring: { label: "Expiring Soon", color: "bg-amber-100 text-amber-800", icon: <Clock className="h-3.5 w-3.5 text-amber-600" /> },
  expired: { label: "Expired", color: "bg-red-100 text-red-800", icon: <XCircle className="h-3.5 w-3.5 text-red-600" /> },
  not_started: { label: "Not Started", color: "bg-gray-100 text-gray-800", icon: <Clock className="h-3.5 w-3.5 text-gray-500" /> },
  not_recorded: { label: "Not recorded", color: "bg-gray-100 text-gray-600", icon: <Clock className="h-3.5 w-3.5 text-gray-400" /> },
  in_progress: { label: "In Progress", color: "bg-blue-100 text-blue-800", icon: <Clock className="h-3.5 w-3.5 text-blue-600" /> },
};

const SEVERITY_META: Record<string, { color: string }> = {
  low: { color: "bg-blue-100 text-blue-800" },
  medium: { color: "bg-amber-100 text-amber-800" },
  high: { color: "bg-orange-100 text-orange-800" },
  critical: { color: "bg-red-100 text-red-800" },
};

// ── Component ────────────────────────────────────────────────────────────────

export default function StaffCompetencePassportPage() {
  const { currentUser } = useAuthContext();
  const { can } = usePermissions();
  const [selectedStaff, setSelectedStaff] = useState("");
  const [assignTrainingOpen, setAssignTrainingOpen] = useState(false);
  const [superviseOpen, setSuperviseOpen] = useState(false);
  const [restrictOpen, setRestrictOpen] = useState(false);

  const { data, isLoading, error } = useCompetencePassports();
  const updateCompetence = useCreateCompetenceRecord();
  /* The home's staff, for the two actions that write a record of their own: a supervision and a task. */
  const { staff: people } = useStaff();
  const nameOf = useStaffName();
  const roster = people.map(({ id }) => ({ id, full_name: nameOf(id) }));

  const staffRecords = data?.richRecords ?? [];
  const staff = staffRecords.find((s) => s.id === selectedStaff) ?? staffRecords[0];

  if (!staff) {
    return (
      <PageShell
        title="Staff Competence Passport"
        subtitle="Competencies, compliance, warnings, and restrictions"
        caraContext={{ pageTitle: "Staff Competence Passport", sourceType: "staff" }}
      >
        {error ? <FeedError error={error} /> : (
          <div className="p-12 text-center text-muted-foreground">{isLoading ? "Loading staff competence records…" : "No staff are recorded for this home yet."}</div>
        )}
      </PageShell>
    );
  }

  const validCount = staff.passport.filter((p) => p.status === "valid").length;
  const recorded = staff.passport.some((p) => p.status !== "not_recorded");
  const compliancePercent = recorded ? rate(validCount, staff.passport.length) : null;
  const trainingMarked = staff.passport.find((p) => p.label === "Mandatory Training")?.status === "valid";

  return (
    <PageShell
      title="Staff Competence Passport"
      subtitle="Competencies, compliance, warnings, and restrictions"
      caraContext={{ pageTitle: "Staff Competence Passport", sourceType: "staff" }}
      actions={<CaraStudioQuickActionButton context={{ record_type: "staff_training" }} />}
    >
      <div className="space-y-6">
        {/* Staff Selector */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Select value={staff.id} onValueChange={setSelectedStaff}>
              <SelectTrigger className="w-[280px]">
                <SelectValue placeholder="Select staff member" />
              </SelectTrigger>
              <SelectContent>
                {staffRecords.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <Badge
              className={cn(
                "text-xs",
                compliancePercent === null
                  ? "bg-gray-100 text-gray-600"
                  : compliancePercent === 100
                  ? "bg-green-100 text-green-800"
                  : compliancePercent >= 75
                  ? "bg-amber-100 text-amber-800"
                  : "bg-red-100 text-red-800"
              )}
            >
              {compliancePercent === null ? "Nothing recorded yet" : `${compliancePercent}% in place`}
            </Badge>
            {staff.role && <Badge variant="outline" className="text-xs">
              {staff.role}
            </Badge>}
          </div>
        </div>

        {/* Passport Grid */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileCheck className="h-5 w-5 text-blue-600" />
              Compliance Passport
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {staff.passport.map((item) => (
                <div
                  key={item.label}
                  className={cn(
                    "border rounded-lg p-3 space-y-1.5",
                    item.status === "expired" && "border-red-200 bg-red-50/50",
                    item.status === "expiring" && "border-amber-200 bg-amber-50/50"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">{item.label}</span>
                    {STATUS_META[item.status].icon}
                  </div>
                  <Badge className={cn("text-xs", STATUS_META[item.status].color)}>
                    {STATUS_META[item.status].label}
                  </Badge>
                  <p className="text-xs text-muted-foreground">{item.detail}</p>
                  {item.expiryDate && (
                    <p className="text-xs text-muted-foreground flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      Expires: {new Date(item.expiryDate).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Competency Flags */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Award className="h-5 w-5 text-amber-600" />
              Competency Flags
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {staff.competencyFlags.length === 0 && <p className="text-sm text-muted-foreground sm:col-span-2 lg:col-span-4">None recorded.</p>}
              {staff.competencyFlags.map((flag) => (
                <div
                  key={flag.label}
                  className={cn(
                    "border rounded-lg p-4 flex items-center gap-3",
                    flag.granted
                      ? "border-green-200 bg-green-50/50"
                      : "border-red-200 bg-red-50/50"
                  )}
                >
                  {flag.granted ? (
                    <CheckCircle2 className="h-6 w-6 text-green-600 shrink-0" />
                  ) : (
                    <XCircle className="h-6 w-6 text-red-500 shrink-0" />
                  )}
                  <div>
                    <p className="text-sm font-medium">{flag.label}</p>
                    {flag.grantedDate && (
                      <p className="text-xs text-muted-foreground">
                        Since {new Date(flag.grantedDate).toLocaleDateString("en-GB", { month: "short", year: "numeric" })}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Warnings */}
        {(staff.warnings?.length ?? 0) > 0 && (
          <Card className="border-amber-200">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-amber-800">
                <AlertTriangle className="h-5 w-5" />
                Warnings ({(staff.warnings?.length ?? 0)})
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {(staff.warnings ?? []).map((warning) => (
                  <div
                    key={warning.id}
                    className="border rounded-lg p-3 space-y-1.5 bg-amber-50/30"
                  >
                    <div className="flex items-center gap-2">
                      <Badge className={cn("text-xs", SEVERITY_META[warning.severity].color)}>
                        {warning.severity}
                      </Badge>
                      <span className="text-sm font-medium">{warning.title}</span>
                    </div>
                    <p className="text-sm text-muted-foreground">{warning.description}</p>
                    {warning.date && <p className="text-xs text-muted-foreground">Flagged: {formatDate(warning.date)}</p>}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Restrictions */}
        {staff.restrictions.length > 0 && (
          <Card className="border-red-200">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-red-800">
                <Ban className="h-5 w-5" />
                Restrictions ({staff.restrictions.length})
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {staff.restrictions.map((restriction) => (
                  <div
                    key={restriction.id}
                    className="border border-red-100 rounded-lg p-3 space-y-1 bg-red-50/30"
                  >
                    <p className="text-sm font-medium text-red-900">{restriction.restriction}</p>
                    <p className="text-sm text-muted-foreground">{restriction.reason}</p>
                    <p className="text-xs text-muted-foreground">
                      Applied {formatDate(restriction.appliedDate) || "on a date not recorded"} by {restriction.appliedBy || "someone not recorded"}
                    </p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Compliments */}
        {staff.compliments.length > 0 && (
          <Card className="border-green-200">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-green-800">
                <ThumbsUp className="h-5 w-5" />
                Compliments ({staff.compliments.length})
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {staff.compliments.map((compliment) => (
                  <div
                    key={compliment.id}
                    className="border border-green-100 rounded-lg p-3 space-y-1 bg-green-50/30"
                  >
                    <p className="text-sm italic text-green-900">&ldquo;{compliment.text}&rdquo;</p>
                    <p className="text-xs text-muted-foreground">
                      {[compliment.from, formatDate(compliment.date)].filter(Boolean).join(" - ")}
                    </p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Manager Actions */}
        {can(PERMISSIONS.MANAGE_STAFF) && <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <UserCheck className="h-5 w-5 text-blue-600" />
              Manager Actions
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setAssignTrainingOpen(true)}>
                <GraduationCap className="h-4 w-4 mr-1" />
                Assign Training
              </Button>
              <Button variant="outline" size="sm" onClick={() => setSuperviseOpen(true)}>
                <Calendar className="h-4 w-4 mr-1" />
                Schedule Supervision
              </Button>
              <Button variant="outline" size="sm" onClick={() => setRestrictOpen(true)}>
                <Shield className="h-4 w-4 mr-1" />
                Restrict Duty
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={updateCompetence.isPending || trainingMarked}
                onClick={() => updateCompetence.mutate({ staffId: staff.id, mandatoryTrainingComplete: true })}
              >
                <Star className="h-4 w-4 mr-1" />
                {updateCompetence.isPending ? "Saving…" : trainingMarked ? "Mandatory Training Complete" : "Mark Mandatory Training Complete"}
              </Button>
            </div>
          </CardContent>
        </Card>}
      </div>
      <CaraPanel
        mode="assist"
        pageContext="Staff Competence Passport — individual staff competencies, skills, compliance status, training records, warnings and restrictions, Reg 40 staff qualifications evidence, Ofsted workforce"
        recordType="staff_training"
        className="mt-6"
      />

      <CreateTaskDialog
        open={assignTrainingOpen}
        onOpenChange={setAssignTrainingOpen}
        heading="Assign training"
        blurb="Files a training task the staff member owns, so it shows on their list and in the training matrix."
        defaults={{ title: `Training — ${staff.name}`, category: "training", priority: "medium" }}
        staff={roster}
      />

      <ScheduleSupervisionDialog
        open={superviseOpen}
        onOpenChange={setSuperviseOpen}
        staff={roster}
        supervisorId={currentUser?.id ?? ""}
      />

      <RestrictDutyDialog
        open={restrictOpen}
        onOpenChange={setRestrictOpen}
        passportStaffId={staff.id}
        staffLabel={staff.name}
        existing={staff.restrictions ?? []}
      />
    </PageShell>
  );
}
