import { afterEach, describe, expect, it } from "vitest";
import {
  getPublicNetworkConfig,
  getServerDatabaseConfig,
  STELLAR_TESTNET_HORIZON_URL,
  STELLAR_TESTNET_PASSPHRASE,
} from "@/config/env";
import { truncateMiddle } from "@/lib/utils";
import {
  buildPooledDatabaseUrl,
  disconnectPrismaClient,
  ensureActiveDatabaseConnection,
  getConnectionPoolConfig,
} from "@/db";

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("getPublicNetworkConfig", () => {
  it("defaults to Stellar Testnet configuration", () => {
    delete process.env["NEXT_PUBLIC_STELLAR_NETWORK"];
    delete process.env["NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE"];
    delete process.env["NEXT_PUBLIC_HORIZON_URL"];

    expect(getPublicNetworkConfig()).toEqual({
      network: "TESTNET",
      networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
      horizonUrl: STELLAR_TESTNET_HORIZON_URL,
    });
  });

  it("rejects non-Testnet network values", () => {
    process.env["NEXT_PUBLIC_STELLAR_NETWORK"] = "PUBLIC";
    expect(() => getPublicNetworkConfig()).toThrow(/Testnet-only/i);
  });

  it("rejects unexpected network passphrases", () => {
    process.env["NEXT_PUBLIC_STELLAR_NETWORK"] = "TESTNET";
    process.env["NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE"] =
      "Public Global Stellar Network ; September 2015";
    expect(() => getPublicNetworkConfig()).toThrow(/Only Stellar Testnet is permitted/i);
  });
});

describe("truncateMiddle", () => {
  it("shortens long Stellar identifiers", () => {
    const key = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
    expect(truncateMiddle(key)).toBe("GAAAAA...AAAWHF");
  });

  it("returns short values unchanged", () => {
    expect(truncateMiddle("TLIFT")).toBe("TLIFT");
  });
});

describe("getServerDatabaseConfig", () => {
  it("fails closed when DATABASE_URL is missing", () => {
    delete process.env["DATABASE_URL"];
    expect(() => getServerDatabaseConfig()).toThrow(/DATABASE_URL is required/i);
  });

  it("rejects non-postgres connection strings", () => {
    process.env["DATABASE_URL"] = "mysql://user:pass@localhost:3306/db";
    expect(() => getServerDatabaseConfig()).toThrow(/postgres/i);
  });

  it("configures explicit web and worker pool budgets and auto-enables pgbouncer for Neon -pooler hosts", () => {
    process.env["DATABASE_URL"] =
      "postgresql://user:pass@ep-demo-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require";
    process.env["DATABASE_POOL_LIMIT"] = "6";
    process.env["WORKER_DATABASE_POOL_LIMIT"] = "2";
    process.env["DATABASE_POOL_TIMEOUT_SECONDS"] = "12";

    const web = getConnectionPoolConfig("WEB");
    const worker = getConnectionPoolConfig("WORKER");
    expect(web.connectionLimit).toBe(6);
    expect(worker.connectionLimit).toBe(2);
    expect(web.poolTimeoutSeconds).toBe(12);
    expect(web.pgbouncer).toBe(true);

    const built = buildPooledDatabaseUrl(process.env["DATABASE_URL"], "WEB");
    expect(built.url).toContain("connection_limit=6");
    expect(built.url).toContain("pool_timeout=12");
    expect(built.url).toContain("pgbouncer=true");
  });

  it("fails closed when the authoritative database is unreachable (no automatic failover to empty backup)", async () => {
    const prevDb = process.env["DATABASE_URL"];

    await disconnectPrismaClient();
    process.env["DATABASE_URL"] = "postgresql://postgres:postgres@127.0.0.1:59999/dead_primary";

    try {
      await expect(ensureActiveDatabaseConnection("WEB")).rejects.toMatchObject({
        code: "DATABASE_UNAVAILABLE",
        httpStatus: 503,
        retryable: true,
        retryAfterSeconds: 5,
      });
    } finally {
      await disconnectPrismaClient();
      if (prevDb !== undefined) process.env["DATABASE_URL"] = prevDb;
      else delete process.env["DATABASE_URL"];
    }
  });
});
