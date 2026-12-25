import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatApiError } from "@/lib/api-error";

const require = createRequire(import.meta.url);
const yaml = require("js-yaml") as { load: (input: string) => unknown };

const ROOT = process.cwd();
const OPENAPI_PATH = path.join(ROOT, "docs", "openapi.yaml");

interface OpenApiDoc {
  openapi: string;
  paths: Record<
    string,
    Record<
      string,
      {
        responses?: Record<string, { $ref?: string; description?: string }>;
      }
    >
  >;
  components?: {
    schemas?: Record<string, unknown>;
    responses?: Record<string, { headers?: Record<string, unknown> }>;
  };
}

function loadOpenApi(): OpenApiDoc {
  const raw = fs.readFileSync(OPENAPI_PATH, "utf8");
  return yaml.load(raw) as OpenApiDoc;
}

describe("Phase 8: OpenAPI 3.1 specification & wallet UX readiness", () => {
  it("1. docs/openapi.yaml exists and parses as valid OpenAPI 3.1", () => {
    expect(fs.existsSync(OPENAPI_PATH)).toBe(true);
    const doc = loadOpenApi();
    expect(doc.openapi).toBe("3.1.0");
    expect(Object.keys(doc.paths).length).toBe(19);
    const operationCount = Object.values(doc.paths).reduce(
      (sum, methods) => sum + Object.keys(methods).length,
      0,
    );
    expect(operationCount).toBe(20);
  });

  it("2. every documented route exists in src/app/api/v1 and implements the documented HTTP method", () => {
    const doc = loadOpenApi();
    for (const [apiPath, methods] of Object.entries(doc.paths)) {
      const rel = apiPath.replace(/^\/api\/v1\//, "").replace(/\{([^}]+)\}/g, "[$1]");
      const routeFile = path.join(ROOT, "src", "app", "api", "v1", rel, "route.ts");
      expect(fs.existsSync(routeFile), `Missing route file for ${apiPath}`).toBe(true);

      const source = fs.readFileSync(routeFile, "utf8");
      for (const method of Object.keys(methods)) {
        const upper = method.toUpperCase();
        expect(source, `Missing ${upper} handler in ${routeFile}`).toMatch(
          new RegExp(`export\\s+async\\s+function\\s+${upper}\\b`),
        );
      }
    }
  });

  it("3. every documented route has error responses and covers 401/403/409/429(Retry-After)/503", () => {
    const doc = loadOpenApi();
    const allStatusCodes = new Set<string>();

    for (const [apiPath, methods] of Object.entries(doc.paths)) {
      for (const [method, op] of Object.entries(methods)) {
        const codes = Object.keys(op.responses ?? {});
        const errorCodes = codes.filter((c) => c.startsWith("4") || c.startsWith("5"));
        expect(
          errorCodes.length,
          `Route ${method.toUpperCase()} ${apiPath} has no documented error responses`,
        ).toBeGreaterThan(0);
        for (const c of codes) allStatusCodes.add(c);
      }
    }

    expect(allStatusCodes.has("401")).toBe(true);
    expect(allStatusCodes.has("403")).toBe(true);
    expect(allStatusCodes.has("409")).toBe(true);
    expect(allStatusCodes.has("429")).toBe(true);
    expect(allStatusCodes.has("503")).toBe(true);
    expect(doc.components?.responses?.["RateLimited429"]?.headers?.["Retry-After"]).toBeDefined();

    // Ensure no real secrets or raw tokens appear in docs/openapi.yaml
    const raw = fs.readFileSync(OPENAPI_PATH, "utf8");
    expect(raw).not.toMatch(/\bS[A-Z2-7]{55}\b/);
    expect(raw).not.toContain("cl_sess_");
  });

  it("4 & 17. Testnet-only banner is rendered and Mainnet is explicitly rejected", () => {
    const shell = fs.readFileSync(
      path.join(ROOT, "src", "components", "layout", "dashboard-shell.tsx"),
      "utf8",
    );
    expect(shell).toContain('data-testid="testnet-banner"');
    expect(shell).toContain("Stellar Testnet Only");
    expect(shell).toContain("Mainnet is unsupported");
    expect(shell).toContain("Never enter a secret key");
  });

  it("5, 6 & 7. BLOCKED, UNSUPPORTED, and UNAVAILABLE outcomes are rendered in ClaimInspector", () => {
    const inspector = fs.readFileSync(
      path.join(ROOT, "src", "components", "features", "inspect", "claim-inspector.tsx"),
      "utf8",
    );
    expect(inspector).toContain("BLOCKED:");
    expect(inspector).toContain("UNSUPPORTED:");
    expect(inspector).toContain("UNAVAILABLE:");
  });

  it("8, 9, 10 & 11. Quote expiry, net amount, provider compensation, and pre-sign operation summary are rendered", () => {
    const workspace = fs.readFileSync(
      path.join(ROOT, "src", "components", "features", "recover", "recovery-workspace.tsx"),
      "utf8",
    );
    expect(workspace).toContain("useExpiryCountdown");
    expect(workspace).toContain("Expected Net Recipient");
    expect(workspace).toContain("Provider Compensation");
    expect(workspace).toContain('data-testid="pre-sign-operations"');
    expect(workspace).toContain("Review Canonical Operations Before Wallet Signing");
    expect(workspace).toContain("not native reserve sponsorship");
  });

  it("12 & 13. Wallet adapter handles user rejection and rejects non-Testnet networks", () => {
    const adapter = fs.readFileSync(
      path.join(ROOT, "src", "lib", "wallet", "stellar-wallets-kit-adapter.ts"),
      "utf8",
    );
    expect(adapter).toContain("WALLET_USER_REJECTED");
    expect(adapter).toContain("WALLET_WRONG_NETWORK");
    expect(adapter).toContain("STELLAR_TESTNET_PASSPHRASE");
    expect(adapter).not.toMatch(/secretKey|seedPhrase/i);
  });

  it("14. formatApiError handles 401/403/409/429(Retry-After)/503 and timeout states safely", () => {
    const e401 = formatApiError(401, { error: { code: "AUTH_REQUIRED" } });
    expect(e401.code).toBe("AUTH_REQUIRED");
    expect(e401.message).toContain("Authentication is required");

    const e403 = formatApiError(403, { error: { code: "RESOURCE_OWNERSHIP_MISMATCH" } });
    expect(e403.code).toBe("RESOURCE_OWNERSHIP_MISMATCH");
    expect(e403.message).toContain("Ownership mismatch");

    const e409 = formatApiError(409, { error: { code: "QUOTE_EXPIRED" } });
    expect(e409.code).toBe("QUOTE_EXPIRED");
    expect(e409.message).toContain("expired");

    const e429 = formatApiError(429, { error: { code: "RATE_LIMITED" } }, "45");
    expect(e429.code).toBe("RATE_LIMITED");
    expect(e429.message).toContain("45 seconds");

    const e503 = formatApiError(503, { error: { code: "PROVIDER_UNAVAILABLE" } });
    expect(e503.code).toBe("PROVIDER_UNAVAILABLE");
    expect(e503.message).toContain("provider inventory");

    const eTimeout = formatApiError(504, { error: { code: "SUBMISSION_TIMEOUT" } });
    expect(eTimeout.code).toBe("SUBMISSION_TIMEOUT");
    expect(eTimeout.message).toContain("Do NOT retry");
  });

  it("15 & 16. Session IDs, tokens, and private XDR are not rendered in public receipt or wallet UI", () => {
    const receiptPage = fs.readFileSync(
      path.join(ROOT, "src", "app", "receipts", "[hash]", "page.tsx"),
      "utf8",
    );
    const walletBtn = fs.readFileSync(
      path.join(ROOT, "src", "components", "layout", "wallet-button.tsx"),
      "utf8",
    );
    expect(receiptPage).not.toContain("sessionId");
    expect(receiptPage).not.toContain("csrfToken");
    expect(receiptPage).not.toContain("draftTxXdr");
    expect(receiptPage).not.toContain("signedTxXdr");
    expect(walletBtn).not.toContain("sessionId");
    expect(walletBtn).not.toContain("csrfToken");
  });

  it("18. stale Milestone 5 / Live Provider Not Connected banner cannot appear on inspection page", () => {
    const inspector = fs.readFileSync(
      path.join(ROOT, "src", "components", "features", "inspect", "claim-inspector.tsx"),
      "utf8",
    );
    const workspace = fs.readFileSync(
      path.join(ROOT, "src", "components", "features", "recover", "recovery-workspace.tsx"),
      "utf8",
    );
    const inspectRoute = fs.readFileSync(
      path.join(ROOT, "src", "app", "api", "v1", "claims", "inspect", "route.ts"),
      "utf8",
    );

    expect(inspector).not.toContain("Milestone 5");
    expect(inspector).not.toContain("Live Provider Not Connected");
    expect(inspector).not.toContain("UNAVAILABLE_PROVIDER_OFFLINE");
    expect(workspace).not.toContain("Milestone 5");
    expect(workspace).not.toContain("Live Provider Not Connected");
    expect(inspector).toContain("Live Stellar Testnet Diagnosis");
    expect(inspector).toContain("Provider availability verified for eligible recovery routes.");
    expect(inspectRoute).toContain("resolveProviderForInspection");
    expect(inspectRoute).toContain("isLiveProviderConnected");
  });
});
