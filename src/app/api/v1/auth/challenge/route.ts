import { NextResponse, type NextRequest } from "next/server";
import { enforceRateLimit, getAuthService, requireTrustedOrigin } from "@/core";
import { mapOrchestrationError, parseStrictJsonObject } from "../../error-response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    requireTrustedOrigin(request);
    await enforceRateLimit(request, { category: "AUTH_CHALLENGE" });

    const body = await parseStrictJsonObject(request, [
      "publicKey",
      "network",
      "domain",
      "purpose",
    ]);
    if (body instanceof NextResponse) return body;

    const publicKey = typeof body["publicKey"] === "string" ? body["publicKey"].trim() : "";
    const network = typeof body["network"] === "string" ? body["network"].trim() : undefined;
    const domain = typeof body["domain"] === "string" ? body["domain"].trim() : undefined;
    const purpose = typeof body["purpose"] === "string" ? body["purpose"].trim() : undefined;

    if (!publicKey) {
      return NextResponse.json(
        {
          error: {
            code: "INVALID_REQUEST",
            message: "Field 'publicKey' is required.",
            retryable: false,
          },
        },
        { status: 400 },
      );
    }

    const challenge = await getAuthService().createChallenge({
      publicKey,
      network,
      domain,
      purpose,
    });
    return NextResponse.json(challenge, { status: 201 });
  } catch (error) {
    return mapOrchestrationError(error);
  }
}
