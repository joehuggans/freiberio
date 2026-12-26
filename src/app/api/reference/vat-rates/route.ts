/**
 * @file Public BMF exchange-rate proxy for src/lib/exchange.ts. The browser selects
 * the month and currency locally.
 */

import { bmfSource, readBmf } from "@/lib/exchange";

/**
 * Always fetch the whole public dataset. No request parameter or user data is
 * forwarded.
 * @returns Parsed rates or a 503 with an empty object so manual entry remains
 * available.
 */
export async function GET() {
  try {
    const response = await fetch(bmfSource, {
      next: { revalidate: 21600 },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (response.ok) {
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength < 1000000)
        return Response.json(
          readBmf(new TextDecoder("windows-1252").decode(bytes)),
          { headers: { "Cache-Control": "public, max-age=3600" } },
        );
    }
  } catch {
    /* Allow independent manual entry during publication gaps or service outages. */
  }
  return Response.json({}, { status: 503 });
}
