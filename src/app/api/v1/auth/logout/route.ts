import { NextResponse, type NextRequest } from "next/server";
import {
  CSRF_COOKIE_NAME,
  enforceRateLimit,
  extractSessionToken,
  getAuthService,
  requireCsrfProtection,
  requireTrustedOrigin,
  SESSION_COOKIE_NAME,
} from "@/core";
import { mapOrchestrationError } from "../../error-response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    requireTrustedOrigin(request);
    await enforceRateLimit(request, { category: "AUTH_VERIFY" });

    const token = extractSessionToken(request);
    if (token) {
      const session = await getAuthService()
        .validateSessionToken(token)
        .catch(() => null);
      if (session) {
        requireCsrfProtection(request, session);
      }
      await getAuthService().revokeSessionByToken(token);
    }

    const secure = process.env["NODE_ENV"] === "production";
    const response = NextResponse.json({ loggedOut: true }, { status: 200 });
    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: "",
      httpOnly: true,
      sameSite: "lax",
      secure,
      path: "/",
      maxAge: 0,
    });
    response.cookies.set({
      name: CSRF_COOKIE_NAME,
      value: "",
      httpOnly: false,
      sameSite: "lax",
      secure,
      path: "/",
      maxAge: 0,
    });
    return response;
  } catch (error) {
    return mapOrchestrationError(error);
  }
}
