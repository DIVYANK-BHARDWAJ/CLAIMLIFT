import { afterEach, describe, expect, it } from "vitest";
import {
  getPublicNetworkConfig,
  getServerDatabaseConfig,
  STELLAR_TESTNET_HORIZON_URL,
  STELLAR_TESTNET_PASSPHRASE,
} from "@/config/env";
import { truncateMiddle } from "@/lib/utils";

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

  it("accepts a valid postgresql URL", () => {
    process.env["DATABASE_URL"] = "postgresql://postgres:postgres@localhost:5432/claimlift_test";
    expect(getServerDatabaseConfig().databaseUrl).toContain("postgresql://");
  });
});
