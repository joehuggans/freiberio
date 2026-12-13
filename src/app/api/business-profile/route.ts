import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { getWorkspace } from "@/lib/workspace";
import { db } from "@/lib/db";
import { businessProfileSchema } from "@/lib/billing-validation";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
function failure(error: unknown) {
  if (error instanceof ZodError)
    return json(
      { error: error.issues[0]?.message ?? "Check your details." },
      400,
    );
  if (error instanceof SyntaxError)
    return json({ error: "Invalid request." }, 400);
  // Profile fields can contain tax and payment information; do not log payloads.
  console.error("Business profile request failed");
  return json(
    {
      error: "Could not save or load your business profile. Please try again.",
    },
    500,
  );
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await getWorkspace(req.headers);
    if (!ctx) return json({ error: "Please sign in." }, 401);
    const profile = await db.businessProfile.findUnique({
      where: { workspaceId: ctx.workspaceId },
    });
    return json({ profile });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    if (
      req.headers.get("origin") !== new URL(process.env.BETTER_AUTH_URL!).origin
    )
      return json({ error: "Invalid request origin." }, 403);
    const ctx = await getWorkspace(req.headers);
    if (!ctx) return json({ error: "Please sign in." }, 401);
    const data = businessProfileSchema.parse(await req.json());
    const profile = await db.businessProfile.upsert({
      where: { workspaceId: ctx.workspaceId },
      create: { workspaceId: ctx.workspaceId, ...data },
      update: data,
    });
    return json({ profile });
  } catch (error) {
    return failure(error);
  }
}
