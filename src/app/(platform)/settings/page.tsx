"use client";

import React, { useState, useMemo, useRef } from "react";
import Link from "next/link";
import { currentUserId } from "@/lib/auth/current-user";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { PageShell } from "@/components/layout/page-shell";
import { CaraPanel } from "@/components/cara/cara-panel";
import { CaraStudioQuickActionButton } from "@/components/cara/studio-quick-action-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar } from "@/components/ui/avatar";
import {
  Bell,
  Shield,
  Building,
  Users,
  Globe,
  Save,
  Lock,
  FileText,
  Zap,
  User,
  Palette,
  Upload,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Clock,
} from "lucide-react";
import { ROLE_LABELS } from "@/lib/constants";
import { isLiveTenant } from "@/lib/db/live-mode";
import { api } from "@/hooks/use-api";
import type { StaffMember } from "@/types";

// ── useStaff (inlined from use-staff) ───────────────────────────────────────

interface StaffEnriched extends StaffMember {
  is_on_shift_today: boolean;
  today_shift_type: string | null;
  today_shift_status: string | null;
  supervision_overdue: boolean;
  supervision_days_until_due: number | null;
  training_total_count: number;
  training_expired_count: number;
  training_expiring_count: number;
  active_tasks: number;
  overdue_tasks: number;
  is_on_leave_today: boolean;
  notifications_unread: number;
}

function useStaff(params?: { role?: string; status?: string; employment_type?: string }) {
  const query = new URLSearchParams();
  if (params?.role) query.set("role", params.role);
  if (params?.status) query.set("status", params.status);
  if (params?.employment_type) query.set("employment_type", params.employment_type);

  return useQuery({
    queryKey: ["staff", params],
    queryFn: () =>
      api.get<{ data: StaffEnriched[]; meta: Record<string, number> }>(`/staff?${query}`),
  });
}
import { useAuthContext } from "@/contexts/auth-context";
import { cn } from "@/lib/utils";
import { CareEventsPanel } from "@/components/care-events/care-events-panel";
import type {
  SystemBranding,
  OrganisationBranding,
  HomeBranding,
  BrandingAuditEntry,
  SystemBrandingUpdate,
  OrganisationBrandingUpdate,
  HomeBrandingUpdate,
  LogoUploadResult,
} from "@/types/branding";
import { toast } from "sonner";

// ── Branding query keys ────────────────────────────────────────────────────────

const BRANDING_KEYS = {
  system:             () => ["branding", "system"] as const,
  organisation:       (orgId: string) => ["branding", "organisation", orgId] as const,
  home:               (homeId: string) => ["branding", "home", homeId] as const,
  resolve:            (orgId?: string, homeId?: string) =>
    ["branding", "resolve", orgId, homeId] as const,
  audit:              (targetType?: string, targetId?: string) =>
    ["branding", "audit", targetType, targetId] as const,
};

type SettingsTab = "profile" | "home" | "notifications" | "security" | "roles" | "integrations" | "branding";

const TABS_CFG: { id: SettingsTab; label: string; icon: React.ElementType }[] = [
  { id: "profile",       label: "My Profile",   icon: User     },
  { id: "home",          label: "Home Details",  icon: Building },
  { id: "notifications", label: "Notifications", icon: Bell     },
  { id: "security",      label: "Security",      icon: Shield   },
  { id: "roles",         label: "Roles",         icon: Users    },
  { id: "integrations",  label: "Integrations",  icon: Globe    },
  { id: "branding",      label: "Branding",      icon: Palette  },
];

/** Says so plainly where a setting can't be changed, rather than a Save button
 *  that saves nothing. */
