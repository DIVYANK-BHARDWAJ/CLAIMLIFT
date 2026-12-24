import type { PrismaClient } from "@prisma/client";
import { CoreOrchestrationError } from "@/core/errors";
import { mapDatabaseError } from "./errors";

export interface StoredAuthChallenge {
  readonly id: string;
  readonly nonce: string;
  readonly publicKey: string;
  readonly network: string;
  readonly domain: string;
  readonly purpose: string;
  readonly challengeMessage: string;
  readonly issuedAt: Date;
  readonly expiresAt: Date;
  readonly consumedAt: Date | null;
}

export interface StoredAuthSession {
  readonly id: string;
  readonly tokenHash: string;
  readonly publicKey: string;
  readonly actorType: "RECIPIENT" | "PROVIDER";
  readonly providerId: string | null;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
  readonly lastSeenAt: Date;
}

export function createPostgresAuthRepository(prisma: PrismaClient) {
  return {
    async createChallenge(
      input: Omit<StoredAuthChallenge, "consumedAt">,
    ): Promise<StoredAuthChallenge> {
      try {
        const row = await prisma.authChallenge.create({
          data: {
            id: input.id,
            nonce: input.nonce,
            publicKey: input.publicKey,
            network: input.network,
            domain: input.domain,
            purpose: input.purpose,
            challengeMessage: input.challengeMessage,
            issuedAt: input.issuedAt,
            expiresAt: input.expiresAt,
          },
        });
        return row;
      } catch (error) {
        throw mapDatabaseError(error, "Failed to create authentication challenge.");
      }
    },

    async getChallengeById(id: string): Promise<StoredAuthChallenge | null> {
      try {
        return await prisma.authChallenge.findUnique({ where: { id } });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to fetch authentication challenge.");
      }
    },

    /**
     * Atomically consumes a challenge and creates an authenticated session.
     * Prevents concurrent replay of the same challenge.
     */
    async consumeChallengeAndCreateSession(input: {
      readonly challengeId: string;
      readonly now: Date;
      readonly session: {
        readonly id: string;
        readonly tokenHash: string;
        readonly publicKey: string;
        readonly actorType: "RECIPIENT" | "PROVIDER";
        readonly providerId: string | null;
        readonly expiresAt: Date;
      };
    }): Promise<StoredAuthSession> {
      try {
        return await prisma.$transaction(async (tx) => {
          const updated = await tx.authChallenge.updateMany({
            where: {
              id: input.challengeId,
              consumedAt: null,
              expiresAt: { gt: input.now },
            },
            data: { consumedAt: input.now },
          });

          if (updated.count !== 1) {
            const existing = await tx.authChallenge.findUnique({
              where: { id: input.challengeId },
            });
            if (!existing) {
              throw new CoreOrchestrationError(
                "INVALID_AUTH_CHALLENGE",
                "Authentication challenge was not found.",
                { httpStatus: 401 },
              );
            }
            if (existing.consumedAt !== null) {
              throw new CoreOrchestrationError(
                "AUTH_CHALLENGE_ALREADY_USED",
                "Authentication challenge has already been used.",
                { httpStatus: 401 },
              );
            }
            throw new CoreOrchestrationError(
              "AUTH_CHALLENGE_EXPIRED",
              "Authentication challenge has expired.",
              { httpStatus: 401 },
            );
          }

          const created = await tx.authSession.create({
            data: {
              id: input.session.id,
              tokenHash: input.session.tokenHash,
              publicKey: input.session.publicKey,
              actorType: input.session.actorType,
              providerId: input.session.providerId,
              createdAt: input.now,
              expiresAt: input.session.expiresAt,
              lastSeenAt: input.now,
            },
          });

          return {
            ...created,
            actorType: created.actorType as "RECIPIENT" | "PROVIDER",
          };
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to verify authentication challenge.");
      }
    },

    async getSessionByTokenHash(tokenHash: string): Promise<StoredAuthSession | null> {
      try {
        const row = await prisma.authSession.findUnique({
          where: { tokenHash },
        });
        if (!row) return null;
        return {
          ...row,
          actorType: row.actorType as "RECIPIENT" | "PROVIDER",
        };
      } catch (error) {
        throw mapDatabaseError(error, "Failed to look up authentication session.");
      }
    },

    async touchSession(sessionId: string, now: Date): Promise<void> {
      try {
        await prisma.authSession.update({
          where: { id: sessionId },
          data: { lastSeenAt: now },
        });
      } catch {
        // Non-critical timestamp update
      }
    },

    async revokeSession(sessionId: string, now: Date): Promise<void> {
      try {
        await prisma.authSession.updateMany({
          where: { id: sessionId, revokedAt: null },
          data: { revokedAt: now },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to revoke authentication session.");
      }
    },

    async findActiveProviderByPublicKey(publicKey: string) {
      try {
        return await prisma.provider.findFirst({
          where: { publicKey, status: "ACTIVE", network: "TESTNET" },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to look up provider identity.");
      }
    },
  };
}

export type PostgresAuthRepository = ReturnType<typeof createPostgresAuthRepository>;
