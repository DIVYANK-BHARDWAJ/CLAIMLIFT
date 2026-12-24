import { NextResponse, type NextRequest } from "next/server";
import {
  AUTH_SESSION_TTL_MS,
  computeSessionCsrfToken,
  CSRF_COOKIE_NAME,
  enforceRateLimit,
  getAuthService,
  requireTrustedOrigin,
  SESSION_COOKIE_NAME,
} from "@/core";
import { mapOrchestrationError, parseStrictJsonObject } from "../../error-response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    requireTrustedOrigin(request);
    await enforceRateLimit(request, { category: "AUTH_VERIFY" });

    const body = await parseStrictJsonObject(request, [
      "challengeId",
      "publicKey",
      "signature",
      "network",
      "domain",
      "purpose",
    ]);
    if (body instanceof NextResponse) return body;

    const challengeId = typeof body["challengeId"] === "string" ? body["challengeId"].trim() : "";
    const publicKey = typeof body["publicKey"] === "string" ? body["publicKey"].trim() : "";
    const signature = typeof body["signature"] === "string" ? body["signature"].trim() : "";
    const network = typeof body["network"] === "string" ? body["network"].trim() : undefined;
    const domain = typeof body["domain"] === "string" ? body["domain"].trim() : undefined;
    const purpose = typeof body["purpose"] === "string" ? body["purpose"].trim() : undefined;

    if (!challengeId || !publicKey || !signature) {
      return NextResponse.json(
        {
          error: {
            code: "INVALID_AUTH_CHALLENGE",
            message: "Fields 'challengeId', 'publicKey', and 'signature' are required.",
            retryable: false,
          },
        },
        { status: 400 },
      );
    }

    const result = await getAuthService().verifyChallenge({
      challengeId,
      publicKey,
      signature,
      network,
      domain,
      purpose,
    });

    const csrfToken = computeSessionCsrfToken(result.session.sessionId);
    const response = NextResponse.json(
      {
        session: result.session,
        csrfToken,
      },
      { status: 200 },
    );

    const maxAge = Math.floor(AUTH_SESSION_TTL_MS / 1000);
    const secure = process.env["NODE_ENV"] === "production";

    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: result.sessionToken,
      httpOnly: true,
      sameSite: "lax",
      secure,
      path: "/",
      maxAge,
    });

    response.cookies.set({
      name: CSRF_COOKIE_NAME,
      value: csrfToken,
      httpOnly: false,
      sameSite: "lax",
      secure,
      path: "/",
      maxAge,
    });

    return response;
  } catch (error) {
    return mapOrchestrationError(error);
  }
}
