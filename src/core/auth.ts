import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { getAuthDomainConfig } from "@/config/env";
import { createPostgresAuthRepository, getPrismaClient, type PostgresAuthRepository } from "@/db";
import { CoreOrchestrationError } from "./errors";

export const AUTH_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const AUTH_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_RECIPIENT_AUTH_PURPOSE = "CLAIMLIFT_SESSION_AUTH" as const;
export const PROVIDER_AUTH_PURPOSE = "CLAIMLIFT_PROVIDER_AUTH" as const;

export type AuthActorType = "RECIPIENT" | "PROVIDER";
export type AuthPurpose = typeof DEFAULT_RECIPIENT_AUTH_PURPOSE | typeof PROVIDER_AUTH_PURPOSE;

export interface AuthSessionContext {
  readonly sessionId: string;
  readonly publicKey: string;
  readonly actorType: AuthActorType;
  readonly providerId: string | null;
  readonly issuedAt: string;
  readonly expiresAt: string;
}

export interface IssuedAuthChallenge {
  readonly challengeId: string;
  readonly nonce: string;
  readonly publicKey: string;
  readonly network: "TESTNET";
  readonly domain: string;
  readonly purpose: AuthPurpose;
  readonly challengeMessage: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
}

export function hashSessionToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

function buildCanonicalChallengeMessage(input: {
  readonly challengeId: string;
  readonly nonce: string;
  readonly publicKey: string;
  readonly network: "TESTNET";
  readonly domain: string;
  readonly purpose: AuthPurpose;
  readonly issuedAt: string;
  readonly expiresAt: string;
}): string {
  return [
    "CLAIMLIFT 2.0 Authentication Challenge",
    `Challenge ID: ${input.challengeId}`,
    `Public Key: ${input.publicKey}`,
    `Network: ${input.network}`,
    `Domain: ${input.domain}`,
    `Purpose: ${input.purpose}`,
    `Nonce: ${input.nonce}`,
    `Issued At: ${input.issuedAt}`,
    `Expires At: ${input.expiresAt}`,
  ].join("\n");
}

function verifyStellarMessageSignature(
  publicKey: string,
  challengeMessage: string,
  signatureBase64: string,
): boolean {
  let keypair: Keypair;
  try {
    keypair = Keypair.fromPublicKey(publicKey);
  } catch {
    return false;
  }

  let signatureBytes: Buffer;
  try {
    signatureBytes = Buffer.from(signatureBase64.trim(), "base64");
  } catch {
    return false;
  }

  if (signatureBytes.length !== 64) {
    return false;
  }

  const rawUtf8Payload = Buffer.from(challengeMessage, "utf8");
  if (keypair.verify(rawUtf8Payload, signatureBytes)) {
    return true;
  }

  // SEP-43 / Freighter signMessage digest format
  const sep43Digest = createHash("sha256")
    .update(`Stellar Signed Message:\n${challengeMessage}`, "utf8")
    .digest();
  return keypair.verify(sep43Digest, signatureBytes);
}