function NotYet({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{children}</p>;
}

/** One fact on a record that can be read here but not changed. */
function Fact({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div>
      <div className="text-xs font-semibold text-slate-700 mb-1">{label}</div>
      <div className="text-sm text-slate-900">{value || "Not recorded"}</div>
    </div>
  );
}

function IntegrationsTab() {
  const list = [
    { name: "BrightHR",           desc: "HR records",                              icon: Zap      },
    { name: "Sage Payroll",       desc: "Payroll. Timesheets can export a file for it.", icon: FileText },
    { name: "DBS Update Service", desc: "Online DBS status checks",                icon: Globe    },
    { name: "Ofsted Portal",      desc: "Inspection reporting and notifications",  icon: Shield   },
  ];
  return (
    <div className="space-y-4">
      <NotYet>Cara can&apos;t be connected to other services from here yet.</NotYet>
      {list.map(({ name, desc, icon: Icon }) => (
        <div key={name} className="rounded-2xl border border-slate-200 bg-white p-4 flex items-center gap-4">
          <div className="h-12 w-12 rounded-xl bg-slate-100 flex items-center justify-center shrink-0">
            <Icon className="h-6 w-6 text-slate-600" />
          </div>
          <div className="flex-1">
            <div className="text-sm font-semibold text-slate-900">{name}</div>
            <div className="text-xs text-slate-500">{desc}</div>
          </div>
          <Badge className="text-[10px] rounded-full bg-slate-100 text-slate-500">Not connected</Badge>
        </div>
      ))}
    </div>
  );
}

// ── Branding Tab ──────────────────────────────────────────────────────────────

function ColourField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label className="text-xs font-semibold text-slate-700 block mb-1">{label}</label>
      <div className="flex items-center gap-2">
        <input type="color" value={value || "#000000"} onChange={(e) => onChange(e.target.value)} className="h-9 w-14 rounded-lg border border-slate-200 p-0.5 cursor-pointer" />
        <Input value={value} onChange={(e) => onChange(e.target.value)} className="font-mono text-sm uppercase" maxLength={7} />
      </div>
    </div>
  );
}

function LogoUploadField({ label, currentUrl, onUpload }: { label: string; currentUrl?: string | null; onUpload: (url: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadMutation = useMutation({
    mutationFn: async (file: File): Promise<LogoUploadResult> => {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/v1/branding/upload", { method: "POST", body: form });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "Upload failed" }));
        throw new Error((err as { error?: string }).error ?? "Upload failed");
      }
      return (await res.json()).data as LogoUploadResult;
    },
  });

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const result = await uploadMutation.mutateAsync(file);
      onUpload(result.url);
      toast.success("Logo uploaded successfully");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    }
    e.target.value = "";
  }

  return (
    <div>
      <label className="text-xs font-semibold text-slate-700 block mb-1">{label}</label>
      <div className="flex items-center gap-3">
        {currentUrl ? (
          <div className="h-12 w-24 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={currentUrl} alt="Logo" className="max-h-10 max-w-20 object-contain" />
          </div>
        ) : (
          <div className="h-12 w-24 rounded-lg border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-xs text-slate-400">No logo</div>
        )}
        <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => inputRef.current?.click()} disabled={uploadMutation.isPending}>
          <Upload className="h-3.5 w-3.5 mr-1.5" />
          {uploadMutation.isPending ? "Uploading…" : "Upload"}
        </Button>
        <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" className="hidden" onChange={handleFile} />
      </div>
      <p className="text-[10px] text-slate-400 mt-1">PNG, JPG, SVG or WebP · Max 5 MB</p>
    </div>
  );
}

function DocumentPreview({ primaryColour, secondaryColour, companyName, homeName, registeredManagerName, footerText }: {
  primaryColour: string; secondaryColour: string; companyName: string;
  homeName: string; registeredManagerName: string; footerText: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 overflow-hidden shadow-sm">
      <div className="px-5 py-3 flex items-center justify-between" style={{ backgroundColor: primaryColour }}>
        <div>
          <div className="text-white font-bold text-sm">{companyName}</div>
          <div className="text-white/70 text-[11px]">{homeName}</div>
        </div>
        <div className="text-right">
          <div className="text-white/80 text-[10px]">Registered Manager</div>
          <div className="text-white text-xs font-medium">{registeredManagerName}</div>
        </div>
      </div>
      <div className="bg-white px-5 py-4">
        <div className="text-xs font-bold text-slate-900 mb-1">SAMPLE DOCUMENT</div>
        <div className="h-2 bg-slate-100 rounded w-3/4 mb-1" />
        <div className="h-2 bg-slate-100 rounded w-full mb-1" />
        <div className="h-2 bg-slate-100 rounded w-5/6" />
      </div>
      <div className="px-5 py-2 flex items-center justify-between" style={{ backgroundColor: secondaryColour + "20", borderTop: `2px solid ${secondaryColour}` }}>
        <div className="text-[10px] text-slate-500">{footerText}</div>
        <div className="text-[10px]" style={{ color: primaryColour }}>Cara</div>
      </div>
    </div>
  );
}

