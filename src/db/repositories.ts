import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { CoreOrchestrationError } from "@/core/errors";
import type {
  AttemptLeaseStore,
  AttemptRepository,
  IdempotencyRecord,
  IdempotencyStore,
  QuoteRepository,
  QuoteStatus,
  ReceiptRepository,
  StoredRecoveryAttempt,
  StoredRecoveryQuote,
} from "@/core/ports";
import type {
  AttemptStateTransitionRecord,
  AttemptStatus,
  ClaimSnapshot,
  EligibilityResult,
  RecoveryReceipt,
  StellarNetwork,
} from "@/domain";
import { mapDatabaseError } from "./errors";

const DEFAULT_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

function toQuoteDomain(row: {
  id: string;
  sessionId: string;
  status: string;
  network: string;
  providerId: string;
  providerPublicKey: string;
  recipientPublicKey: string;
  balanceId: string;
  assetCode: string;
  assetIssuer: string;
  grossClaimAmountStroops: bigint;
  xlmFundingStroops: bigint;
  fundingMechanism: string;
  providerCompensationStroops: bigint;
  platformFeeStroops: bigint;
  estimatedNetworkFeeStroops: bigint;
  trustlineReserveDeltaStroops: bigint;
  expectedNetAssetAmountStroops: bigint;
  expectedRemainingSpendableXlmStroops: bigint;
  policyVersion: string;
  createdAt: Date;
  expiresAt: Date;
}): StoredRecoveryQuote {
  return {
    quoteId: row.id,
    sessionId: row.sessionId,
    status: row.status as QuoteStatus,
    network: row.network as StellarNetwork,
    providerId: row.providerId,
    providerPublicKey: row.providerPublicKey,
    recipientPublicKey: row.recipientPublicKey,
    balanceId: row.balanceId,
    asset: {
      code: row.assetCode,
      issuer: row.assetIssuer,
    },
    breakdown: {
      grossClaimAmountStroops: row.grossClaimAmountStroops.toString(),
      xlmFundingStroops: row.xlmFundingStroops.toString(),
      fundingMechanism: row.fundingMechanism as "OUTRIGHT_XLM_TRANSFER",
      providerCompensationStroops: row.providerCompensationStroops.toString(),
      platformFeeStroops: row.platformFeeStroops.toString(),
      estimatedNetworkFeeStroops: row.estimatedNetworkFeeStroops.toString(),
      trustlineReserveDeltaStroops: row.trustlineReserveDeltaStroops.toString(),
      expectedNetAssetAmountStroops: row.expectedNetAssetAmountStroops.toString(),
      expectedRemainingSpendableXlmStroops: row.expectedRemainingSpendableXlmStroops.toString(),
    },
    policyVersion: row.policyVersion,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  };
}

function toAttemptDomain(
  row: {
    id: string;
    sessionId: string;
    idempotencyKey: string;
    requestBodyDigest: string;
    network: string;
    recipientPublicKey: string;
    balanceId: string;
    assetCode: string;
    assetIssuer: string;
    status: string;
    quoteId: string | null;
    recoveryRoute?: string;
    txBodyHash: string | null;
    expectedTxHash: string | null;
    ledgerSequence: number | null;
    lastErrorCode: string | null;
    reconciliationAttempts: number;
    draftTxXdr: string | null;
    recipientSignedTxXdr: string | null;
    signedTxXdr: string | null;
    createdAt: Date;
    updatedAt: Date;
  },
  events: readonly {
    previousState: string | null;
    nextState: string;
    reason: string;
    actorType: string;
    safeMetadata: Prisma.JsonValue | null;
    createdAt: Date;
  }[],
): StoredRecoveryAttempt {
  const history: AttemptStateTransitionRecord[] = events.map((ev) => ({
    from: (ev.previousState as AttemptStatus | null) ?? null,
    to: ev.nextState as AttemptStatus,
    reason: ev.reason,
    actor: ev.actorType as AttemptStateTransitionRecord["actor"],
    timestamp: ev.createdAt.toISOString(),
    ...(ev.safeMetadata !== null &&
    typeof ev.safeMetadata === "object" &&
    !Array.isArray(ev.safeMetadata)
      ? {
          metadata: ev.safeMetadata as Readonly<Record<string, string | number | boolean | null>>,
        }
      : {}),
  }));

  return {
    attemptId: row.id,
    sessionId: row.sessionId,
    idempotencyKey: row.idempotencyKey,
    requestBodyDigest: row.requestBodyDigest,
    network: row.network as StellarNetwork,
    recipientPublicKey: row.recipientPublicKey,
    balanceId: row.balanceId,
    asset: {
      code: row.assetCode,
      issuer: row.assetIssuer,
    },
    status: row.status as AttemptStatus,
    quoteId: row.quoteId,
    ...(row.recoveryRoute
      ? {
          recoveryRoute: row.recoveryRoute as
            | "DIRECT_CLAIM"
            | "SELF_FUNDED_TRUSTLINE_AND_CLAIM"
            | "PROVIDER_FUNDED_XLM",
        }
      : {}),
    txBodyHash: row.txBodyHash,
    expectedTxHash: row.expectedTxHash,
    ledgerSequence: row.ledgerSequence,
    lastErrorCode: row.lastErrorCode,
    reconciliationAttempts: row.reconciliationAttempts,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    history,
    draftTxXdr: row.draftTxXdr,
    recipientSignedTxXdr: row.recipientSignedTxXdr,
    signedTxXdr: row.signedTxXdr,
  };
}

