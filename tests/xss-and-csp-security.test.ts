import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isSafeTxHash, sanitizeExternalHttpsUrl } from "@/lib/utils";
import nextConfig from "../next.config";

const SRC_ROOT = path.join(process.cwd(), "src");

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe("XSS, script-injection & CSP security regression tests", () => {
  it("rejects javascript:, data:, vbscript:, http:, and non-allowlisted external URLs", () => {
    expect(sanitizeExternalHttpsUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeExternalHttpsUrl("JAVASCRIPT:alert(1)")).toBeNull();
    expect(sanitizeExternalHttpsUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizeExternalHttpsUrl("vbscript:msgbox(1)")).toBeNull();
    expect(sanitizeExternalHttpsUrl("http://stellar.expert/explorer/testnet/tx/abc")).toBeNull();
    expect(sanitizeExternalHttpsUrl("https://evil.example/explorer/testnet/tx/abc")).toBeNull();
    expect(sanitizeExternalHttpsUrl("not-a-url")).toBeNull();
    expect(sanitizeExternalHttpsUrl(null)).toBeNull();

    const valid = `https://stellar.expert/explorer/testnet/tx/${"a".repeat(64)}`;
    expect(sanitizeExternalHttpsUrl(valid)).toBe(valid);
  });

  it("validates 64-hex Stellar transaction hashes and rejects injection payloads", () => {
    expect(isSafeTxHash("<script>alert(1)</script>")).toBe(false);
    expect(isSafeTxHash("../../api/v1/auth/logout")).toBe(false);
    expect(isSafeTxHash("javascript:alert(1)")).toBe(false);
    expect(isSafeTxHash("a".repeat(63))).toBe(false);
    expect(isSafeTxHash("g".repeat(64))).toBe(false);
    expect(isSafeTxHash("a".repeat(64))).toBe(true);
    expect(isSafeTxHash("A".repeat(64))).toBe(true);
  });

  it("contains zero dangerous HTML, eval, or dynamic script sinks anywhere in src/", () => {
    const bannedPatterns = [
      /\bdangerouslySetInnerHTML\b/,
      /\.innerHTML\b/,
      /\.outerHTML\b/,
      /\.insertAdjacentHTML\b/,
      /\bdocument\.write\b/,
      /\beval\s*\(/,
      /\bnew\s+Function\b/,
      /javascript:/i,
      /createElement\(\s*['"]script['"]/,
    ];

    const files = walkFiles(SRC_ROOT);
    expect(files.length).toBeGreaterThan(20);

    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      for (const pattern of bannedPatterns) {
        expect(pattern.test(content), `Found banned sink ${pattern} in ${file}`).toBe(false);
      }
    }
  });

  it("enforces a strict Content-Security-Policy header without unsafe-eval", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const globalRule = rules.find((r) => r.source === "/:path*");
    expect(globalRule).toBeDefined();

    const csp = globalRule?.headers.find((h) => h.key === "Content-Security-Policy")?.value ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("https://horizon-testnet.stellar.org");
  });

  it("guards external explorer and receipt hash links with URL/hash validators", () => {
    const receiptPage = fs.readFileSync(
      path.join(SRC_ROOT, "app", "receipts", "[hash]", "page.tsx"),
      "utf8",
    );
    const historyView = fs.readFileSync(
      path.join(SRC_ROOT, "components", "features", "history", "history-view.tsx"),
      "utf8",
    );
    const homePage = fs.readFileSync(path.join(SRC_ROOT, "app", "page.tsx"), "utf8");

    expect(receiptPage).toContain("sanitizeExternalHttpsUrl(");
    expect(historyView).toContain("isSafeTxHash(");
    expect(homePage).toContain("isSafeTxHash(");
  });
});
