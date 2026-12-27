import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { StrKey } from "@stellar/stellar-sdk";
import { CoreOrchestrationError } from "@/core/errors";
import type { ProviderCatalogPort, ProviderQuoteOffer, ProviderSignerPort } from "@/core/ports";
import type { ClaimSnapshot } from "@/domain";
import { mapDatabaseError } from "./errors";

export const DEFAULT_QUOTE_TTL_SECONDS = 300;
export const DEFAULT_PROVIDER_POLICY_VERSION = "claimlift-policy-v2.0.0";
export const DEFAULT_PROVIDER_XLM_FUNDING_STROOPS = 5_500_000n; // 0.55 XLM
export const DEFAULT_PROVIDER_COMPENSATION_STROOPS = 1_100_000n; // 0.11 asset units

export interface SupportedAssetEntry {
  readonly code: string;
  readonly issuer: string;
}

export interface SelectedProviderOffer extends ProviderQuoteOffer {
  readonly inventoryId: string;
}

export function createPostgresProviderInventoryService(prisma: PrismaClient) {
  return {
    async createInventory(input: {
      readonly id: string;
      readonly providerId: string;
      readonly network?: "TESTNET";
      readonly assetCode?: string;
      readonly assetIssuer?: string | null;
      readonly availableAmountStroops: string;
      readonly minClaimAmountStroops: string;
      readonly maxClaimAmountStroops: string;
      readonly status?: "ACTIVE" | "PAUSED";
    }) {
      const available = BigInt(input.availableAmountStroops);
      const minClaim = BigInt(input.minClaimAmountStroops);
      const maxClaim = BigInt(input.maxClaimAmountStroops);
      if (available < 0n || minClaim < 0n || maxClaim < minClaim) {
        throw new CoreOrchestrationError("INVALID_REQUEST", "Invalid inventory amount bounds.", {
          httpStatus: 400,
        });
      }

      try {
        return await prisma.$transaction(async (tx) => {
          const created = await tx.providerInventory.create({
            data: {
              id: input.id,
              providerId: input.providerId,
              network: input.network ?? "TESTNET",
              assetCode: input.assetCode ?? "XLM",
              assetIssuer: input.assetIssuer ?? null,
              availableAmountStroops: available,
              reservedAmountStroops: 0n,
              minClaimAmountStroops: minClaim,
              maxClaimAmountStroops: maxClaim,
              status: input.status ?? "ACTIVE",
            },
          });

          await tx.auditLog.create({
            data: {
              actorType: "PROVIDER",
              actorId: input.providerId,
              action: "INVENTORY_CREATED",
              resourceType: "PROVIDER_INVENTORY",
              resourceId: created.id,
              safeMetadata: {
                availableAmountStroops: available.toString(),
                status: created.status,
              },
            },
          });

          return created;
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to create provider inventory.");
      }
    },

    async readInventory(id: string) {
      try {
        return await prisma.providerInventory.findUnique({ where: { id } });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to read provider inventory.");
      }
    },

    async activateInventory(id: string, actorId?: string) {
      try {
        return await prisma.$transaction(async (tx) => {
          const updated = await tx.providerInventory.update({
            where: { id },
            data: { status: "ACTIVE" },
          });
          await tx.auditLog.create({
            data: {
              actorType: "PROVIDER",
              actorId: actorId ?? updated.providerId,
              action: "INVENTORY_ACTIVATED",
              resourceType: "PROVIDER_INVENTORY",
              resourceId: id,
            },
          });
          return updated;
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to activate provider inventory.");
      }
    },

    async pauseInventory(id: string, actorId?: string) {
      try {
        return await prisma.$transaction(async (tx) => {
          const updated = await tx.providerInventory.update({
            where: { id },
            data: { status: "PAUSED" },
          });
          await tx.auditLog.create({
            data: {
              actorType: "PROVIDER",
              actorId: actorId ?? updated.providerId,
              action: "INVENTORY_PAUSED",
              resourceType: "PROVIDER_INVENTORY",
              resourceId: id,
            },
          });
          return updated;
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to pause provider inventory.");
      }
    },

    async withdrawInventory(id: string, amountStroops?: string, actorId?: string) {
      try {
        return await prisma.$transaction(async (tx) => {
          const current = await tx.providerInventory.findUnique({ where: { id } });
          if (!current) {
            throw new CoreOrchestrationError(
              "RESOURCE_NOT_FOUND",
              "Provider inventory not found.",
              { httpStatus: 404 },
            );
          }

          if (amountStroops === undefined) {
            const updated = await tx.providerInventory.update({
              where: { id },
              data: { availableAmountStroops: 0n, status: "WITHDRAWN" },
            });
            await tx.auditLog.create({
              data: {
                actorType: "PROVIDER",
                actorId: actorId ?? current.providerId,
                action: "INVENTORY_WITHDRAWN",
                resourceType: "PROVIDER_INVENTORY",
                resourceId: id,
                safeMetadata: { withdrawnStroops: current.availableAmountStroops.toString() },
              },
            });
            return updated;
          }

          const amount = BigInt(amountStroops);
          if (amount <= 0n) {
            throw new CoreOrchestrationError("INVALID_REQUEST", "Withdrawal amount must be > 0.", {
              httpStatus: 400,
            });
          }

          const affected = await tx.$executeRaw`
            UPDATE "provider_inventories"
            SET "available_amount_stroops" = "available_amount_stroops" - ${amount},
                "updated_at" = NOW()
            WHERE "id" = ${id}
              AND "available_amount_stroops" >= ${amount}
          `;
          if (affected !== 1) {
            throw new CoreOrchestrationError(
              "INVENTORY_INSUFFICIENT",
              "Insufficient available inventory to withdraw.",
              { httpStatus: 409 },
            );
          }

          const updated = await tx.providerInventory.findUniqueOrThrow({ where: { id } });
          await tx.auditLog.create({
            data: {
              actorType: "PROVIDER",
              actorId: actorId ?? current.providerId,
              action: "INVENTORY_WITHDRAWN",
              resourceType: "PROVIDER_INVENTORY",
              resourceId: id,
              safeMetadata: { withdrawnStroops: amount.toString() },
            },
          });
          return updated;
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to withdraw provider inventory.");
      }
    },

    async reserveForQuote(
      tx: Prisma.TransactionClient,
      input: {
        readonly inventoryId: string;
        readonly assetSupportId?: string | null | undefined;
        readonly quoteId: string;
        readonly amountStroops: bigint;
        readonly expiresAt: Date;
      },
    ) {
      if (input.amountStroops <= 0n) {
        throw new CoreOrchestrationError("INVALID_REQUEST", "Reservation amount must be > 0.", {
          httpStatus: 400,
        });
      }

      // Lock-free fast-fail check before creating reservation/audit rows.
      const eligible = await tx.providerInventory.findFirst({
        where: {
          id: input.inventoryId,
          network: "TESTNET",
          status: "ACTIVE",
          availableAmountStroops: { gte: input.amountStroops },
        },
        select: { id: true },
      });
      if (!eligible) {
        throw new CoreOrchestrationError(
          "INVENTORY_INSUFFICIENT",
          "Provider inventory is unavailable or insufficient for this quote.",
          { httpStatus: 409, retryable: true },
        );
      }

      const reservation = await tx.inventoryReservation.create({
        data: {
          id: `res_${randomUUID()}`,
          inventoryId: input.inventoryId,
          assetSupportId: input.assetSupportId ?? null,
          quoteId: input.quoteId,
          amountStroops: input.amountStroops,
          status: "RESERVED",
          expiresAt: input.expiresAt,
        },
      });

      await tx.auditLog.create({
        data: {
          actorType: "SYSTEM",
          action: "INVENTORY_RESERVED",
          resourceType: "INVENTORY_RESERVATION",
          resourceId: reservation.id,
          safeMetadata: {
            inventoryId: input.inventoryId,
            quoteId: input.quoteId,
            amountStroops: input.amountStroops.toString(),
          },
        },
      });

      // Perform the single-row inventory update last inside the transaction so the
      // exclusive row lock is held only until commit (preserving full atomicity).
      const affected = await tx.$executeRaw`
        UPDATE "provider_inventories"
        SET
          "available_amount_stroops" = "available_amount_stroops" - ${input.amountStroops},
          "reserved_amount_stroops" = "reserved_amount_stroops" + ${input.amountStroops},
          "updated_at" = NOW()
        WHERE "id" = ${input.inventoryId}
          AND "network" = 'TESTNET'
          AND "status" = 'ACTIVE'
          AND "available_amount_stroops" >= ${input.amountStroops}
      `;

      if (affected !== 1) {
        throw new CoreOrchestrationError(
          "INVENTORY_INSUFFICIENT",
          "Provider inventory is unavailable or insufficient for this quote.",
          { httpStatus: 409, retryable: true },
        );
      }

      if (input.assetSupportId) {
        const affectedSupport = await tx.$executeRaw`
          UPDATE "provider_asset_supports"
          SET
            "daily_funded_stroops" = (
              CASE
                WHEN "daily_window_start_at" < date_trunc('day', NOW() AT TIME ZONE 'UTC')
                  THEN 0
                ELSE "daily_funded_stroops"
              END
            ) + ${input.amountStroops},
            "daily_window_start_at" = CASE
              WHEN "daily_window_start_at" < date_trunc('day', NOW() AT TIME ZONE 'UTC')
                THEN date_trunc('day', NOW() AT TIME ZONE 'UTC')
              ELSE "daily_window_start_at"
            END,
            "active_exposure_stroops" = "active_exposure_stroops" + ${input.amountStroops},
            "updated_at" = NOW()
          WHERE "id" = ${input.assetSupportId}
            AND "enabled" = true
            AND "trustline_status" = 'VERIFIED'
            AND "trustline_authorized" = true
            AND "max_single_funding_stroops" >= ${input.amountStroops}
            AND ("active_exposure_stroops" + ${input.amountStroops}) <= "max_exposure_stroops"
            AND (
              (CASE
                WHEN "daily_window_start_at" < date_trunc('day', NOW() AT TIME ZONE 'UTC') THEN 0
                ELSE "daily_funded_stroops"
              END) + ${input.amountStroops}
            ) <= "daily_funding_cap_stroops"
        `;

        if (affectedSupport !== 1) {
          throw new CoreOrchestrationError(
            "INVENTORY_INSUFFICIENT",
            "Provider per-asset daily funding cap or exposure limit reached for this quote.",
            { httpStatus: 409, retryable: true },
          );
        }
      }

      return reservation;
    },

    async releaseReservationByQuoteId(quoteId: string, reason: string): Promise<boolean> {
      try {
        return await prisma.$transaction(async (tx) => {
          const updated = await tx.inventoryReservation.updateMany({
            where: { quoteId, status: "RESERVED" },
            data: { status: "RELEASED", releasedAt: new Date() },
          });
          if (updated.count !== 1) {
            return false;
          }

          const res = await tx.inventoryReservation.findUniqueOrThrow({ where: { quoteId } });
          await tx.$executeRaw`
            UPDATE "provider_inventories"
            SET
              "available_amount_stroops" = "available_amount_stroops" + ${res.amountStroops},
              "reserved_amount_stroops" = "reserved_amount_stroops" - ${res.amountStroops},
              "updated_at" = NOW()
            WHERE "id" = ${res.inventoryId}
              AND "reserved_amount_stroops" >= ${res.amountStroops}
          `;

          if (res.assetSupportId) {
            await tx.$executeRaw`
              UPDATE "provider_asset_supports"
              SET
                "active_exposure_stroops" = GREATEST(0, "active_exposure_stroops" - ${res.amountStroops}),
                "daily_funded_stroops" = CASE
                  WHEN "daily_window_start_at" < date_trunc('day', NOW() AT TIME ZONE 'UTC')
                    THEN 0
                  WHEN date_trunc('day', ${res.createdAt}::timestamptz AT TIME ZONE 'UTC') = date_trunc('day', NOW() AT TIME ZONE 'UTC')
                    THEN GREATEST(0, "daily_funded_stroops" - ${res.amountStroops})
                  ELSE "daily_funded_stroops"
                END,
                "daily_window_start_at" = CASE
                  WHEN "daily_window_start_at" < date_trunc('day', NOW() AT TIME ZONE 'UTC')
                    THEN date_trunc('day', NOW() AT TIME ZONE 'UTC')
                  ELSE "daily_window_start_at"
                END,
                "updated_at" = NOW()
              WHERE "id" = ${res.assetSupportId}
            `;
          }

          await tx.auditLog.create({
            data: {
              actorType: "SYSTEM",
              action: "INVENTORY_RELEASED",
              resourceType: "INVENTORY_RESERVATION",
              resourceId: res.id,
              safeMetadata: {
                inventoryId: res.inventoryId,
                quoteId,
                amountStroops: res.amountStroops.toString(),
                reason,
              },
            },
          });

          return true;
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to release inventory reservation.");
      }
    },

    async consumeReservationByQuoteId(quoteId: string): Promise<boolean> {
      try {
        return await prisma.$transaction(async (tx) => {
          const updated = await tx.inventoryReservation.updateMany({
            where: { quoteId, status: "RESERVED" },
            data: { status: "CONSUMED", consumedAt: new Date() },
          });
          if (updated.count !== 1) {
            return false;
          }

          const res = await tx.inventoryReservation.findUniqueOrThrow({ where: { quoteId } });
          await tx.$executeRaw`
            UPDATE "provider_inventories"
            SET
              "reserved_amount_stroops" = "reserved_amount_stroops" - ${res.amountStroops},
              "updated_at" = NOW()
            WHERE "id" = ${res.inventoryId}
              AND "reserved_amount_stroops" >= ${res.amountStroops}
          `;

          if (res.assetSupportId) {
            await tx.$executeRaw`
              UPDATE "provider_asset_supports"
              SET
                "active_exposure_stroops" = GREATEST(0, "active_exposure_stroops" - ${res.amountStroops}),
                "updated_at" = NOW()
              WHERE "id" = ${res.assetSupportId}
            `;
          }

          await tx.auditLog.create({
            data: {
              actorType: "RECONCILER",
              action: "INVENTORY_CONSUMED",
              resourceType: "INVENTORY_RESERVATION",
              resourceId: res.id,
              safeMetadata: {
                inventoryId: res.inventoryId,
                quoteId,
                amountStroops: res.amountStroops.toString(),
              },
            },
          });

          return true;
        });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to consume inventory reservation.");
      }
    },

    async getReservationByQuoteId(quoteId: string) {
      try {
        return await prisma.inventoryReservation.findUnique({ where: { quoteId } });
      } catch (error) {
        throw mapDatabaseError(error, "Failed to look up inventory reservation.");
      }
    },
  };
}

export type PostgresProviderInventoryService = ReturnType<
  typeof createPostgresProviderInventoryService
>;

export function createPostgresProviderCatalog(deps: {
  readonly prisma: PrismaClient;
  readonly providerSigner: ProviderSignerPort;
  readonly quoteTtlSeconds?: number | undefined;
  readonly policyVersion?: string | undefined;
}): ProviderCatalogPort & {
  selectOfferForClaim(snapshot: ClaimSnapshot): Promise<SelectedProviderOffer>;
} {
  const quoteTtlSeconds = deps.quoteTtlSeconds ?? DEFAULT_QUOTE_TTL_SECONDS;
  const policyVersion = deps.policyVersion ?? DEFAULT_PROVIDER_POLICY_VERSION;

  async function selectOfferForClaim(snapshot: ClaimSnapshot): Promise<SelectedProviderOffer> {
    if (snapshot.observation.network !== "TESTNET") {
      throw new CoreOrchestrationError(
        "PROVIDER_UNAVAILABLE",
        "Provider catalog only operates on Stellar Testnet.",
        { httpStatus: 400 },
      );
    }

    let signerPublicKey: string;
    try {
      signerPublicKey = await deps.providerSigner.getPublicKey();
    } catch {
      throw new CoreOrchestrationError(
        "PROVIDER_SIGNER_UNAVAILABLE",
        "Configured Testnet provider signer is unavailable.",
        { httpStatus: 503, retryable: true },
      );
    }

    if (!StrKey.isValidEd25519PublicKey(signerPublicKey)) {
      throw new CoreOrchestrationError(
        "PROVIDER_SIGNER_UNAVAILABLE",
        "Provider signer public key is invalid.",
        { httpStatus: 500 },
      );
    }

    const provider = await deps.prisma.provider.findUnique({
      where: { publicKey: signerPublicKey },
    });

    if (!provider || provider.network !== "TESTNET" || provider.status !== "ACTIVE") {
      throw new CoreOrchestrationError(
        "PROVIDER_UNAVAILABLE",
        "No active Testnet recovery provider is currently available.",
        { httpStatus: 503, retryable: true },
      );
    }

    // Prefer dynamic DB-backed ProviderAssetSupport + AssetRegistry; fall back to legacy
    // Provider.supportedAssets JSON only when no dynamic support rows exist for this provider.
    const dynamicCount = await deps.prisma.providerAssetSupport.count({
      where: { providerId: provider.id },
    });

    let providerCompensation = DEFAULT_PROVIDER_COMPENSATION_STROOPS;
    let maxSingleFunding = 10_000_000n;
    let dailyRemainingStroops: bigint | null = null;

    if (dynamicCount > 0) {
      const support = await deps.prisma.providerAssetSupport.findFirst({
        where: {
          providerId: provider.id,
          enabled: true,
          asset: {
            network: "TESTNET",
            assetCode: snapshot.asset.code,
            assetIssuer: snapshot.asset.issuer,
          },
        },
        include: { asset: true },
      });

      if (!support) {
        throw new CoreOrchestrationError(
          "ASSET_UNSUPPORTED",
          `Asset ${snapshot.asset.code} is not approved in the dynamic asset registry for this provider.`,
          { httpStatus: 409 },
        );
      }

      if (
        support.asset.verificationStatus !== "VERIFIED" ||
        support.asset.riskClassification === "REJECTED" ||
        (support.asset.supportStatus !== "VERIFIED_SUPPORTED" &&
          support.asset.supportStatus !== "SUPPORTED_WITH_LIMITATIONS")
      ) {
        throw new CoreOrchestrationError(
          "ASSET_UNSUPPORTED",
          `Asset ${snapshot.asset.code} is classified as ${support.asset.supportStatus}.`,
          { httpStatus: 409 },
        );
      }

      if (support.trustlineStatus !== "VERIFIED" || !support.trustlineAuthorized) {
        throw new CoreOrchestrationError(
          "PROVIDER_UNAVAILABLE",
          `Provider trustline for ${snapshot.asset.code} is not verified and authorized.`,
          { httpStatus: 503, retryable: true },
        );
      }

      if (support.compensationMode === "DISABLED") {
        throw new CoreOrchestrationError(
          "ASSET_UNSUPPORTED",
          `Paid recovery quoting is disabled for ${snapshot.asset.code}.`,
          { httpStatus: 409 },
        );
      }

      providerCompensation = support.minCompensationStroops;
      maxSingleFunding = support.maxSingleFundingStroops;
      const now = new Date();
      const utcMidnight = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0),
      );
      const effectiveDailyFunded =
        support.dailyWindowStartAt < utcMidnight ? 0n : support.dailyFundedStroops;
      dailyRemainingStroops = support.dailyFundingCapStroops - effectiveDailyFunded;

      if (dailyRemainingStroops <= 0n) {
        throw new CoreOrchestrationError(
          "INVENTORY_INSUFFICIENT",
          "Provider daily funding exposure limit reached for this asset.",
          { httpStatus: 503, retryable: true },
        );
      }
    } else {
      const allowLegacyFallback = process.env["NODE_ENV"] === "test";
      if (!allowLegacyFallback) {
        throw new CoreOrchestrationError(
          "ASSET_UNSUPPORTED",
          "No dynamic AssetRegistry entries are configured for this provider.",
          { httpStatus: 409 },
        );
      }
      const supportedAssets = Array.isArray(provider.supportedAssets)
        ? (provider.supportedAssets as unknown as readonly SupportedAssetEntry[])
        : [];
      const supportsAsset = supportedAssets.some(
        (a) => a.code === snapshot.asset.code && a.issuer === snapshot.asset.issuer,
      );
      if (!supportsAsset) {
        throw new CoreOrchestrationError(
          "ASSET_UNSUPPORTED",
          `Asset ${snapshot.asset.code} is not supported by the active Testnet provider.`,
          { httpStatus: 409 },
        );
      }
    }

    const inventory = await deps.prisma.providerInventory.findFirst({
      where: {
        providerId: provider.id,
        network: "TESTNET",
        assetCode: "XLM",
      },
    });

    if (!inventory) {
      throw new CoreOrchestrationError(
        "PROVIDER_UNAVAILABLE",
        "Provider XLM inventory is not configured.",
        { httpStatus: 503, retryable: true },
      );
    }

    if (inventory.status === "PAUSED") {
      throw new CoreOrchestrationError(
        "INVENTORY_PAUSED",
        "Provider XLM inventory is currently paused.",
        { httpStatus: 503, retryable: true },
      );
    }

    if (inventory.status !== "ACTIVE") {
      throw new CoreOrchestrationError(
        "PROVIDER_UNAVAILABLE",
        "Provider XLM inventory is not active.",
        { httpStatus: 503, retryable: true },
      );
    }

    const claimAmount = BigInt(snapshot.amountStroops);
    if (
      claimAmount < inventory.minClaimAmountStroops ||
      claimAmount > inventory.maxClaimAmountStroops
    ) {
      throw new CoreOrchestrationError(
        "ASSET_UNSUPPORTED",
        "Claim amount is outside the provider's configured limits.",
        { httpStatus: 409 },
      );
    }

    const reserveDelta = BigInt(snapshot.recipientAccount.trustlineReserveDeltaStroops);
    const txFee = BigInt(snapshot.recipientAccount.estimatedTxFeeStroops);
    const minNeeded = reserveDelta + txFee;
    const xlmFunding =
      DEFAULT_PROVIDER_XLM_FUNDING_STROOPS > minNeeded
        ? DEFAULT_PROVIDER_XLM_FUNDING_STROOPS
        : minNeeded + 500_000n;

    if (xlmFunding > maxSingleFunding) {
      throw new CoreOrchestrationError(
        "ASSET_UNSUPPORTED",
        "Required XLM funding exceeds the asset's maximum single-recovery limit.",
        { httpStatus: 409 },
      );
    }

    if (dailyRemainingStroops !== null && xlmFunding > dailyRemainingStroops) {
      throw new CoreOrchestrationError(
        "INVENTORY_INSUFFICIENT",
        "Required XLM funding exceeds the remaining daily exposure cap for this asset.",
        { httpStatus: 503, retryable: true },
      );
    }

    if (inventory.availableAmountStroops < xlmFunding) {
      throw new CoreOrchestrationError(
        "INVENTORY_INSUFFICIENT",
        "Provider lacks sufficient available Testnet XLM inventory.",
        { httpStatus: 503, retryable: true },
      );
    }

    return {
      inventoryId: inventory.id,
      providerId: provider.id,
      providerPublicKey: provider.publicKey,
      xlmFundingStroops: xlmFunding.toString(),
      providerCompensationStroops: providerCompensation.toString(),
      platformFeeStroops: "0",
      estimatedNetworkFeeStroops: snapshot.recipientAccount.estimatedTxFeeStroops,
      quoteTtlSeconds,
      policyVersion,
    };
  }

  return {
    selectOfferForClaim,
    async getQuoteOfferForClaim(snapshot: ClaimSnapshot): Promise<ProviderQuoteOffer | null> {
      try {
        return await selectOfferForClaim(snapshot);
      } catch (error) {
        if (error instanceof CoreOrchestrationError) {
          throw error;
        }
        return null;
      }
    },
  };
}
