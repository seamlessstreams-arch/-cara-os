/**
 * Unified data layer entry point
 *
 * Exports `db` — the same interface whether Supabase is enabled or not.
 *
 * When NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set,
 * all care event pipeline reads/writes go to Supabase.
 *
 * Otherwise, the in-memory store is used (development / demo mode).
 *
 * API routes should:
 *   import { db, careEventsDb } from "@/lib/db"
 *   (not @/lib/db/store directly)
 *
 * For the care events pipeline specifically, use careEventsDb which
 * automatically switches to Supabase when credentials are present.
 */

export { db } from "./store";

// Async dual-mode DAL (Supabase-ready)
export { dal, genericTable } from "./dal";

import {
  sbCareEvents,
  sbCareEventRoutes,
  sbCareEventJobs,
  sbCareEventAuditLog,
  sbReg45EvidenceQueue,
  sbAnnexAEvidenceQueue,
  sbChildDailySummaries,
  sbNotifications,
} from "@/lib/supabase/care-events";
import { sbReg44Reports } from "@/lib/supabase/reg44-reports";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { db as memDb } from "./store";
import { isSupabaseEnabled } from "@/lib/supabase/server";
import type { CareEventStatus } from "@/types/care-events";
export { isSupabaseEnabled };

/**
 * Care events database interface — switches between Supabase and in-memory
 * based on whether Supabase credentials are configured.
 *
 * All methods are async. In-memory methods are wrapped in Promise.resolve().
 */
export const careEventsDb = {
  careEvents: isSupabaseEnabled()
    ? sbCareEvents
    : {
        findAll: async () => memDb.careEvents.findAll(),
        findById: async (id: string) => memDb.careEvents.findById(id) ?? null,
        findCurrent: async () => memDb.careEvents.findCurrent(),
        findByChild: async (childId: string) => memDb.careEvents.findByChild(childId),
        findByStatus: async (status: Parameters<typeof memDb.careEvents.findByStatus>[0]) =>
          memDb.careEvents.findByStatus(status),
        findNeedingManagerReview: async () => memDb.careEvents.findNeedingManagerReview(),
        findForReg40: async () => memDb.careEvents.findForReg40(),
        create: async (data: Parameters<typeof memDb.careEvents.create>[0]) =>
          memDb.careEvents.create(data),
        patch: async (id: string, data: Parameters<typeof memDb.careEvents.patch>[1]) =>
          memDb.careEvents.patch(id, data),
        transition: async (id: string, from: CareEventStatus[], data: Parameters<typeof memDb.careEvents.patch>[1]) => {
          const current = memDb.careEvents.findById(id);
          return current && from.includes(current.status) ? memDb.careEvents.patch(id, data) : null;
        },
      },

  careEventRoutes: isSupabaseEnabled()
    ? sbCareEventRoutes
    : {
        findByCareEvent: async (careEventId: string) =>
          memDb.careEventRoutes.findByCareEvent(careEventId),
        findFailed: async () => memDb.careEventRoutes.findFailed(),
        upsert: async (data: Parameters<typeof memDb.careEventRoutes.upsert>[0]) =>
          memDb.careEventRoutes.upsert(data),
        patch: async (id: string, data: Parameters<typeof memDb.careEventRoutes.patch>[1]) =>
          memDb.careEventRoutes.patch(id, data),
      },

  careEventJobs: isSupabaseEnabled()
    ? sbCareEventJobs
    : {
        findAll: async () => memDb.careEventJobs.findAll(),
        findPending: async () => memDb.careEventJobs.findPending(),
        findFailed: async () => memDb.careEventJobs.findFailed(),
        upsert: async (data: Parameters<typeof memDb.careEventJobs.upsert>[0]) =>
          memDb.careEventJobs.upsert(data),
        patch: async (id: string, data: Parameters<typeof memDb.careEventJobs.patch>[1]) =>
          memDb.careEventJobs.patch(id, data),
      },

  careEventAuditLog: isSupabaseEnabled()
    ? sbCareEventAuditLog
    : {
        findAll: async () => memDb.careEventAuditLog.findAll(),
        findCreated: async (limit: number) =>
          memDb.careEventAuditLog.findAll()
            .filter((entry) => entry.action === "care_event_created")
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .slice(0, limit),
        findByCareEvent: async (careEventId: string) =>
          memDb.careEventAuditLog.findByCareEvent(careEventId),
        append: async (data: Parameters<typeof memDb.careEventAuditLog.append>[0]) =>
          memDb.careEventAuditLog.append(data),
      },

  reg45EvidenceQueue: isSupabaseEnabled()
    ? sbReg45EvidenceQueue
    : {
        findAll: async () => memDb.reg45EvidenceQueue.findAll(),
        findByHome: async () => memDb.reg45EvidenceQueue.findByHome(),
        findPending: async () => memDb.reg45EvidenceQueue.findPending(),
        upsert: async (data: Parameters<typeof memDb.reg45EvidenceQueue.upsert>[0]) =>
          memDb.reg45EvidenceQueue.upsert(data),
        patch: async (id: string, data: Parameters<typeof memDb.reg45EvidenceQueue.patch>[1]) =>
          memDb.reg45EvidenceQueue.patch(id, data),
      },

  annexAEvidenceQueue: isSupabaseEnabled()
    ? sbAnnexAEvidenceQueue
    : {
        findAll: async () => memDb.annexAEvidenceQueue.findAll(),
        findPending: async () => memDb.annexAEvidenceQueue.findPending(),
        upsert: async (data: Parameters<typeof memDb.annexAEvidenceQueue.upsert>[0]) =>
          memDb.annexAEvidenceQueue.upsert(data),
        patch: async (id: string, data: Parameters<typeof memDb.annexAEvidenceQueue.patch>[1]) =>
          memDb.annexAEvidenceQueue.patch(id, data),
      },

  childDailySummaries: isSupabaseEnabled()
    ? sbChildDailySummaries
    : {
        findAll: async () => memDb.childDailySummaries.findAll(),
        findByChild: async (childId: string) =>
          memDb.childDailySummaries.findByChild(childId),
        findByDate: async (date: string) =>
          memDb.childDailySummaries.findByDate(date),
        upsert: async (data: Parameters<typeof memDb.childDailySummaries.upsert>[0]) =>
          memDb.childDailySummaries.upsert(data),
      },

  notifications: isSupabaseEnabled()
    ? sbNotifications
    : {
        findByRecipient: async (recipientId: string, unreadOnly = false) =>
          unreadOnly
            ? memDb.notifications.findAll().filter(
                (n) => n.recipient_id === recipientId && !n.read
              )
            : memDb.notifications.findAll().filter((n) => n.recipient_id === recipientId),
        create: async (data: Parameters<typeof memDb.notifications.create>[0]) =>
          memDb.notifications.create(data),
        markRead: async (id: string) => {
          memDb.notifications.patch(id, { read: true, read_at: new Date().toISOString() });
        },
        markAllRead: async (recipientId: string) => {
          memDb.notifications
            .findAll()
            .filter((n) => n.recipient_id === recipientId && !n.read)
            .forEach((n) => memDb.notifications.patch(n.id, { read: true, read_at: new Date().toISOString() }));
        },
      },
};

