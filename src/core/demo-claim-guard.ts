import { randomUUID } from "node:crypto";
import { CoreOrchestrationError } from "./errors";

export const DEMO_MAX_GRANTS_PER_WALLET_24H = 2;
export const DEMO_MAX_GRANTS_PER_IP_24H = 5;
export const DEMO_MAX_GLOBAL_GRANTS_24H = 50;
export const DEMO_GRANT_ACTIVE_STATUSES = ["RESERVED", "CREATED", "UNKNOWN"] as const;

export interface DemoClaimReservationPort {
  /**
   * Atomically acquires an exclusive global demo-claim lock (e.g. PostgreSQL
   * `pg_advisory_xact_lock`), counts active grants (`RESERVED | CREATED | UNKNOWN`)
   * in the last 24h, and inserts a `RESERVED` placeholder if all quotas allow.
   */
  reserveSlot(input: {
    readonly reservationId: string;
    readonly recipientPublicKey: string;
    readonly ipHash: string;
    readonly assetCode: string;
    readonly assetIssuer: string;
    readonly amountStroops: bigint;
    readonly since: Date;
    readonly limits: {
      readonly perWallet: number;
      readonly perIp: number;
      readonly global: number;
    };
  }): Promise<{ readonly id: string }>;
  recordExpectedTxHash(reservationId: string, txHash: string): Promise<void>;
  markCreated(reservationId: string, balanceId: string, txHash: string): Promise<void>;
  markFailed(reservationId: string): Promise<void>;
  markUnknown(reservationId: string, txHash: string | null): Promise<void>;
}

export type DemoSubmitResult =
  | { readonly outcome: "SUBMITTED"; readonly txHash: string; readonly balanceId: string }
  | { readonly outcome: "REJECTED"; readonly errorMessage: string }
  | { readonly outcome: "TIMEOUT"; readonly txHash: string; readonly errorMessage: string };

export interface DemoClaimExecutionResult {
  readonly status: "CREATED" | "UNKNOWN";
  readonly reservationId: string;
  readonly assetCode: string;
  readonly assetIssuer: string;
  readonly amount: string;
  readonly balanceId: string | null;
  readonly txHash: string;
  readonly message: string;
}

/**
 * Concurrency-safe, two-phase demo claim execution:
 * 1. Atomically reserve quota slot (advisory-locked DB transaction).
 * 2. Prepare Stellar TX and persist `expectedTxHash` BEFORE broadcast.
 * 3. Submit once:
 *    - Explicit rejection -> mark `FAILED` (releases 24h allowance).
 *    - Timeout / ambiguous -> mark `UNKNOWN` (retains slot, blocks blind retry).
 *    - Success -> mark `CREATED` with real `balanceId` and `txHash`.
 */
export async function executeGuardedDemoClaimWithInput(
  deps: {
    readonly store: DemoClaimReservationPort;
    readonly prepareTransaction: () => Promise<{
      readonly expectedTxHash: string;
      readonly submit: () => Promise<DemoSubmitResult>;
    }>;
    readonly now?: (() => Date) | undefined;
  },
  input: {
    readonly recipientPublicKey: string;
    readonly ipHash: string;
    readonly assetCode: string;
    readonly assetIssuer: string;
    readonly amountDecimal: string;
    readonly amountStroops: bigint;
  },
): Promise<DemoClaimExecutionResult & { readonly httpStatus: 201 | 202 }> {
  const now = (deps.now ?? (() => new Date()))();
  const since = new Date(now.getTime() - 86_400_000);
  const reservationId = `dcg_${randomUUID()}`;

  // Phase 1: Atomically lock + count active slots + insert RESERVED placeholder.
  await deps.store.reserveSlot({
    reservationId,
    recipientPublicKey: input.recipientPublicKey,
    ipHash: input.ipHash,
    assetCode: input.assetCode,
    assetIssuer: input.assetIssuer,
    amountStroops: input.amountStroops,
    since,
    limits: {
      perWallet: DEMO_MAX_GRANTS_PER_WALLET_24H,
      perIp: DEMO_MAX_GRANTS_PER_IP_24H,
      global: DEMO_MAX_GLOBAL_GRANTS_24H,
    },
  });

  // Phase 2: Build transaction & persist expectedTxHash BEFORE broadcast.
  let prepared: {
    readonly expectedTxHash: string;
    readonly submit: () => Promise<DemoSubmitResult>;
  };
  try {
    prepared = await deps.prepareTransaction();
  } catch (error) {
    await deps.store.markFailed(reservationId).catch(() => undefined);
    throw error;
  }

  try {
    await deps.store.recordExpectedTxHash(reservationId, prepared.expectedTxHash);
  } catch (error) {
    await deps.store.markFailed(reservationId).catch(() => undefined);
    throw error;
  }

  // Phase 3: Submit once and transition deterministically.
  let submitResult: DemoSubmitResult;
  try {
    submitResult = await prepared.submit();
  } catch (error) {
    await deps.store.markUnknown(reservationId, prepared.expectedTxHash).catch(() => undefined);
    return {
      httpStatus: 202,
      status: "UNKNOWN",
      reservationId,
      assetCode: input.assetCode,
      assetIssuer: input.assetIssuer,
      amount: input.amountDecimal,
      balanceId: null,
      txHash: prepared.expectedTxHash,
      message:
        error instanceof Error
          ? `Submission outcome uncertain (${error.message}). Reconcile txHash before retrying.`
          : "Submission outcome uncertain. Reconcile txHash before retrying.",
    };
  }

  if (submitResult.outcome === "REJECTED") {
    await deps.store.markFailed(reservationId).catch(() => undefined);
    throw new CoreOrchestrationError(
      "PROVIDER_UNAVAILABLE",
      `Demo claim transaction was rejected by Stellar Testnet: ${submitResult.errorMessage}`,
      { httpStatus: 503, retryable: true },
    );
  }

  if (submitResult.outcome === "TIMEOUT") {
    await deps.store.markUnknown(reservationId, submitResult.txHash).catch(() => undefined);
    return {
      httpStatus: 202,
      status: "UNKNOWN",
      reservationId,
      assetCode: input.assetCode,
      assetIssuer: input.assetIssuer,
      amount: input.amountDecimal,
      balanceId: null,
      txHash: submitResult.txHash,
      message: "Submission timed out. Reconcile txHash on Stellar Testnet before retrying.",
    };
  }

  await deps.store.markCreated(reservationId, submitResult.balanceId, submitResult.txHash);
  return {
    httpStatus: 201,
    status: "CREATED",
    reservationId,
    assetCode: input.assetCode,
    assetIssuer: input.assetIssuer,
    amount: input.amountDecimal,
    balanceId: submitResult.balanceId,
    txHash: submitResult.txHash,
    message: "Demo claimable balance created on Stellar Testnet.",
  };
}