function BrandingTab() {
  const { currentUser } = useAuthContext();
  const qc = useQueryClient();
  const isSuperAdmin = currentUser?.role === "super_admin";

  const systemQ = useQuery<SystemBranding>({
    queryKey: BRANDING_KEYS.system(),
    queryFn: async () => {
      const res = await fetch("/api/v1/branding/system");
      if (!res.ok) throw new Error("Failed to load system branding");
      const json = await res.json();
      return json.data as SystemBranding;
    },
    staleTime: 5 * 60 * 1000,
  });

  const orgQ = useQuery<OrganisationBranding | null>({
    queryKey: BRANDING_KEYS.organisation("org_oak"),
    queryFn: async () => {
      const res = await fetch(`/api/v1/branding/organisation?organisation_id=org_oak`);
      if (!res.ok) throw new Error("Failed to load organisation branding");
      const json = await res.json();
      return json.data as OrganisationBranding | null;
    },
    staleTime: 5 * 60 * 1000,
  });

  const homeQ = useQuery<HomeBranding | null>({
    queryKey: BRANDING_KEYS.home((currentUser?.home_id ?? "")),
    queryFn: async () => {
      const res = await fetch(`/api/v1/branding/home?home_id=home_oak`);
      if (!res.ok) throw new Error("Failed to load home branding");
      const json = await res.json();
      return json.data as HomeBranding | null;
    },
    staleTime: 5 * 60 * 1000,
  });

  const auditQ = useQuery<BrandingAuditEntry[]>({
    queryKey: BRANDING_KEYS.audit(undefined, undefined),
    queryFn: async () => {
      const res = await fetch(`/api/v1/branding/audit`);
      if (!res.ok) throw new Error("Failed to load branding audit log");
      return (await res.json()).data as BrandingAuditEntry[];
    },
    staleTime: 60 * 1000,
  });

  const updateSystem = useMutation({
    mutationFn: async (updates: SystemBrandingUpdate & { updated_by?: string }) => {
      const res = await fetch("/api/v1/branding/system", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });
      if (!res.ok) throw new Error("Failed to update system branding");
      return (await res.json()).data as SystemBranding;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: BRANDING_KEYS.system() });
      qc.invalidateQueries({ queryKey: ["branding", "resolve"] });
    },
  });

  const updateOrg = useMutation({
    mutationFn: async ({
      organisation_id,
      ...updates
    }: OrganisationBrandingUpdate & { organisation_id: string; updated_by?: string }) => {
      const res = await fetch("/api/v1/branding/organisation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...updates,
          organisation_id,
          updated_by: currentUser?.id ?? "unknown",
        }),
      });
      if (!res.ok) throw new Error("Failed to update organisation branding");
      return (await res.json()).data as OrganisationBranding;
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: BRANDING_KEYS.organisation(vars.organisation_id) });
      qc.invalidateQueries({ queryKey: ["branding", "resolve"] });
    },
  });

  const updateHome = useMutation({
    mutationFn: async ({
      home_id,
      organisation_id,
      ...updates
    }: HomeBrandingUpdate & { home_id: string; organisation_id?: string; updated_by?: string }) => {
      const res = await fetch("/api/v1/branding/home", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...updates,
          home_id,
          organisation_id: organisation_id ?? "org_oak",
          updated_by: currentUser?.id ?? "unknown",
        }),
      });
      if (!res.ok) throw new Error("Failed to update home branding");
      return (await res.json()).data as HomeBranding;
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: BRANDING_KEYS.home(vars.home_id) });
      qc.invalidateQueries({ queryKey: ["branding", "resolve"] });
    },
  });

  // Each form follows the server until the user first edits it; from then on
  // their snapshot wins, so a background refetch (each save invalidates the
  // branding queries) can never clobber typing in the other two forms.
  const serverSys = useMemo(() => systemQ.data
    ? { primary_colour: systemQ.data.primary_colour, secondary_colour: systemQ.data.secondary_colour, accent_colour: systemQ.data.accent_colour, default_footer_text: systemQ.data.default_footer_text, support_email: systemQ.data.support_email }
    : { primary_colour: "#1e3a5f", secondary_colour: "#2dd4bf", accent_colour: "#3b82f6", default_footer_text: "Generated securely through Cara", support_email: "support@cara.care" }, [systemQ.data]);
  const serverOrg = useMemo(() => ({ company_name: orgQ.data?.company_name ?? "", trading_name: orgQ.data?.trading_name ?? "", registered_provider_name: orgQ.data?.registered_provider_name ?? "", company_registration_number: orgQ.data?.company_registration_number ?? "", ofsted_provider_reference: orgQ.data?.ofsted_provider_reference ?? "", address: orgQ.data?.address ?? "", phone: orgQ.data?.phone ?? "", email: orgQ.data?.email ?? "", website: orgQ.data?.website ?? "", responsible_individual_name: orgQ.data?.responsible_individual_name ?? "", primary_colour: orgQ.data?.primary_colour ?? "", secondary_colour: orgQ.data?.secondary_colour ?? "", logo_url: orgQ.data?.logo_url ?? "", document_logo_url: orgQ.data?.document_logo_url ?? "", confidentiality_notice: orgQ.data?.confidentiality_notice ?? "" }), [orgQ.data]);
  const serverHome = useMemo(() => ({ home_name: homeQ.data?.home_name ?? "", home_address: homeQ.data?.home_address ?? "", ofsted_urn: homeQ.data?.ofsted_urn ?? "", registered_manager_name: homeQ.data?.registered_manager_name ?? "", responsible_individual_name: homeQ.data?.responsible_individual_name ?? "", emergency_contact: homeQ.data?.emergency_contact ?? "", safeguarding_contact: homeQ.data?.safeguarding_contact ?? "", lado_contact: homeQ.data?.lado_contact ?? "", local_authority_contact: homeQ.data?.local_authority_contact ?? "", police_contact: homeQ.data?.police_contact ?? "", logo_override_url: homeQ.data?.logo_override_url ?? "" }), [homeQ.data]);
  const [sysEdited, setSysEdited] = useState<typeof serverSys | null>(null);
  const [orgEdited, setOrgEdited] = useState<typeof serverOrg | null>(null);
  const [homeEdited, setHomeEdited] = useState<typeof serverHome | null>(null);
  const sysForm = sysEdited ?? serverSys;
  const orgForm = orgEdited ?? serverOrg;
  const homeForm2 = homeEdited ?? serverHome;
  const setSysForm: React.Dispatch<React.SetStateAction<typeof serverSys>> = (update) =>
    setSysEdited((prev) => typeof update === "function" ? update(prev ?? serverSys) : update);
  const setOrgForm: React.Dispatch<React.SetStateAction<typeof serverOrg>> = (update) =>
    setOrgEdited((prev) => typeof update === "function" ? update(prev ?? serverOrg) : update);
  const setHomeForm2: React.Dispatch<React.SetStateAction<typeof serverHome>> = (update) =>
    setHomeEdited((prev) => typeof update === "function" ? update(prev ?? serverHome) : update);
  const [showAudit, setShowAudit] = useState(false);

  async function saveSystem() { try { await updateSystem.mutateAsync({ ...sysForm, updated_by: currentUser?.id }); toast.success("System branding saved"); } catch { toast.error("Failed to save system branding"); } }
  async function saveOrg() { try { await updateOrg.mutateAsync({ ...orgForm, organisation_id: "org_oak", updated_by: currentUser?.id }); toast.success("Organisation branding saved"); } catch { toast.error("Failed to save organisation branding"); } }
  async function saveHome() { try { await updateHome.mutateAsync({ ...homeForm2, home_id: (currentUser?.home_id ?? ""), organisation_id: "org_oak", updated_by: currentUser?.id }); toast.success("Home branding saved"); } catch { toast.error("Failed to save home branding"); } }

  const previewPrimary = orgForm.primary_colour || sysForm.primary_colour;
  const previewSecondary = orgForm.secondary_colour || sysForm.secondary_colour;

  return (
    <div className="space-y-5">
      {/* Live preview */}
      <Card>
        <CardHeader><CardTitle>Document Preview</CardTitle></CardHeader>
        <CardContent>
          <div className="max-w-lg">
            <DocumentPreview
              primaryColour={previewPrimary}
              secondaryColour={previewSecondary}
              companyName={orgForm.company_name || "Your Organisation"}
              homeName={homeForm2.home_name || "Home Name"}
              registeredManagerName={homeForm2.registered_manager_name || "Manager Name"}
              footerText={orgForm.company_name ? `Generated securely through Cara on behalf of ${orgForm.company_name}` : sysForm.default_footer_text}
            />
          </div>
          <p className="text-xs text-slate-400 mt-3">Preview updates as you edit branding settings below.</p>
        </CardContent>
      </Card>

      {/* Organisation branding */}
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Building className="h-4 w-4" />Organisation Branding</CardTitle></CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-2 gap-4">
            {([
              { label: "Company name (legal)", key: "company_name" },
              { label: "Trading name", key: "trading_name" },
              { label: "Registered provider name", key: "registered_provider_name" },
              { label: "Company registration number", key: "company_registration_number" },
              { label: "Ofsted provider reference", key: "ofsted_provider_reference" },
              { label: "Address", key: "address" },
              { label: "Phone", key: "phone" },
              { label: "Email", key: "email" },
              { label: "Website", key: "website" },
              { label: "Responsible Individual name", key: "responsible_individual_name" },
            ] as { label: string; key: keyof typeof orgForm }[]).map(({ label, key }) => (
              <div key={key}>
                <label className="text-xs font-semibold text-slate-700 block mb-1">{label}</label>
                <Input value={orgForm[key]} onChange={(e) => setOrgForm((f) => ({ ...f, [key]: e.target.value }))} />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <ColourField label="Primary colour" value={orgForm.primary_colour} onChange={(v) => setOrgForm((f) => ({ ...f, primary_colour: v }))} />
            <ColourField label="Secondary colour" value={orgForm.secondary_colour} onChange={(v) => setOrgForm((f) => ({ ...f, secondary_colour: v }))} />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <LogoUploadField label="Main logo (app/web)" currentUrl={orgForm.logo_url} onUpload={(url) => setOrgForm((f) => ({ ...f, logo_url: url }))} />
            <LogoUploadField label="Document logo (PDF header)" currentUrl={orgForm.document_logo_url} onUpload={(url) => setOrgForm((f) => ({ ...f, document_logo_url: url }))} />
          </div>

          <div>
            <label htmlFor="2d3b-confidentiality-notice-document-fo" className="text-xs font-semibold text-slate-700 block mb-1">Confidentiality notice (document footer)</label>
            <textarea id="2d3b-confidentiality-notice-document-fo" rows={3} value={orgForm.confidentiality_notice} onChange={(e) => setOrgForm((f) => ({ ...f, confidentiality_notice: e.target.value }))} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>

          <Button onClick={saveOrg} disabled={updateOrg.isPending}>
            <Save className="h-4 w-4 mr-2" />{updateOrg.isPending ? "Saving…" : "Save Organisation Branding"}
          </Button>
        </CardContent>
      </Card>

      {/* Home branding */}
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Building className="h-4 w-4 text-blue-600" />Home Details &amp; Contacts</CardTitle></CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-2 gap-4">
            {([
              { label: "Home name", key: "home_name" },
              { label: "Home address", key: "home_address" },
              { label: "Ofsted URN", key: "ofsted_urn" },
              { label: "Registered Manager name", key: "registered_manager_name" },
              { label: "Responsible Individual name", key: "responsible_individual_name" },
              { label: "Emergency contact", key: "emergency_contact" },
              { label: "Safeguarding contact", key: "safeguarding_contact" },
              { label: "LADO contact", key: "lado_contact" },
              { label: "Local Authority contact", key: "local_authority_contact" },
              { label: "Police contact", key: "police_contact" },
            ] as { label: string; key: keyof typeof homeForm2 }[]).map(({ label, key }) => (
              <div key={key}>
                <label className="text-xs font-semibold text-slate-700 block mb-1">{label}</label>
                <Input value={homeForm2[key]} onChange={(e) => setHomeForm2((f) => ({ ...f, [key]: e.target.value }))} />
              </div>
            ))}
          </div>

          <LogoUploadField label="Home logo override (replaces org logo on home-specific documents)" currentUrl={homeForm2.logo_override_url} onUpload={(url) => setHomeForm2((f) => ({ ...f, logo_override_url: url }))} />

          <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 flex gap-3 text-sm text-amber-800">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>Ofsted URN, safeguarding contact and Responsible Individual name are required for Regulation 45 and Annex A documents. Missing details are flagged on document export.</span>
          </div>

          <Button onClick={saveHome} disabled={updateHome.isPending}>
            <Save className="h-4 w-4 mr-2" />{updateHome.isPending ? "Saving…" : "Save Home Branding"}
          </Button>
        </CardContent>
      </Card>

      {/* System branding — super admin only */}
      {isSuperAdmin && (
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Palette className="h-4 w-4 text-purple-600" />Cara System Branding <Badge className="text-[9px] bg-purple-100 text-purple-700 rounded-full ml-1">Super Admin</Badge></CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-3 gap-4">
              <ColourField label="System primary" value={sysForm.primary_colour} onChange={(v) => setSysForm((f) => ({ ...f, primary_colour: v }))} />
              <ColourField label="System secondary" value={sysForm.secondary_colour} onChange={(v) => setSysForm((f) => ({ ...f, secondary_colour: v }))} />
              <ColourField label="System accent" value={sysForm.accent_colour} onChange={(v) => setSysForm((f) => ({ ...f, accent_colour: v }))} />
            </div>
            <div>
              <label htmlFor="2d3b-default-footer-text" className="text-xs font-semibold text-slate-700 block mb-1">Default footer text</label>
              <Input id="2d3b-default-footer-text" value={sysForm.default_footer_text} onChange={(e) => setSysForm((f) => ({ ...f, default_footer_text: e.target.value }))} />
            </div>
            <div>
              <label htmlFor="2d3b-support-email" className="text-xs font-semibold text-slate-700 block mb-1">Support email</label>
              <Input id="2d3b-support-email" type="email" value={sysForm.support_email} onChange={(e) => setSysForm((f) => ({ ...f, support_email: e.target.value }))} />
            </div>
            <Button onClick={saveSystem} disabled={updateSystem.isPending}>
              <Save className="h-4 w-4 mr-2" />{updateSystem.isPending ? "Saving…" : "Save System Branding"}
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Branding audit log */}
      <Card>
        <CardHeader>
          <button className="flex w-full items-center justify-between text-left" onClick={() => setShowAudit((v) => !v)}>
            <CardTitle className="flex items-center gap-2 text-base"><Clock className="h-4 w-4" />Branding Change Log</CardTitle>
            {showAudit ? <ChevronUp className="h-4 w-4 text-slate-400" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}
          </button>
        </CardHeader>
        {showAudit && (
          <CardContent>
            {auditQ.isLoading ? (
              <div className="text-sm text-slate-400">Loading…</div>
            ) : !auditQ.data?.length ? (
              <div className="text-sm text-slate-400">No changes recorded yet.</div>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {auditQ.data.map((entry) => (
                  <div key={entry.id} className="rounded-xl bg-slate-50 px-4 py-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-800">{entry.field_name}</span>
                      <span className="text-slate-400">{new Date(entry.created_at).toLocaleString()}</span>
                    </div>
                    <div className="flex gap-2 mt-0.5">
                      <Badge className="text-[9px] rounded-full bg-slate-100 text-slate-600 capitalize">{entry.target_type}</Badge>
                      <span className="text-slate-500">{entry.previous_value ?? "—"} → {entry.new_value ?? "—"}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        )}
      </Card>
    </div>
  );
}

export default function SettingsPage() {
  const { currentUser } = useAuthContext();
  const staffQ = useStaff();
  const allStaff = (staffQ.data?.data ?? []).filter((s) => s.is_active);
  const me = allStaff.find((s) => s.id === (currentUser?.id ?? currentUserId()));
  const homeQ = useQuery({
    queryKey: ["home-profile"],
    queryFn: () => api.get<{ data: { home: { name: string; address: string; ofsted_urn: string } | null } }>("/home-profile").then((r) => r.data),
  });
  const home = homeQ.data?.home;

  const [tab, setTab] = useState<SettingsTab>("profile");

  return (
    <PageShell title="Settings" subtitle="Account, home configuration, and preferences" caraContext={{ pageTitle: "Settings", sourceType: "general" }} showQuickCreate={false} actions={<CaraStudioQuickActionButton context={{ record_type: "uploaded_document" }} />}>
      <div className="flex gap-6">
        <aside className="w-52 shrink-0">
          <nav className="space-y-0.5">
            {TABS_CFG.map(({ id, label, icon: Icon }) => (
              <button key={id} onClick={() => setTab(id)} className={cn("w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors text-left", tab === id ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900")}>
                <Icon className="h-4 w-4 shrink-0" />{label}
              </button>
            ))}
          </nav>
        </aside>

        <div className="flex-1 min-w-0 space-y-5">

          {tab === "profile" && (
            <Card>
              <CardHeader><CardTitle>My Profile</CardTitle></CardHeader>
              <CardContent className="space-y-6">
                {staffQ.isLoading ? (
                  <p className="text-sm text-slate-500">Loading…</p>
                ) : !me ? (
                  <p className="text-sm text-slate-500">Your staff record couldn&apos;t be loaded.</p>
                ) : (
                  <>
                    <div className="flex items-center gap-5">
                      <Avatar name={me.full_name} src={me.avatar_url} size="xl" />
                      <div>
                        <div className="text-lg font-bold text-slate-900">{me.full_name}</div>
                        <div className="text-sm text-slate-500">{me.job_title}</div>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <Fact label="Email" value={me.email} />
                      <Fact label="Phone" value={me.phone} />
                      <Fact label="Payroll ID" value={me.payroll_id} />
                      <Fact label="Role" value={ROLE_LABELS[me.role]} />
                    </div>
                    <NotYet>These come from your staff record and can&apos;t be changed here yet. If something is wrong, tell your manager.</NotYet>
                  </>
                )}
              </CardContent>
            </Card>
          )}

          {tab === "home" && (
            <Card>
              <CardHeader><CardTitle>Home Details</CardTitle></CardHeader>
              <CardContent className="space-y-6">
                {homeQ.isLoading ? (
                  <p className="text-sm text-slate-500">Loading…</p>
                ) : !home ? (
                  <p className="text-sm text-slate-500">{homeQ.isError ? "The home's details couldn't be loaded." : "This home hasn't been set up in Cara yet."}</p>
                ) : (
                  <div className="grid grid-cols-2 gap-4">
                    <Fact label="Home name" value={home.name} />
                    <Fact label="Ofsted URN" value={home.ofsted_urn} />
                    <Fact label="Address" value={home.address} />
                  </div>
                )}
                <NotYet>The home&apos;s details can&apos;t be changed here yet.</NotYet>
              </CardContent>
            </Card>
          )}

          {tab === "notifications" && (
            <Card>
              <CardHeader><CardTitle>Notification Preferences</CardTitle></CardHeader>
              <CardContent>
                <NotYet>You can&apos;t choose which alerts you get yet. Every alert meant for you appears under the bell at the top of the screen.</NotYet>
              </CardContent>
            </Card>
          )}

          {tab === "security" && (
            <Card>
              <CardHeader><CardTitle>Password</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                {isLiveTenant() ? (
                  <Button asChild><Link href="/auth/reset-password"><Lock className="h-4 w-4 mr-2" />Change my password</Link></Button>
                ) : (
                  <p className="text-sm text-slate-500">The demo has no passwords.</p>
                )}
                <p className="text-sm text-slate-500">If you think somebody else has got into your account, or you have lost a phone or laptop you were signed in on, tell your manager straight away.</p>
              </CardContent>
            </Card>
          )}

          {tab === "roles" && (
            <Card>
              <CardHeader><CardTitle>Roles</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <NotYet>This shows what each person can do in Cara now. Roles can&apos;t be changed here yet.</NotYet>
                {allStaff.map((staff) => (
                  <div key={staff.id} className="flex items-center gap-4 rounded-xl bg-slate-50 px-4 py-3">
                    <Avatar name={staff.full_name} size="sm" />
                    <div className="flex-1">
                      <div className="text-sm font-medium text-slate-900">{staff.full_name}</div>
                      <div className="text-xs text-slate-400">{staff.email}</div>
                    </div>
                    <span className="text-xs text-slate-700">{ROLE_LABELS[staff.role]}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {tab === "integrations" && <IntegrationsTab />}

          {tab === "branding" && (
            <>
              {isLiveTenant() && <NotYet>Branding isn&apos;t kept permanently yet. It goes back to the standard look whenever Cara is updated.</NotYet>}
              <BrandingTab />
            </>
          )}

        </div>
      </div>
      <CareEventsPanel
        title="Care Events — General"
        category="general"
        days={28}
        defaultCollapsed
      />
      <CaraPanel
        mode="assist"
        pageContext="Settings — home configuration, account settings, user preferences, notification settings, branding, integration settings, system administration"
        recordType="uploaded_document"
        className="mt-6"
      />
    </PageShell>
  );
}
