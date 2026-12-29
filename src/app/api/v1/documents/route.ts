// ══════════════════════════════════════════════════════════════════════════════
// CARA — DOCUMENTS BULK ENDPOINT (enriched with receipts & meta)
//
// Returns all documents with read receipts and computed meta:
// total, requires_sign, expiring_soon, expired.
// Replaces catch-all which returned raw Document[] without receipts or meta.
//
// GET /api/v1/documents?category=...&requires_read_sign=true
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";
import { readJsonBody } from "@/lib/http/read-json";
import { todayStr } from "@/lib/utils";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { getRequestIdentity } from "@/lib/auth-guard";
import { DOCUMENT_CATEGORIES } from "@/lib/constants";
import { loading, saving } from "@/lib/http/storage-error";
import { readChoice, readDueDate, readTexts, requireText, textOf } from "@/lib/recording/read-input";

export const dynamic = "force-dynamic";


// Documents are read/written via the dual-mode dal (the documents table on a
// live tenant, the in-memory store in demo). Read receipts read through the dal
// too (findByDocuments), so they populate on a live home rather than staying empty.
export const GET = loading("Documents", async (req: NextRequest) => {
  const today = todayStr();
  const { searchParams } = new URL(req.url);
  const filterCategory = searchParams.get("category");
  const filterRequiresSign = searchParams.get("requires_read_sign");

  const allDocsSource = await dal.documents.findAll();
  let docs = allDocsSource;

  if (filterCategory) {
    docs = docs.filter((d) => d.category === filterCategory);
  }
  if (filterRequiresSign === "true") {
    docs = docs.filter((d) => d.requires_read_sign);
  }

  // Receipts for the home's documents — one live-safe query over their ids
  // (the ids are already home-scoped, so no home-wide store read is needed).
  const allDocIds = allDocsSource.map((d) => d.id);
  const receipts = await dal.documentReadReceipts.findByDocuments(allDocIds);

  // ── Compute meta over ALL documents (not just filtered) ─────────────────
  const allDocs = allDocsSource;

  const thirtyDaysOut = new Date(today + "T00:00:00Z");
  thirtyDaysOut.setUTCDate(thirtyDaysOut.getUTCDate() + 30);
  const thirtyDaysStr = thirtyDaysOut.toISOString().slice(0, 10);

  const requiresSign = allDocs.filter((d) => d.requires_read_sign).length;
  const expiringSoon = allDocs.filter((d) => d.expiry_date && d.expiry_date >= today && d.expiry_date <= thirtyDaysStr).length;
  const expired = allDocs.filter((d) => d.expiry_date && d.expiry_date < today).length;

  return NextResponse.json({
    data: docs,
    receipts,
    meta: {
      total: docs.length,
      requires_sign: requiresSign,
      expiring_soon: expiringSoon,
      expired,
    },
  });
});

// POST /api/v1/documents — register/upload a document. Persists via the
// dual-mode dal (the documents table on a live tenant). Before this the route
// was GET-only, so the upload form had no endpoint to call and silently saved
// nothing.
export const POST = saving("This document", async (req: NextRequest) => {
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;

  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const doc = await dal.documents.create({
    title: requireText(body.title, "A document title"),
    category: readChoice(body.category, DOCUMENT_CATEGORIES, "type of document"),
    description: textOf(body.description) || null,
    file_url: textOf(body.file_url),
    file_name: textOf(body.file_name),
    file_size: Number(body.file_size) || 0,
    mime_type: textOf(body.mime_type),
    tags: readTexts(body.tags),
    expiry_date: readDueDate(body.expiry_date, "The expiry date"),
    requires_read_sign: body.requires_read_sign === true,
    version: 1,
    created_by: identity.userId,
  });
  if (doc) auditFromRequest(req, { entityType: "document", entityId: doc.id, action: "create", performedBy: identity.userId });
  return NextResponse.json({ data: doc }, { status: 201 });
});
