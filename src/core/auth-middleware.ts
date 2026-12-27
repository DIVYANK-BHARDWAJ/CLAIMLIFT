import type { NextRequest } from "next/server";
import { getAuthService, type AuthSessionContext } from "./auth";
import { CoreOrchestrationError } from "./errors";

export const SESSION_COOKIE_NAME = "claimlift_session";

export function extractSessionToken(request: Request | NextRequest): string | null {
  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token.length > 0) return token;
  }

  if ("cookies" in request && typeof request.cookies?.get === "function") {
    const cookieVal = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (cookieVal && cookieVal.trim().length > 0) {
      return cookieVal.trim();
    }
  }

  const rawCookie = request.headers.get("cookie");
  if (rawCookie) {
    for (const part of rawCookie.split(";")) {
      const [name, ...rest] = part.trim().split("=");
      if (name === SESSION_COOKIE_NAME) {
        const val = rest.join("=").trim();
        if (val.length > 0) {
          try {
            return decodeURIComponent(val);
          } catch {
            return null;
          }
        }
      }
    }
  }

  return null;
}

export async function requireAuth(request: Request | NextRequest): Promise<AuthSessionContext> {
  const token = extractSessionToken(request);
  if (!token) {
    throw new CoreOrchestrationError(
      "AUTH_REQUIRED",
      "Authentication required. Connect and sign in with your Stellar Testnet wallet.",
      { httpStatus: 401 },
    );
  }
  return getAuthService().validateSessionToken(token);
}

export async function requireRecipientAuth(
  request: Request | NextRequest,
): Promise<AuthSessionContext> {
  const session = await requireAuth(request);
  if (session.actorType !== "RECIPIENT") {
    throw new CoreOrchestrationError(
      "FORBIDDEN",
      "Recipient wallet authentication is required for this operation.",
      { httpStatus: 403 },
    );
  }
  return session;
}

export async function requireProviderAuth(
  request: Request | NextRequest,
): Promise<AuthSessionContext> {
  const session = await requireAuth(request);
  if (session.actorType !== "PROVIDER" || !session.providerId) {
    throw new CoreOrchestrationError(
      "FORBIDDEN",
      "Provider authorization is required for this operation.",
      { httpStatus: 403 },
    );
  }
  return session;
}

export interface OwnedResource {
  readonly sessionId: string;
  readonly recipientPublicKey: string;
}

/**
 * Verifies that the authenticated session owns the target quote or attempt
 * and that the authenticated wallet public key matches the resource recipient.
 */
export function requireResourceOwner(session: AuthSessionContext, resource: OwnedResource): void {
  if (
    resource.sessionId !== session.sessionId ||
    resource.recipientPublicKey !== session.publicKey
  ) {
    throw new CoreOrchestrationError(
      "RESOURCE_OWNERSHIP_MISMATCH",
      "You do not have permission to access this resource.",
      { httpStatus: 403 },
    );
  }
}
