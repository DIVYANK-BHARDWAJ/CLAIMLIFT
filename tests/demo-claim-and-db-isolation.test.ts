import { describe, expect, it } from "vitest";
import {
  DEMO_GRANT_ACTIVE_STATUSES,
  executeGuardedDemoClaimWithInput,
  type DemoClaimReservationPort,
} from "@/core/demo-claim-guard";
import { CoreOrchestrationError } from "@/core/errors";
import { assertSafeTestDatabaseUrl } from "@/db/test-db-guard";

interface MemGrant {
  id: string;
  recipientPublicKey: string;
  ipHash: string;
  status: "RESERVED" | "CREATED" | "UNKNOWN" | "FAILED";
  txHash: string | null;
  balanceId: string | null;
  createdAt: Date;
}

function createSerializedInMemoryDemoStore() {
  const rows: MemGrant[] = [];
  let lockChain: Promise<void> = Promise.resolve();
  const events: string[] = [];

  async function withGlobalLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = lockChain;
    let release!: () => void;
    lockChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  const store: DemoClaimReservationPort = {
    async reserveSlot(input) {
      return withGlobalLock(async () => {
        await Promise.resolve();
        const active = new Set<string>(DEMO_GRANT_ACTIVE_STATUSES);
        const walletCount = rows.filter(
          (r) =>
            r.recipientPublicKey === input.recipientPublicKey &&
            r.createdAt >= input.since &&
            active.has(r.status),
        ).length;
        const ipCount = rows.filter(
          (r) => r.ipHash === input.ipHash && r.createdAt >= input.since && active.has(r.status),
        ).length;
        const globalCount = rows.filter(
          (r) => r.createdAt >= input.since && active.has(r.status),
        ).length;

        if (walletCount >= input.limits.perWallet) {
          throw new CoreOrchestrationError("RATE_LIMITED", "Wallet limit reached.", {
            httpStatus: 429,
            retryAfterSeconds: 3600,
          });
        }
        if (ipCount >= input.limits.perIp || globalCount >= input.limits.global) {
          throw new CoreOrchestrationError("RATE_LIMITED", "Global/IP limit reached.", {
            httpStatus: 429,
            retryAfterSeconds: 3600,
          });
        }

        rows.push({
          id: input.reservationId,
          recipientPublicKey: input.recipientPublicKey,
          ipHash: input.ipHash,
          status: "RESERVED",
          txHash: null,
          balanceId: null,
          createdAt: new Date(),
        });
        return { id: input.reservationId };
      });
    },
    async recordExpectedTxHash(id, txHash) {
      events.push(`record_expected:${txHash}`);
      const row = rows.find((r) => r.id === id);
      if (row) row.txHash = txHash;
    },
    async markCreated(id, balanceId, txHash) {
      const row = rows.find((r) => r.id === id);
      if (row) {
        row.status = "CREATED";
        row.balanceId = balanceId;
        row.txHash = txHash;
      }
    },
    async markFailed(id) {
      const row = rows.find((r) => r.id === id);
      if (row) row.status = "FAILED";
    },
    async markUnknown(id, txHash) {
      const row = rows.find((r) => r.id === id);
      if (row) {
        row.status = "UNKNOWN";
        if (txHash) row.txHash = txHash;
      }
    },
  };

  return { store, rows, events };
}

