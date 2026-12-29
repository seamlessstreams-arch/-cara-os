// ══════════════════════════════════════════════════════════════════════════════
// API: POST /api/cara/execute — Execute an AI task
//
// End-to-end: authenticate → classify → redact → route → execute → log → respond
// Never exposes raw provider errors. Returns structured CaraTaskResult.
// ══════════════════════════════════════════════════════════════════════════════

import { readActorBody } from "@/lib/http/read-actor";
import { errorStatus } from "@/lib/http/error-message";
import { NextRequest, NextResponse } from "next/server";
import { CaraModelRouter } from "@/lib/cara/router/model-router";
import { CaraAuditLogger } from "@/lib/cara/audit/audit-logger";
import { CaraApprovalEngine } from "@/lib/cara/approval/approval-engine";
import { CaraCostControlService } from "@/lib/cara/cost/cost-control";
import { sanitiseErrorForClient } from "@/lib/cara/core/errors";
import type { CaraTaskRequest } from "@/lib/cara/core/types";
import { routerRoleFor } from "@/lib/cara/rbac/ai-permissions";

const router = new CaraModelRouter();
const auditLogger = new CaraAuditLogger();
const approvalEngine = new CaraApprovalEngine();
const costControl = new CaraCostControlService();

export async function POST(req: NextRequest) {
  try {
    const __jb0 = await readActorBody(req, routerRoleFor); if (!__jb0.ok) return __jb0.response; const body = __jb0.data;

    // Validate required fields
    if (!body.taskType || !body.prompt || !body.userId || !body.userRole || !body.organisationId) {
      return NextResponse.json(
        { error: "Missing required fields: taskType, prompt, userId, userRole, organisationId" },
        { status: 400 },
      );
    }

    const taskRequest: CaraTaskRequest = {
      taskType: body.taskType,
      userId: body.userId,
      userRole: body.userRole,
      organisationId: body.organisationId,
      homeId: body.homeId,
      childId: body.childId,
      staffId: body.staffId,
      prompt: body.prompt,
      systemPrompt: body.systemPrompt,
      context: body.context,
      options: body.options,
      metadata: body.metadata,
    };

    // Execute task through router
    const result = await router.executeTask(taskRequest);

    // Log audit trail
    auditLogger.logTaskExecution(taskRequest, result);

    // Record cost
    costControl.recordUsage({
      organisationId: taskRequest.organisationId,
      homeId: taskRequest.homeId,
      userId: taskRequest.userId,
      provider: result.provider,
      model: result.model,
      inputTokens: result.tokenUsage.promptTokens,
      outputTokens: result.tokenUsage.completionTokens,
      costGBP: result.estimatedCost,
      date: result.generatedAt,
    });

    // Create approval record if needed
    if (result.requiresApproval) {
      approvalEngine.createApprovalRecord(
        result,
        taskRequest.organisationId,
        taskRequest.homeId,
        taskRequest.childId,
      );
    }

    // Return result (never expose raw model outputs for critical tasks without approval)
    return NextResponse.json({
      id: result.id,
      taskType: result.taskType,
      provider: result.provider,
      model: result.model,
      riskLevel: result.riskLevel,
      sensitivityLevel: result.sensitivityLevel,
      output: result.output,
      structuredOutput: result.structuredOutput,
      approvalStatus: result.approvalStatus,
      requiresApproval: result.requiresApproval,
      redactionApplied: result.redactionApplied,
      tokenUsage: result.tokenUsage,
      estimatedCost: result.estimatedCost,
      latencyMs: result.latencyMs,
      generatedAt: result.generatedAt,
      metadata: result.metadata,
    });
  } catch (error) {
    const safe = sanitiseErrorForClient(error);
    const status = errorStatus(error, 500);
    return NextResponse.json({ error: safe.message, code: safe.code }, { status });
  }
}
