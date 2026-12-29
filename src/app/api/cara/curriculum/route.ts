// CARA STUDIO — POST /api/cara/curriculum
import { NextResponse, type NextRequest } from "next/server";
import { saving } from "@/lib/http/storage-error";
import { CurriculumRequestSchema, CaraCurriculumMapOutputSchema } from "@/lib/cara-studio/cara-types";
import { generateCaraCurriculumMap } from "@/lib/cara-studio/cara-curriculum-generator";
import { studioActor, loadContext, persistCaraOutput, caraResponse } from "@/lib/cara-studio/cara-studio-service";

export const dynamic = "force-dynamic";

export const POST = saving("This draft", async (req: NextRequest) => {
  const actor = await studioActor(req);
  if (actor instanceof NextResponse) return actor;
  const body = CurriculumRequestSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? "Invalid request" }, { status: 422 });

  const ctx = await loadContext(body.data.childId, body.data.desiredOutcomes.join(" ") || "learning pathway");
  if (!ctx.childId) return NextResponse.json({ error: "Child not found" }, { status: 404 });

  const { output, review } = generateCaraCurriculumMap({ ctx, ...body.data });
  const result = await persistCaraOutput({
    module: "curriculum",
    promptType: "curriculum_map",
    actor,
    childId: ctx.childId,
    title: output.title,
    inputSummary: `weeks=${body.data.timeframeWeeks}; outcomes=${body.data.desiredOutcomes.join(", ")}`,
    schema: CaraCurriculumMapOutputSchema,
    output,
    review,
    enrichWith: ctx.contextText,
  });
  return NextResponse.json({ data: caraResponse(result) }, { status: 201 });
});