export function createAuthService(deps: {
  readonly repo: PostgresAuthRepository;
  readonly now?: (() => Date) | undefined;
  readonly domain?: string | undefined;
}) {
  const getNow = deps.now ?? (() => new Date());
  const expectedDomain = (deps.domain ?? getAuthDomainConfig()).toLowerCase();

  return {
    async createChallenge(input: {
      readonly publicKey: string;
      readonly network?: string | undefined;
      readonly domain?: string | undefined;
      readonly purpose?: string | undefined;
    }): Promise<IssuedAuthChallenge> {
      const publicKey = input.publicKey.trim();
      if (!StrKey.isValidEd25519PublicKey(publicKey)) {
        throw new CoreOrchestrationError(
          "INVALID_REQUEST",
          "Field 'publicKey' must be a valid Stellar Ed25519 public key (G...).",
          { httpStatus: 400 },
        );
      }

      const network = input.network ?? "TESTNET";
      if (network !== "TESTNET") {
        throw new CoreOrchestrationError(
          "INVALID_AUTH_CHALLENGE",
          "Authentication is restricted to Stellar Testnet.",
          { httpStatus: 400 },
        );
      }

      const domain = (input.domain ?? expectedDomain).trim().toLowerCase();
      if (domain !== expectedDomain) {
        throw new CoreOrchestrationError(
          "INVALID_AUTH_CHALLENGE",
          "Authentication challenge domain does not match server domain.",
          { httpStatus: 400 },
        );
      }

      const purpose = (input.purpose ?? DEFAULT_RECIPIENT_AUTH_PURPOSE) as AuthPurpose;
      if (purpose !== DEFAULT_RECIPIENT_AUTH_PURPOSE && purpose !== PROVIDER_AUTH_PURPOSE) {
        throw new CoreOrchestrationError(
          "INVALID_AUTH_CHALLENGE",
          "Unsupported authentication challenge purpose.",
          { httpStatus: 400 },
        );
      }

      const now = getNow();
      const expiresAt = new Date(now.getTime() + AUTH_CHALLENGE_TTL_MS);
      const challengeId = `chal_${randomUUID()}`;
      const nonce = randomBytes(32).toString("hex");
      const issuedAtIso = now.toISOString();
      const expiresAtIso = expiresAt.toISOString();

      const challengeMessage = buildCanonicalChallengeMessage({
        challengeId,
        nonce,
        publicKey,
        network: "TESTNET",
        domain,
        purpose,
        issuedAt: issuedAtIso,
        expiresAt: expiresAtIso,
      });

      await deps.repo.createChallenge({
        id: challengeId,
        nonce,
        publicKey,
        network: "TESTNET",
        domain,
        purpose,
        challengeMessage,
        issuedAt: now,
        expiresAt,
      });

      return {
        challengeId,
        nonce,
        publicKey,
        network: "TESTNET",
        domain,
        purpose,
        challengeMessage,
        issuedAt: issuedAtIso,
        expiresAt: expiresAtIso,
      };
    },

    async verifyChallenge(input: {
      readonly challengeId: string;
      readonly publicKey: string;
      readonly signature: string;
      readonly network?: string | undefined;
      readonly domain?: string | undefined;
      readonly purpose?: string | undefined;
    }): Promise<{
      readonly session: AuthSessionContext;
      readonly sessionToken: string;
    }> {
      const challengeId = input.challengeId.trim();
      const publicKey = input.publicKey.trim();
      const signature = input.signature.trim();

      if (!challengeId || !StrKey.isValidEd25519PublicKey(publicKey) || !signature) {
        throw new CoreOrchestrationError(
          "INVALID_AUTH_CHALLENGE",
          "Fields 'challengeId', valid 'publicKey', and 'signature' are required.",
          { httpStatus: 400 },
        );
      }

      const network = input.network ?? "TESTNET";
      if (network !== "TESTNET") {
        throw new CoreOrchestrationError(
          "INVALID_AUTH_CHALLENGE",
          "Authentication is restricted to Stellar Testnet.",
          { httpStatus: 401 },
        );
      }

      const domain = (input.domain ?? expectedDomain).trim().toLowerCase();
      if (domain !== expectedDomain) {
        throw new CoreOrchestrationError(
          "INVALID_AUTH_CHALLENGE",
          "Authentication domain mismatch.",
          { httpStatus: 401 },
        );
      }

      const challenge = await deps.repo.getChallengeById(challengeId);
      if (!challenge) {
        throw new CoreOrchestrationError(
          "INVALID_AUTH_CHALLENGE",
          "Authentication challenge was not found.",
          { httpStatus: 401 },
        );
      }

      if (challenge.publicKey !== publicKey) {
        throw new CoreOrchestrationError(
          "INVALID_SIGNATURE",
          "Signer public key does not match the authentication challenge.",
          { httpStatus: 401 },
        );
      }

      if (challenge.network !== network || challenge.domain !== domain) {
        throw new CoreOrchestrationError(
          "INVALID_AUTH_CHALLENGE",
          "Challenge network or domain does not match.",
          { httpStatus: 401 },
        );
      }

      if (input.purpose && challenge.purpose !== input.purpose) {
        throw new CoreOrchestrationError(
          "INVALID_AUTH_CHALLENGE",
          "Challenge purpose does not match.",
          { httpStatus: 401 },
        );
      }

      const now = getNow();
      if (challenge.consumedAt !== null) {
        throw new CoreOrchestrationError(
          "AUTH_CHALLENGE_ALREADY_USED",
          "Authentication challenge has already been used.",
          { httpStatus: 401 },
        );
      }

      if (now.getTime() >= challenge.expiresAt.getTime()) {
        throw new CoreOrchestrationError(
          "AUTH_CHALLENGE_EXPIRED",
          "Authentication challenge has expired.",
          { httpStatus: 401 },
        );
      }

      const validSig = verifyStellarMessageSignature(
        challenge.publicKey,
        challenge.challengeMessage,
        signature,
      );
      if (!validSig) {
        throw new CoreOrchestrationError(
          "INVALID_SIGNATURE",
          "Wallet signature could not be verified against the authentication challenge.",
          { httpStatus: 401 },
        );
      }

      let actorType: AuthActorType = "RECIPIENT";
      let providerId: string | null = null;

      if (challenge.purpose === PROVIDER_AUTH_PURPOSE) {
        const provider = await deps.repo.findActiveProviderByPublicKey(challenge.publicKey);
        if (!provider) {
          throw new CoreOrchestrationError(
            "FORBIDDEN",
            "Public key is not registered as an active Testnet provider.",
            { httpStatus: 403 },
          );
        }
        actorType = "PROVIDER";
        providerId = provider.id;
      }

      const sessionToken = `cl_sess_${randomBytes(32).toString("base64url")}`;
      const tokenHash = hashSessionToken(sessionToken);
      const sessionId = `sess_${randomUUID()}`;
      const expiresAt = new Date(now.getTime() + AUTH_SESSION_TTL_MS);

      const stored = await deps.repo.consumeChallengeAndCreateSession({
        challengeId: challenge.id,
        now,
        session: {
          id: sessionId,
          tokenHash,
          publicKey: challenge.publicKey,
          actorType,
          providerId,
          expiresAt,
        },
      });

      return {
        sessionToken,
        session: {
          sessionId: stored.id,
          publicKey: stored.publicKey,
          actorType: stored.actorType,
          providerId: stored.providerId,
          issuedAt: stored.createdAt.toISOString(),
          expiresAt: stored.expiresAt.toISOString(),
        },
      };
    },

    async validateSessionToken(rawToken: string): Promise<AuthSessionContext> {
      const trimmed = rawToken.trim();
      if (!trimmed.startsWith("cl_sess_") || trimmed.length < 24) {
        throw new CoreOrchestrationError(
          "AUTH_REQUIRED",
          "Valid authentication session required.",
          {
            httpStatus: 401,
          },
        );
      }

      const computedHash = hashSessionToken(trimmed);
      const row = await deps.repo.getSessionByTokenHash(computedHash);
      if (!row) {
        throw new CoreOrchestrationError("AUTH_REQUIRED", "Authentication session not found.", {
          httpStatus: 401,
        });
      }

      const expectedBuf = Buffer.from(row.tokenHash, "hex");
      const actualBuf = Buffer.from(computedHash, "hex");
      if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
        throw new CoreOrchestrationError("AUTH_REQUIRED", "Invalid authentication session.", {
          httpStatus: 401,
        });
      }

      if (row.revokedAt !== null) {
        throw new CoreOrchestrationError(
          "SESSION_REVOKED",
          "Authentication session has been revoked.",
          { httpStatus: 401 },
        );
      }

      const now = getNow();
      if (now.getTime() >= row.expiresAt.getTime()) {
        throw new CoreOrchestrationError(
          "SESSION_EXPIRED",
          "Authentication session has expired. Re-authenticate with your wallet.",
          { httpStatus: 401 },
        );
      }

      await deps.repo.touchSession(row.id, now);

      return {
        sessionId: row.id,
        publicKey: row.publicKey,
        actorType: row.actorType,
        providerId: row.providerId,
        issuedAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
      };
    },

    async revokeSessionByToken(rawToken: string): Promise<void> {
      const trimmed = rawToken.trim();
      if (!trimmed) return;
      const hash = hashSessionToken(trimmed);
      const row = await deps.repo.getSessionByTokenHash(hash);
      if (row) {
        await deps.repo.revokeSession(row.id, getNow());
      }
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;

const globalForAuth = globalThis as typeof globalThis & {
  __claimliftAuthService?: AuthService;
};

export function getAuthService(): AuthService {
  if (!globalForAuth.__claimliftAuthService) {
    const prisma = getPrismaClient();
    const repo = createPostgresAuthRepository(prisma);
    globalForAuth.__claimliftAuthService = createAuthService({ repo });
  }
  return globalForAuth.__claimliftAuthService;
}
