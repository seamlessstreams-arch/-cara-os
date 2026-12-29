// CARA STUDIO — POST /api/cara/materials
import { NextResponse, type NextRequest } from "next/server";
import { saving } from "@/lib/http/storage-error";
import { MaterialRequestSchema, CaraInteractiveMaterialOutputSchema } from "@/lib/cara-studio/cara-types";
import { generateCaraInteractiveMaterial } from "@/lib/cara-studio/cara-material-generator";
import { studioActor, loadContext, persistCaraOutput, caraResponse } from "@/lib/cara-studio/cara-studio-service";

export const dynamic = "force-dynamic";

export const POST = saving("This draft", async (req: NextRequest) => {
  const actor = await studioActor(req);
  if (actor instanceof NextResponse) return actor;
  const body = MaterialRequestSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? "Invalid request" }, { status: 422 });

  const ctx = await loadContext(body.data.childId, body.data.theme);
  if (!ctx.childId) return NextResponse.json({ error: "Child not found" }, { status: 404 });

  const { output, review } = generateCaraInteractiveMaterial({ ctx, ...body.data });
  const result = await persistCaraOutput({
    module: "material",
    promptType: body.data.materialType,
    actor,
    childId: ctx.childId,
    title: output.title,
    inputSummary: `type=${body.data.materialType}; theme=${body.data.theme}; difficulty=${body.data.difficulty}`,
    schema: CaraInteractiveMaterialOutputSchema,
    output,
    review,
    enrichWith: ctx.contextText,
  });
  return NextResponse.json({ data: caraResponse(result) }, { status: 201 });
});