describe("Demo claim concurrency safety (TOCTOU fix)", () => {
  it("allows exactly 2 concurrent claims per wallet and rejects the remaining 8 with 429", async () => {
    const { store, rows } = createSerializedInMemoryDemoStore();
    let seq = 0;

    const settled = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        executeGuardedDemoClaimWithInput(
          {
            store,
            prepareTransaction: async () => {
              const id = ++seq;
              const hash = id.toString(16).padStart(64, "0");
              return {
                expectedTxHash: hash,
                submit: async () => {
                  await new Promise((r) => setTimeout(r, 10));
                  return {
                    outcome: "SUBMITTED" as const,
                    txHash: hash,
                    balanceId: `cb_${hash.slice(0, 16)}`,
                  };
                },
              };
            },
          },
          {
            recipientPublicKey: "G_SAME_WALLET",
            ipHash: "ip_same",
            assetCode: "CLDEMO",
            assetIssuer: "G_ISSUER",
            amountDecimal: "100.0000000",
            amountStroops: 1_000_000_000n,
          },
        ),
      ),
    );

    const ok = settled.filter((r) => r.status === "fulfilled");
    const denied = settled.filter((r) => r.status === "rejected");
    expect(ok).toHaveLength(2);
    expect(denied).toHaveLength(8);
    expect(rows.filter((r) => r.status === "CREATED")).toHaveLength(2);
  });

  it("releases allowance on explicit Horizon REJECTED outcome", async () => {
    const { store, rows } = createSerializedInMemoryDemoStore();
    const baseInput = {
      recipientPublicKey: "G_RETRY_WALLET",
      ipHash: "ip_retry",
      assetCode: "CLDEMO",
      assetIssuer: "G_ISSUER",
      amountDecimal: "100.0000000",
      amountStroops: 1_000_000_000n,
    };

    // First attempt rejected by Horizon -> FAILED (does NOT burn 24h allowance)
    await expect(
      executeGuardedDemoClaimWithInput(
        {
          store,
          prepareTransaction: async () => ({
            expectedTxHash: "a".repeat(64),
            submit: async () => ({ outcome: "REJECTED" as const, errorMessage: "tx_bad_seq" }),
          }),
        },
        baseInput,
      ),
    ).rejects.toThrow(/rejected/i);

    expect(rows[0]?.status).toBe("FAILED");

    // Two subsequent successful attempts are STILL permitted
    for (const ch of ["b", "c"]) {
      const res = await executeGuardedDemoClaimWithInput(
        {
          store,
          prepareTransaction: async () => ({
            expectedTxHash: ch.repeat(64),
            submit: async () => ({
              outcome: "SUBMITTED" as const,
              txHash: ch.repeat(64),
              balanceId: `cb_${ch}`,
            }),
          }),
        },
        baseInput,
      );
      expect(res.status).toBe("CREATED");
    }

    expect(rows.filter((r) => r.status === "FAILED")).toHaveLength(1);
    expect(rows.filter((r) => r.status === "CREATED")).toHaveLength(2);
  });

  it("persists expectedTxHash BEFORE broadcast and retains slot as UNKNOWN on timeout", async () => {
    const { store, rows, events } = createSerializedInMemoryDemoStore();
    const hash = "f".repeat(64);

    const res = await executeGuardedDemoClaimWithInput(
      {
        store,
        prepareTransaction: async () => ({
          expectedTxHash: hash,
          submit: async () => {
            events.push("submit_called");
            return { outcome: "TIMEOUT" as const, txHash: hash, errorMessage: "Gateway timeout" };
          },
        }),
      },
      {
        recipientPublicKey: "G_TIMEOUT_WALLET",
        ipHash: "ip_timeout",
        assetCode: "CLDEMO",
        assetIssuer: "G_ISSUER",
        amountDecimal: "100.0000000",
        amountStroops: 1_000_000_000n,
      },
    );

    expect(events).toEqual([`record_expected:${hash}`, "submit_called"]);
    expect(res.httpStatus).toBe(202);
    expect(res.status).toBe("UNKNOWN");
    expect(rows[0]?.status).toBe("UNKNOWN");
    expect(rows[0]?.txHash).toBe(hash);
  });
});

describe("Test database isolation safety guard", () => {
  it("rejects shared Neon, claimlift_dev, neondb, and non-test database names", () => {
    expect(() =>
      assertSafeTestDatabaseUrl("postgresql://user:pass@localhost:5432/claimlift_dev"),
    ).toThrow(/forbidden database/i);
    expect(() => assertSafeTestDatabaseUrl("postgresql://user:pass@localhost:5432/neondb")).toThrow(
      /forbidden database/i,
    );
    expect(() => assertSafeTestDatabaseUrl("postgresql://user:pass@localhost:5432/my_app")).toThrow(
      /must explicitly contain "test"/i,
    );
    expect(() =>
      assertSafeTestDatabaseUrl(
        "postgresql://neondb_owner:pass@ep-demo.ap-southeast-1.aws.neon.tech/claimlift_test",
        {},
      ),
    ).toThrow(/ALLOW_ISOLATED_NEON_TEST_BRANCH/i);
  });

  it("allows isolated local claimlift_test and explicitly opted-in Neon test branches", () => {
    expect(
      assertSafeTestDatabaseUrl("postgresql://postgres:postgres@localhost:5432/claimlift_test"),
    ).toContain("claimlift_test");
    expect(
      assertSafeTestDatabaseUrl(
        "postgresql://user:pass@ep-branch.ap-southeast-1.aws.neon.tech/claimlift_test",
        { ALLOW_ISOLATED_NEON_TEST_BRANCH: "true" },
      ),
    ).toContain("claimlift_test");
  });
});
