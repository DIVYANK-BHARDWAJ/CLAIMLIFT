/**
 * Safety guard preventing destructive database test suites from accidentally
 * targeting shared Neon, development, or production-like databases.
 */

const FORBIDDEN_DB_NAMES = new Set([
  "neondb",
  "claimlift_dev",
  "postgres",
  "production",
  "prod",
  "main",
]);

export function assertSafeTestDatabaseUrl(
  rawUrl: string | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  if (!rawUrl || rawUrl.trim().length === 0) {
    throw new Error("TEST_DATABASE_URL is required for database-backed tests.");
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("TEST_DATABASE_URL is not a valid PostgreSQL connection URL.");
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("TEST_DATABASE_URL must use postgres:// or postgresql://.");
  }

  const dbName = parsed.pathname.replace(/^\/+/, "").split("/")[0]?.toLowerCase() ?? "";
  if (!dbName || FORBIDDEN_DB_NAMES.has(dbName)) {
    throw new Error(
      `Refusing to run destructive tests against forbidden database "${dbName || "<empty>"}". Use an isolated database such as "claimlift_test".`,
    );
  }

  if (!dbName.includes("test")) {
    throw new Error(
      `Refusing to run destructive tests against "${dbName}". Database name must explicitly contain "test".`,
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (host.endsWith(".neon.tech")) {
    const allowBranch = env["ALLOW_ISOLATED_NEON_TEST_BRANCH"]?.trim().toLowerCase() === "true";
    if (!allowBranch) {
      throw new Error(
        "Refusing to run destructive tests against a Neon database host without ALLOW_ISOLATED_NEON_TEST_BRANCH=true.",
      );
    }
  }

  return rawUrl.trim();
}