function toReceiptDomain(row: {
  id: string;
  network: string;
  recoveryRoute?: string;
  txHash: string;
  attemptId: string;
  quoteId: string | null;
  balanceId: string;
  assetCode: string;
  assetIssuer: string;
  recipientPublicKey: string;
  providerPublicKey: string | null;
  ledgerSequence: number;
  verifiedAt: Date;
  verificationStatus: string;
  actualGrossClaimedStroops: bigint;
  actualProviderCompensationStroops: bigint;
  actualRecipientNetStroops: bigint;
  actualXlmFundedStroops: bigint;
  actualNetworkFeeStroops: bigint;
  operationChecks: Prisma.JsonValue;
}): RecoveryReceipt {
  return {
    receiptId: row.id,
    network: row.network as StellarNetwork,
    ...(row.recoveryRoute
      ? {
          recoveryRoute: row.recoveryRoute as
            | "DIRECT_CLAIM"
            | "SELF_FUNDED_TRUSTLINE_AND_CLAIM"
            | "PROVIDER_FUNDED_XLM",
        }
      : {}),
    txHash: row.txHash,
    attemptId: row.attemptId,
    quoteId: row.quoteId ?? "",
    balanceId: row.balanceId,
    asset: {
      code: row.assetCode,
      issuer: row.assetIssuer,
    },
    recipientPublicKey: row.recipientPublicKey,
    providerPublicKey: row.providerPublicKey ?? "",
    ledgerSequence: row.ledgerSequence,
    verifiedAt: row.verifiedAt.toISOString(),
    verificationStatus: row.verificationStatus as RecoveryReceipt["verificationStatus"],
    actualGrossClaimedStroops: row.actualGrossClaimedStroops.toString(),
    actualProviderCompensationStroops: row.actualProviderCompensationStroops.toString(),
    actualRecipientNetStroops: row.actualRecipientNetStroops.toString(),
    actualXlmFundedStroops: row.actualXlmFundedStroops.toString(),
    actualNetworkFeeStroops: row.actualNetworkFeeStroops.toString(),
    operationChecks: row.operationChecks as unknown as RecoveryReceipt["operationChecks"],
  };
}

function computeStatusTimestamps(status: AttemptStatus, updatedAt: Date) {
  return {
    ...(status === "SUBMITTED" ? { submittedAt: updatedAt } : {}),
    ...(status === "CONFIRMED" ? { confirmedAt: updatedAt } : {}),
    ...(status === "FAILED" ||
    status === "REJECTED" ||
    status === "EXPIRED" ||
    status === "CANCELLED"
      ? { failedAt: updatedAt }
      : {}),
  };
}

