import { PrismaClient } from "@prisma/client";
import { getServerDatabaseConfig } from "@/config/env";

const globalForPrisma = globalThis as typeof globalThis & {
  __claimliftPrisma?: PrismaClient;
};

/**
 * Creates a new PrismaClient bound to an explicit or env-configured PostgreSQL URL.
 * Never logs DATABASE_URL.
 */
export function createPrismaClient(databaseUrl?: string): PrismaClient {
  const url = databaseUrl ?? getServerDatabaseConfig().databaseUrl;
  return new PrismaClient({
    datasources: {
      db: { url },
    },
    log: process.env["NODE_ENV"] === "development" ? ["warn", "error"] : ["error"],
  });
}

/**
 * Returns the shared server-side PrismaClient singleton.
 * Fails closed if DATABASE_URL is missing or invalid.
 */
export function getPrismaClient(): PrismaClient {
  if (!globalForPrisma.__claimliftPrisma) {
    globalForPrisma.__claimliftPrisma = createPrismaClient();
  }
  return globalForPrisma.__claimliftPrisma;
}

export async function disconnectPrismaClient(): Promise<void> {
  if (globalForPrisma.__claimliftPrisma) {
    await globalForPrisma.__claimliftPrisma.$disconnect();
    delete globalForPrisma.__claimliftPrisma;
  }
}