/**
 * Returns the home_id to use for all operations.
 *
 * In production this will be resolved from the authenticated session.
 * During in-memory mode, returns the seed home_id.
 *
 * TODO: Replace with auth session lookup once Supabase Auth is wired.
 */
export function getHomeId(): string {
  return process.env.SEED_HOME_ID ?? tenantHomeId();
}

/**
 * Returns the home UUID for Supabase queries.
 * This is the fixed UUID used in migration 004.
 */
export function getSupabaseHomeId(): string {
  return process.env.SUPABASE_HOME_ID ?? "a0000000-0000-0000-0000-000000000001";
}

/**
 * Persisted Regulation 44 reports — switches between Supabase
 * (reg44_reports + append-only reg44_report_audit) and the in-memory store.
 *
 * The in-memory store is emptied on a live tenant and the container restarts
 * on every deploy, so before this existed a signed, locked Reg 44 report
 * survived until the next merge to main. All methods are async.
 */
export const reg44ReportsDb = isSupabaseEnabled()
  ? sbReg44Reports
  : {
      findAll: async (homeId?: string) => memDb.reg44Reports.findAll(homeId),
      findById: async (id: string) => memDb.reg44Reports.findById(id),
      findByHomeMonth: async (homeId: string, month: string) => memDb.reg44Reports.findByHomeMonth(homeId, month),
      create: async (r: Parameters<typeof memDb.reg44Reports.create>[0]) => memDb.reg44Reports.create(r),
      update: async (id: string, r: Parameters<typeof memDb.reg44Reports.update>[1]) => memDb.reg44Reports.update(id, r),
    };
