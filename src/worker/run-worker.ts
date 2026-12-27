import { getWorkerConfig } from "@/config/env";
import {
  createHorizonTestnetSubmitter,
  createReconciliationWorker,
  createStructuredLogger,
} from "@/core";
import {
  createPostgresProviderInventoryService,
  createPostgresRepositories,
  createPostgresWorkerRepository,
  disconnectPrismaClient,
  ensureActiveDatabaseConnection,
  getPrismaClient,
} from "@/db";

async function main() {
  const config = getWorkerConfig();
  await ensureActiveDatabaseConnection("WORKER");
  const prisma = getPrismaClient("WORKER");
  const repos = createPostgresRepositories(prisma);
  const workerRepo = createPostgresWorkerRepository(prisma);
  const inventoryService = createPostgresProviderInventoryService(prisma);
  const logger = createStructuredLogger();

  const worker = createReconciliationWorker({
    workerRepo,
    attempts: repos.attemptRepo,
    quotes: repos.quoteRepo,
    receipts: repos.receiptRepo,
    leases: repos.leaseStore,
    submitter: createHorizonTestnetSubmitter(),
    onReservationConsumed: (quoteId) => inventoryService.consumeReservationByQuoteId(quoteId),
    onAuditEvent: (ev) => repos.auditLogRepo.record(ev),
    pollIntervalMs: config.pollIntervalMs,
    batchSize: config.batchSize,
    maxRetries: config.maxRetries,
    lockTtlMs: config.lockTtlMs,
    logger,
  });

  const shutdown = async (signal: string) => {
    logger.info("worker_shutdown_signal", { signal });
    await worker.stop();
    await disconnectPrismaClient();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  worker.start();
}

void main();
