// ══════════════════════════════════════════════════════════════════════════════
// CARA — Cara PRACTICE LIBRARY API (prompt bank + workflow templates)
// GET   /api/v1/cara-prompt-bank → prompt bank (core + custom) + workflow
//                                  checklists per incident type (read-only view)
// POST  /api/v1/cara-prompt-bank → add a CUSTOM prompt (merges into live
//                                  Incident Mode when active)
// PATCH /api/v1/cara-prompt-bank → toggle a custom prompt's is_active / delete
//
// Core prompts and workflows are versioned in code (consistent, reviewable);
// custom prompts let a home add its own house style on top.
// ══════════════════════════════════════════════════════════════════════════════

export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { dal } from "@/lib/db";
import { generateId } from "@/lib/utils";
import { INCIDENT_TYPES, buildWorkflowChecklist, defaultPromptBank, type PromptBankEntry } from "@/lib/cara-incident/cara-incident-engine";
import { logIncidentAudit } from "@/lib/cara-incident/incident-service";
import { saving } from "@/lib/http/storage-error";
import { readJsonBody } from "@/lib/http/read-json";

const CATEGORIES = ["co_regulation", "deescalation", "restorative", "safeguarding", "recording", "child_voice", "manager_oversight", "staff_reflection", "compliance", "post_incident_learning"];  // seed-actor-ok: keywork/prompt category, not a person

/** Cara's own prompts, then the ones this home has added. */
async function allPrompts(): Promise<PromptBankEntry[]> {
  return [...defaultPromptBank(), ...(await dal.caraPromptBank.findAll()).filter((p) => p.custom)];
}

export async function GET() {
  const bank = await allPrompts();
  const workflows = INCIDENT_TYPES.map((t) => ({ ...t, steps: buildWorkflowChecklist(t.key) }));
  return NextResponse.json({ data: { bank, categories: CATEGORIES, incident_types: INCIDENT_TYPES, workflows } });
}

export const POST = saving("This prompt", async (req: NextRequest) => {
  const auth = await getRequestIdentity(req);
  if (auth instanceof NextResponse) return auth;
  const __parsed2 = await readJsonBody(req);
  if (!__parsed2.ok) return __parsed2.response;
  const body = (__parsed2.data);
  const prompt_text = String(body.prompt_text ?? "").trim();
  const category = CATEGORIES.includes(String(body.category)) ? String(body.category) : "co_regulation";
  const incident_type = INCIDENT_TYPES.some((t) => t.key === body.incident_type) ? String(body.incident_type) : null;

  if (!prompt_text) return NextResponse.json({ ok: false, error: "Write the prompt first." }, { status: 400 });
  if (prompt_text.length > 140) return NextResponse.json({ ok: false, error: "Keep prompts short — under 140 characters, calm and scannable." }, { status: 400 });

  const now = new Date().toISOString();
  const entry: PromptBankEntry = {
    id: generateId("pbc"),
    category,
    title: body.title ? String(body.title) : null,
    prompt_text,
    incident_type,
    risk_level: null,
    is_active: true,
    custom: true,
    created_at: now,
    updated_at: now,
  };
  await dal.caraPromptBank.create(entry);
  await logIncidentAudit({ action_type: "human_edit_made", user_id: auth.userId, source_id: entry.id, note: `prompt-bank add category=${category}` });
  return NextResponse.json({ ok: true, data: entry }, { status: 201 });
});

export const PATCH = saving("This change", async (req: NextRequest) => {
  const auth = await getRequestIdentity(req);
  if (auth instanceof NextResponse) return auth;
  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = (__parsed.data);
  const id = String(body.id ?? "").trim();
  const entry = (await allPrompts()).find((p) => p.id === id);
  if (!entry) return NextResponse.json({ ok: false, error: "Prompt not found." }, { status: 404 });
  if (!entry.custom) return NextResponse.json({ ok: false, error: "Core prompts are versioned in code and can't be edited here." }, { status: 400 });

  if (body.remove === true) {
    await dal.caraPromptBank.remove(id);
  } else if (typeof body.is_active === "boolean") {
    await dal.caraPromptBank.setActive(id, body.is_active);
  } else {
    return NextResponse.json({ ok: false, error: "Nothing to change." }, { status: 400 });
  }
  await logIncidentAudit({ action_type: "human_edit_made", user_id: auth.userId, source_id: id, note: body.remove ? "prompt-bank remove" : `prompt-bank active=${body.is_active}` });
  return NextResponse.json({ ok: true });
});