export function createPostgresRepositories(prisma: PrismaClient) {
  const quoteRepo: QuoteRepository = {
    async create(quote: StoredRecoveryQuote) {
      try {
        await prisma.quote.create({
          data: {
            id: quote.quoteId,
            sessionId: quote.sessionId,
            recipientPublicKey: quote.recipientPublicKey,
            balanceId: quote.balanceId,
            assetCode: quote.asset.code,
            assetIssuer: quote.asset.issuer,
            providerId: quote.providerId,
            providerPublicKey: quote.providerPublicKey,
            policyVersion: quote.policyVersion,
            network: quote.network,
            fundingMechanism: quote.breakdown.fundingMechanism,
            grossClaimAmountStroops: BigInt(quote.breakdown.grossClaimAmountStroops),
            xlmFundingStroops: BigInt(quote.breakdown.xlmFundingStroops),
            providerCompensationStroops: BigInt(quote.breakdown.providerCompensationStroops),
            platformFeeStroops: BigInt(quote.breakdown.platformFeeStroops),
            estimatedNetworkFeeStroops: BigInt(quote.breakdown.estimatedNetworkFeeStroops),
            trustlineReserveDeltaStroops: BigInt(quote.breakdown.trustlineReserveDeltaStroops),
            expectedNetAssetAmountStroops: BigInt(quote.breakdown.expectedNetAssetAmountStroops),
            expectedRemainingSpendableXlmStroops: BigInt(
              quote.breakdown.expectedRemainingSpendableXlmStroops,
            ),
            status: quote.status,
            createdAt: new Date(quote.createdAt),
            expiresAt: new Date(quote.expiresAt),
          },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to persist recovery quote.");
      }
    },

    async getById(quoteId: string) {
      try {
        const row = await prisma.quote.findUnique({ where: { id: quoteId } });
        return row ? toQuoteDomain(row) : null;
      } catch (error) {
        throw mapDatabaseError(error, "Failed to fetch recovery quote.");
      }
    },

    async updateStatus(quoteId: string, status: QuoteStatus) {
      try {
        await prisma.quote.update({
          where: { id: quoteId },
          data: { status },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to update quote status.");
      }
    },
  };

  const attemptRepo: AttemptRepository = {
    async create(attempt: StoredRecoveryAttempt) {
      const quoteId = attempt.quoteId ?? null;
      const recoveryRoute =
        (attempt as StoredRecoveryAttempt & { recoveryRoute?: string }).recoveryRoute ??
        "PROVIDER_FUNDED_XLM";
      try {
        await prisma.$transaction(async (tx) => {
          await tx.attempt.create({
            data: {
              id: attempt.attemptId,
              sessionId: attempt.sessionId,
              quoteId,
              recoveryRoute,
              recipientPublicKey: attempt.recipientPublicKey,
              balanceId: attempt.balanceId,
              assetCode: attempt.asset.code,
              assetIssuer: attempt.asset.issuer,
              network: attempt.network,
              status: attempt.status,
              idempotencyKey: attempt.idempotencyKey,
              requestBodyDigest: attempt.requestBodyDigest,
              txBodyHash: attempt.txBodyHash,
              expectedTxHash: attempt.expectedTxHash,
              ledgerSequence: attempt.ledgerSequence,
              lastErrorCode: attempt.lastErrorCode,
              reconciliationAttempts: attempt.reconciliationAttempts,
              draftTxXdr: attempt.draftTxXdr,
              recipientSignedTxXdr: attempt.recipientSignedTxXdr,
              signedTxXdr: attempt.signedTxXdr,
              createdAt: new Date(attempt.createdAt),
              updatedAt: new Date(attempt.updatedAt),
              ...computeStatusTimestamps(attempt.status, new Date(attempt.updatedAt)),
            },
          });

          if (attempt.history.length > 0) {
            await tx.transactionEvent.createMany({
              data: attempt.history.map((ev) => ({
                attemptId: attempt.attemptId,
                eventType: `STATE_${ev.to}`,
                previousState: ev.from,
                nextState: ev.to,
                actorType: ev.actor,
                reason: ev.reason,
                safeMetadata: (ev.metadata ?? null) as Prisma.InputJsonValue,
                createdAt: new Date(ev.timestamp),
              })),
            });
          }
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to persist recovery attempt.");
      }
    },

    async getById(attemptId: string) {
      try {
        const row = await prisma.attempt.findUnique({
          where: { id: attemptId },
          include: {
            events: {
              orderBy: { createdAt: "asc" },
            },
          },
        });
        return row ? toAttemptDomain(row, row.events) : null;
      } catch (error) {
        throw mapDatabaseError(error, "Failed to fetch recovery attempt.");
      }
    },

    async save(attempt: StoredRecoveryAttempt) {
      try {
        const updatedAt = new Date(attempt.updatedAt);
        await prisma.$transaction(async (tx) => {
          await tx.attempt.update({
            where: { id: attempt.attemptId },
            data: {
              status: attempt.status,
              txBodyHash: attempt.txBodyHash,
              expectedTxHash: attempt.expectedTxHash,
              ledgerSequence: attempt.ledgerSequence,
              lastErrorCode: attempt.lastErrorCode,
              reconciliationAttempts: attempt.reconciliationAttempts,
              draftTxXdr: attempt.draftTxXdr,
              recipientSignedTxXdr: attempt.recipientSignedTxXdr,
              signedTxXdr: attempt.signedTxXdr,
              updatedAt,
              ...computeStatusTimestamps(attempt.status, updatedAt),
            },
          });

          const existingCount = await tx.transactionEvent.count({
            where: { attemptId: attempt.attemptId },
          });

          const newEvents = attempt.history.slice(existingCount);
          if (newEvents.length > 0) {
            await tx.transactionEvent.createMany({
              data: newEvents.map((ev) => ({
                attemptId: attempt.attemptId,
                eventType: `STATE_${ev.to}`,
                previousState: ev.from,
                nextState: ev.to,
                actorType: ev.actor,
                reason: ev.reason,
                safeMetadata: (ev.metadata ?? null) as Prisma.InputJsonValue,
                createdAt: new Date(ev.timestamp),
              })),
            });
          }
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to update recovery attempt.");
      }
    },

    async listByRecipient(recipientPublicKey: string) {
      try {
        const rows = await prisma.attempt.findMany({
          where: { recipientPublicKey },
          include: { events: { orderBy: { createdAt: "asc" }, take: 50 } },
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
          take: 100,
        });
        return rows.map((r) => toAttemptDomain(r, r.events));
      } catch (error) {
        throw mapDatabaseError(error, "Failed to list recipient recovery attempts.");
      }
    },

    async listByRecipientPage(
      recipientPublicKey: string,
      options?: {
        readonly cursor?: string | undefined;
        readonly limit?: number | undefined;
        readonly sessionId?: string | undefined;
        readonly status?: string | undefined;
      },
    ) {
      const limit = Math.min(100, Math.max(1, options?.limit ?? 25));
      try {
        const rows = await prisma.attempt.findMany({
          where: {
            recipientPublicKey,
            ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
            ...(options?.status && options.status !== "ALL" ? { status: options.status } : {}),
          },
          include: { events: { orderBy: { createdAt: "asc" }, take: 50 } },
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
          take: limit + 1,
          ...(options?.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
        });
        const hasMore = rows.length > limit;
        const pageRows = hasMore ? rows.slice(0, limit) : rows;
        const items = pageRows.map((r) => toAttemptDomain(r, r.events));
        const nextCursor = hasMore ? (pageRows[pageRows.length - 1]?.id ?? null) : null;
        return { items, nextCursor, hasMore, limit };
      } catch (error) {
        throw mapDatabaseError(error, "Failed to paginate recipient recovery attempts.");
      }
    },

    async listAll() {
      try {
        const rows = await prisma.attempt.findMany({
          include: { events: { orderBy: { createdAt: "asc" }, take: 50 } },
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
          take: 100,
        });
        return rows.map((r) => toAttemptDomain(r, r.events));
      } catch (error) {
        throw mapDatabaseError(error, "Failed to list recovery attempts.");
      }
    },

    async getSummaryStats() {
      try {
        const grouped = await prisma.attempt.groupBy({
          by: ["status"],
          _count: { _all: true },
        });
        const statusCounts: Record<string, number> = {};
        let totalAttempts = 0;
        for (const g of grouped) {
          statusCounts[g.status] = g._count._all;
          totalAttempts += g._count._all;
        }
        return { totalAttempts, statusCounts };
      } catch (error) {
        throw mapDatabaseError(error, "Failed to compute attempt summary statistics.");
      }
    },
  };

  const receiptRepo: ReceiptRepository = {
    async save(receipt: RecoveryReceipt) {
      try {
        await prisma.receipt.upsert({
          where: { txHash: receipt.txHash },
          create: {
            id: receipt.receiptId,
            attemptId: receipt.attemptId,
            quoteId: receipt.quoteId || null,
            recoveryRoute: receipt.recoveryRoute ?? "PROVIDER_FUNDED_XLM",
            txHash: receipt.txHash,
            network: receipt.network,
            balanceId: receipt.balanceId,
            assetCode: receipt.asset.code,
            assetIssuer: receipt.asset.issuer,
            recipientPublicKey: receipt.recipientPublicKey,
            providerPublicKey: receipt.providerPublicKey || null,
            actualGrossClaimedStroops: BigInt(receipt.actualGrossClaimedStroops),
            actualProviderCompensationStroops: BigInt(receipt.actualProviderCompensationStroops),
            actualRecipientNetStroops: BigInt(receipt.actualRecipientNetStroops),
            actualXlmFundedStroops: BigInt(receipt.actualXlmFundedStroops),
            actualNetworkFeeStroops: BigInt(receipt.actualNetworkFeeStroops),
            ledgerSequence: receipt.ledgerSequence,
            verificationStatus: receipt.verificationStatus,
            operationChecks: receipt.operationChecks as unknown as Prisma.InputJsonValue,
            verifiedAt: new Date(receipt.verifiedAt),
          },
          update: {
            verificationStatus: receipt.verificationStatus,
            ledgerSequence: receipt.ledgerSequence,
            operationChecks: receipt.operationChecks as unknown as Prisma.InputJsonValue,
            verifiedAt: new Date(receipt.verifiedAt),
          },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to persist recovery receipt.");
      }
    },

    async getByTxHash(txHash: string) {
      try {
        const row = await prisma.receipt.findUnique({ where: { txHash } });
        return row ? toReceiptDomain(row) : null;
      } catch (error) {
        throw mapDatabaseError(error, "Failed to fetch recovery receipt.");
      }
    },

    async listAll() {
      try {
        const rows = await prisma.receipt.findMany({
          orderBy: [{ verifiedAt: "desc" }, { id: "desc" }],
          take: 100,
        });
        return rows.map(toReceiptDomain);
      } catch (error) {
        throw mapDatabaseError(error, "Failed to list recovery receipts.");
      }
    },

    async countAll() {
      try {
        return await prisma.receipt.count();
      } catch (error) {
        throw mapDatabaseError(error, "Failed to count recovery receipts.");
      }
    },
  };

  const idempotencyStore: IdempotencyStore = {
    async get(sessionId: string, endpoint: string, idempotencyKey: string) {
      try {
        const row = await prisma.idempotencyRecord.findUnique({
          where: {
            sessionId_endpoint_idempotencyKey: { sessionId, endpoint, idempotencyKey },
          },
        });
        if (!row) return null;
        if (row.expiresAt.getTime() <= Date.now()) {
          return null;
        }
        return {
          sessionId: row.sessionId,
          endpoint: row.endpoint,
          idempotencyKey: row.idempotencyKey,
          requestBodyDigest: row.requestBodyDigest,
          attemptId: row.attemptId,
          createdAt: row.createdAt.toISOString(),
        };
      } catch (error) {
        throw mapDatabaseError(error, "Failed to read idempotency record.");
      }
    },

    async put(record: IdempotencyRecord) {
      const createdAt = new Date(record.createdAt);
      const expiresAt = new Date(createdAt.getTime() + DEFAULT_IDEMPOTENCY_TTL_MS);
      try {
        await prisma.idempotencyRecord.create({
          data: {
            sessionId: record.sessionId,
            endpoint: record.endpoint,
            idempotencyKey: record.idempotencyKey,
            requestBodyDigest: record.requestBodyDigest,
            attemptId: record.attemptId,
            createdAt,
            expiresAt,
          },
        });
      } catch (error) {
        const existing = await prisma.idempotencyRecord.findUnique({
          where: {
            sessionId_endpoint_idempotencyKey: {
              sessionId: record.sessionId,
              endpoint: record.endpoint,
              idempotencyKey: record.idempotencyKey,
            },
          },
        });
        if (existing) {
          if (existing.requestBodyDigest !== record.requestBodyDigest) {
            throw new CoreOrchestrationError(
              "IDEMPOTENCY_CONFLICT",
              "Idempotency key was already used with a different request payload.",
              { httpStatus: 409 },
            );
          }
          return;
        }
        throw mapDatabaseError(error, "Failed to persist idempotency record.");
      }
    },
  };

  const leaseStore: AttemptLeaseStore = {
    async acquire(attemptId: string, ownerToken: string, ttlMs: number): Promise<boolean> {
      const expiresAt = new Date(Date.now() + ttlMs);
      const leaseId = `lease_${randomUUID()}`;
      try {
        const affected = await prisma.$executeRaw`
          INSERT INTO "attempt_leases" ("id", "attempt_id", "owner_token", "status", "acquired_at", "expires_at", "released_at")
          VALUES (${leaseId}, ${attemptId}, ${ownerToken}, 'ACTIVE', NOW(), ${expiresAt}, NULL)
          ON CONFLICT ("attempt_id") DO UPDATE
          SET
            "owner_token" = EXCLUDED."owner_token",
            "status" = 'ACTIVE',
            "acquired_at" = NOW(),
            "expires_at" = EXCLUDED."expires_at",
            "released_at" = NULL
          WHERE
            "attempt_leases"."expires_at" <= NOW()
            OR "attempt_leases"."status" <> 'ACTIVE'
            OR "attempt_leases"."owner_token" = EXCLUDED."owner_token"
        `;
        return affected > 0;
      } catch (error) {
        throw mapDatabaseError(error, "Failed to acquire attempt lease.");
      }
    },

    async release(attemptId: string, ownerToken: string): Promise<void> {
      try {
        await prisma.$executeRaw`
          UPDATE "attempt_leases"
          SET "status" = 'RELEASED', "released_at" = NOW()
          WHERE "attempt_id" = ${attemptId}
            AND "owner_token" = ${ownerToken}
            AND "status" = 'ACTIVE'
        `;
      } catch (error) {
        throw mapDatabaseError(error, "Failed to release attempt lease.");
      }
    },
  };

  const providerRepo = {
    async upsert(input: {
      readonly id: string;
      readonly publicKey: string;
      readonly network?: StellarNetwork;
      readonly supportedAssets: readonly { readonly code: string; readonly issuer: string }[];
      readonly status?: "ACTIVE" | "PAUSED" | "DISABLED";
    }) {
      try {
        return await prisma.provider.upsert({
          where: { id: input.id },
          create: {
            id: input.id,
            publicKey: input.publicKey,
            network: input.network ?? "TESTNET",
            supportedAssets: input.supportedAssets as unknown as Prisma.InputJsonValue,
            status: input.status ?? "ACTIVE",
          },
          update: {
            publicKey: input.publicKey,
            supportedAssets: input.supportedAssets as unknown as Prisma.InputJsonValue,
            ...(input.status ? { status: input.status } : {}),
          },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to upsert provider.");
      }
    },

    async getById(id: string) {
      try {
        return await prisma.provider.findUnique({ where: { id } });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to fetch provider.");
      }
    },

    async listActive(network: StellarNetwork = "TESTNET") {
      try {
        return await prisma.provider.findMany({
          where: { network, status: "ACTIVE" },
          orderBy: { createdAt: "asc" },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to list active providers.");
      }
    },
  };

  const providerInventoryRepo = {
    async upsert(input: {
      readonly id: string;
      readonly providerId: string;
      readonly network?: StellarNetwork;
      readonly assetCode: string;
      readonly assetIssuer: string | null;
      readonly availableAmountStroops: string;
      readonly reservedAmountStroops?: string;
      readonly minClaimAmountStroops: string;
      readonly maxClaimAmountStroops: string;
      readonly status?: "ACTIVE" | "DEPLETED" | "PAUSED";
    }) {
      try {
        return await prisma.providerInventory.upsert({
          where: { id: input.id },
          create: {
            id: input.id,
            providerId: input.providerId,
            network: input.network ?? "TESTNET",
            assetCode: input.assetCode,
            assetIssuer: input.assetIssuer,
            availableAmountStroops: BigInt(input.availableAmountStroops),
            reservedAmountStroops: BigInt(input.reservedAmountStroops ?? "0"),
            minClaimAmountStroops: BigInt(input.minClaimAmountStroops),
            maxClaimAmountStroops: BigInt(input.maxClaimAmountStroops),
            status: input.status ?? "ACTIVE",
          },
          update: {
            availableAmountStroops: BigInt(input.availableAmountStroops),
            minClaimAmountStroops: BigInt(input.minClaimAmountStroops),
            maxClaimAmountStroops: BigInt(input.maxClaimAmountStroops),
            ...(input.status ? { status: input.status } : {}),
          },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to upsert provider inventory.");
      }
    },

    async getById(id: string) {
      try {
        return await prisma.providerInventory.findUnique({ where: { id } });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to fetch provider inventory.");
      }
    },

    /**
     * Atomically reserves bounded XLM inventory so concurrent requests cannot oversubscribe.
     */
    async reserve(
      inventoryId: string,
      amountStroops: string,
      ownerToken: string,
      ttlMs: number,
    ): Promise<boolean> {
      const amount = BigInt(amountStroops);
      if (amount <= 0n) {
        throw new CoreOrchestrationError(
          "INVALID_REQUEST",
          "Reservation amount must be positive.",
          { httpStatus: 400 },
        );
      }
      const expiresAt = new Date(Date.now() + ttlMs);
      try {
        const affected = await prisma.$executeRaw`
          UPDATE "provider_inventories"
          SET
            "available_amount_stroops" = "available_amount_stroops" - ${amount},
            "reserved_amount_stroops" = "reserved_amount_stroops" + ${amount},
            "lease_owner" = ${ownerToken},
            "lease_expires_at" = ${expiresAt},
            "updated_at" = NOW()
          WHERE "id" = ${inventoryId}
            AND "status" = 'ACTIVE'
            AND "available_amount_stroops" >= ${amount}
        `;
        return affected === 1;
      } catch (error) {
        throw mapDatabaseError(error, "Failed to reserve provider inventory.");
      }
    },

    async releaseReservation(inventoryId: string, amountStroops: string): Promise<boolean> {
      const amount = BigInt(amountStroops);
      try {
        const affected = await prisma.$executeRaw`
          UPDATE "provider_inventories"
          SET
            "available_amount_stroops" = "available_amount_stroops" + ${amount},
            "reserved_amount_stroops" = "reserved_amount_stroops" - ${amount},
            "lease_owner" = NULL,
            "lease_expires_at" = NULL,
            "updated_at" = NOW()
          WHERE "id" = ${inventoryId}
            AND "reserved_amount_stroops" >= ${amount}
        `;
        return affected === 1;
      } catch (error) {
        throw mapDatabaseError(error, "Failed to release provider inventory reservation.");
      }
    },

    async commitReservation(inventoryId: string, amountStroops: string): Promise<boolean> {
      const amount = BigInt(amountStroops);
      try {
        const affected = await prisma.$executeRaw`
          UPDATE "provider_inventories"
          SET
            "reserved_amount_stroops" = "reserved_amount_stroops" - ${amount},
            "lease_owner" = NULL,
            "lease_expires_at" = NULL,
            "updated_at" = NOW()
          WHERE "id" = ${inventoryId}
            AND "reserved_amount_stroops" >= ${amount}
        `;
        return affected === 1;
      } catch (error) {
        throw mapDatabaseError(error, "Failed to commit provider inventory reservation.");
      }
    },
  };

  const claimSnapshotRepo = {
    async save(snapshot: ClaimSnapshot, snapshotHash: string) {
      try {
        return await prisma.claimSnapshot.create({
          data: {
            id: snapshot.snapshotId,
            network: snapshot.observation.network,
            balanceId: snapshot.balanceId,
            assetCode: snapshot.asset.code,
            assetIssuer: snapshot.asset.issuer,
            claimantPublicKey: snapshot.recipientPublicKey,
            amountStroops: BigInt(snapshot.amountStroops),
            claimWindow: snapshot.claimWindow as unknown as Prisma.InputJsonValue,
            ledgerSequence: snapshot.observation.ledgerSequence,
            observedAt: new Date(snapshot.observation.observedAt),
            snapshotHash,
            rawSnapshot: snapshot as unknown as Prisma.InputJsonValue,
          },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to persist claim snapshot.");
      }
    },

    async getById(id: string) {
      try {
        return await prisma.claimSnapshot.findUnique({ where: { id } });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to fetch claim snapshot.");
      }
    },
  };

  const eligibilityResultRepo = {
    async save(id: string, result: EligibilityResult) {
      try {
        return await prisma.eligibilityResult.create({
          data: {
            id,
            claimSnapshotId: result.snapshotId,
            disposition: result.disposition,
            reasonCodes: [
              result.reasonCode,
              ...result.secondaryReasonCodes,
            ] as Prisma.InputJsonValue,
            recoveryMethods: result.availableMethods as unknown as Prisma.InputJsonValue,
            policyVersion: result.policyVersion,
            explanation: result.explanation,
            estimatedRequiredXlmStroops: BigInt(result.estimatedRequiredXlmStroops),
          },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to persist eligibility result.");
      }
    },

    async getBySnapshotId(claimSnapshotId: string) {
      try {
        return await prisma.eligibilityResult.findMany({
          where: { claimSnapshotId },
          orderBy: { createdAt: "desc" },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to fetch eligibility results.");
      }
    },
  };

  const reconciliationJobRepo = {
    async enqueue(attemptId: string, expectedTxHash: string) {
      try {
        return await prisma.reconciliationJob.upsert({
          where: { attemptId },
          create: {
            attemptId,
            expectedTxHash,
            status: "PENDING",
            nextRunAt: new Date(),
          },
          update: {
            expectedTxHash,
          },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to enqueue reconciliation job.");
      }
    },

    async getByAttemptId(attemptId: string) {
      try {
        return await prisma.reconciliationJob.findUnique({ where: { attemptId } });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to fetch reconciliation job.");
      }
    },

    async markCompleted(attemptId: string) {
      try {
        return await prisma.reconciliationJob.update({
          where: { attemptId },
          data: {
            status: "COMPLETED",
            lockedBy: null,
            lockedUntil: null,
          },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to complete reconciliation job.");
      }
    },

    async markRetry(attemptId: string, nextRunAt: Date, lastError: string) {
      try {
        return await prisma.reconciliationJob.update({
          where: { attemptId },
          data: {
            status: "PENDING",
            attemptCount: { increment: 1 },
            nextRunAt,
            lastError,
            lockedBy: null,
            lockedUntil: null,
          },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to schedule reconciliation retry.");
      }
    },
  };

  const auditLogRepo = {
    async record(input: {
      readonly actorType: string;
      readonly actorId?: string | null;
      readonly action: string;
      readonly resourceType: string;
      readonly resourceId: string;
      readonly safeMetadata?: Record<string, string | number | boolean | null> | null;
      readonly ipAddress?: string | null;
    }) {
      try {
        return await prisma.auditLog.create({
          data: {
            actorType: input.actorType,
            actorId: input.actorId ?? null,
            action: input.action,
            resourceType: input.resourceType,
            resourceId: input.resourceId,
            safeMetadata: (input.safeMetadata ?? null) as Prisma.InputJsonValue,
            ipAddress: input.ipAddress ?? null,
          },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to record audit log.");
      }
    },

    async listByResource(resourceType: string, resourceId: string) {
      try {
        return await prisma.auditLog.findMany({
          where: { resourceType, resourceId },
          orderBy: { createdAt: "asc" },
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to fetch audit logs.");
      }
    },
  };

  /**
   * Atomically validates idempotency, transitions Quote ACTIVE -> ACCEPTED,
   * creates Attempt + TransactionEvents, and writes the IdempotencyRecord
   * inside a single PostgreSQL transaction.
   */
  async function acceptQuoteAndCreateAttemptTx(input: {
    readonly sessionId: string;
    readonly endpoint: string;
    readonly idempotencyKey: string;
    readonly requestBodyDigest: string;
    readonly quoteId: string;
    readonly expected: {
      readonly recipientPublicKey: string;
      readonly balanceId: string;
      readonly assetCode: string;
      readonly assetIssuer: string;
    };
    readonly now: Date;
    readonly buildAttempt: (quote: StoredRecoveryQuote) => StoredRecoveryAttempt;
  }): Promise<StoredRecoveryAttempt> {
    try {
      return await prisma.$transaction(async (tx) => {
        const existingIdem = await tx.idempotencyRecord.findUnique({
          where: {
            sessionId_endpoint_idempotencyKey: {
              sessionId: input.sessionId,
              endpoint: input.endpoint,
              idempotencyKey: input.idempotencyKey,
            },
          },
        });

        if (existingIdem && existingIdem.expiresAt.getTime() > input.now.getTime()) {
          if (existingIdem.requestBodyDigest !== input.requestBodyDigest) {
            throw new CoreOrchestrationError(
              "IDEMPOTENCY_CONFLICT",
              "Idempotency key was already used with a different request payload.",
              { httpStatus: 409 },
            );
          }
          const existingAttempt = await tx.attempt.findUnique({
            where: { id: existingIdem.attemptId },
            include: { events: { orderBy: { createdAt: "asc" } } },
          });
          if (!existingAttempt) {
            throw new CoreOrchestrationError(
              "ATTEMPT_NOT_FOUND",
              `Recovery attempt "${existingIdem.attemptId}" was not found.`,
              { httpStatus: 404 },
            );
          }
          return toAttemptDomain(existingAttempt, existingAttempt.events);
        }

        const quoteRow = await tx.quote.findUnique({ where: { id: input.quoteId } });
        if (!quoteRow) {
          throw new CoreOrchestrationError(
            "QUOTE_NOT_FOUND",
            `Recovery quote "${input.quoteId}" was not found.`,
            { httpStatus: 404 },
          );
        }

        if (quoteRow.status === "ACTIVE" && input.now.getTime() >= quoteRow.expiresAt.getTime()) {
          await tx.quote.update({
            where: { id: quoteRow.id },
            data: { status: "EXPIRED" },
          });
          throw new CoreOrchestrationError(
            "QUOTE_EXPIRED",
            `Quote "${quoteRow.id}" expired at ${quoteRow.expiresAt.toISOString()}. Request a fresh quote.`,
            { httpStatus: 409 },
          );
        }

        if (quoteRow.status !== "ACTIVE") {
          throw new CoreOrchestrationError(
            "QUOTE_STATUS_INVALID",
            `Quote "${quoteRow.id}" has status "${quoteRow.status}" and cannot be used here.`,
            { httpStatus: 409 },
          );
        }

        if (quoteRow.recipientPublicKey !== input.expected.recipientPublicKey) {
          throw new CoreOrchestrationError(
            "QUOTE_MISMATCH",
            "Quote recipient public key does not match the request.",
            { httpStatus: 400 },
          );
        }
        if (quoteRow.balanceId.toLowerCase() !== input.expected.balanceId.toLowerCase()) {
          throw new CoreOrchestrationError(
            "QUOTE_MISMATCH",
            "Quote claimable balance ID does not match the request.",
            { httpStatus: 400 },
          );
        }
        if (
          quoteRow.assetCode !== input.expected.assetCode ||
          quoteRow.assetIssuer !== input.expected.assetIssuer
        ) {
          throw new CoreOrchestrationError(
            "QUOTE_MISMATCH",
            "Quote asset code or issuer does not match the request.",
            { httpStatus: 400 },
          );
        }

        // Conditional atomic update to prevent two concurrent requests from accepting the same quote.
        const updatedQuotes = await tx.quote.updateMany({
          where: {
            id: quoteRow.id,
            status: "ACTIVE",
            expiresAt: { gt: input.now },
          },
          data: { status: "ACCEPTED" },
        });
        if (updatedQuotes.count !== 1) {
          throw new CoreOrchestrationError(
            "QUOTE_STATUS_INVALID",
            `Quote "${quoteRow.id}" is no longer active.`,
            { httpStatus: 409 },
          );
        }

        const acceptedQuote = toQuoteDomain({ ...quoteRow, status: "ACCEPTED" });
        const attempt = input.buildAttempt(acceptedQuote);

        await tx.attempt.create({
          data: {
            id: attempt.attemptId,
            sessionId: attempt.sessionId,
            quoteId: acceptedQuote.quoteId,
            recipientPublicKey: attempt.recipientPublicKey,
            balanceId: attempt.balanceId,
            assetCode: attempt.asset.code,
            assetIssuer: attempt.asset.issuer,
            network: attempt.network,
            status: attempt.status,
            idempotencyKey: attempt.idempotencyKey,
            requestBodyDigest: attempt.requestBodyDigest,
            txBodyHash: attempt.txBodyHash,
            expectedTxHash: attempt.expectedTxHash,
            ledgerSequence: attempt.ledgerSequence,
            lastErrorCode: attempt.lastErrorCode,
            reconciliationAttempts: attempt.reconciliationAttempts,
            draftTxXdr: attempt.draftTxXdr,
            recipientSignedTxXdr: attempt.recipientSignedTxXdr,
            signedTxXdr: attempt.signedTxXdr,
            createdAt: new Date(attempt.createdAt),
            updatedAt: new Date(attempt.updatedAt),
          },
        });

        if (attempt.history.length > 0) {
          await tx.transactionEvent.createMany({
            data: attempt.history.map((ev) => ({
              attemptId: attempt.attemptId,
              eventType: `STATE_${ev.to}`,
              previousState: ev.from,
              nextState: ev.to,
              actorType: ev.actor,
              reason: ev.reason,
              safeMetadata: (ev.metadata ?? null) as Prisma.InputJsonValue,
              createdAt: new Date(ev.timestamp),
            })),
          });
        }

        await tx.idempotencyRecord.create({
          data: {
            sessionId: input.sessionId,
            endpoint: input.endpoint,
            idempotencyKey: input.idempotencyKey,
            requestBodyDigest: input.requestBodyDigest,
            attemptId: attempt.attemptId,
            responseStatus: 201,
            createdAt: input.now,
            expiresAt: new Date(input.now.getTime() + DEFAULT_IDEMPOTENCY_TTL_MS),
          },
        });

        return attempt;
      });
    } catch (error) {
      throw mapDatabaseError(error, "Failed to accept quote and create recovery attempt.");
    }
  }

  return {
    quoteRepo,
    attemptRepo,
    receiptRepo,
    idempotencyStore,
    leaseStore,
    providerRepo,
    providerInventoryRepo,
    claimSnapshotRepo,
    eligibilityResultRepo,
    reconciliationJobRepo,
    auditLogRepo,
    acceptQuoteAndCreateAttemptTx,
  };
}
