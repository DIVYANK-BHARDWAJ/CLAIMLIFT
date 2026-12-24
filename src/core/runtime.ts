import { createTestnetHorizonClient } from "@/stellar";
import {
  createInMemoryDevStores,
  createOfflineProviderCatalog,
} from "./dev-adapters/in-memory-stores";
import { createRecoveryOrchestrator, type RecoveryOrchestrator } from "./orchestration";
import { createHorizonTestnetSubmitter } from "./reconciliation";
import { createEnvTestnetProviderSigner } from "./signer/provider-signer";

const globalForCore = globalThis as typeof globalThis & {
  __claimliftDevOrchestrator?: RecoveryOrchestrator;
};

/**
 * Returns the server-side orchestration singleton.
 * Member 2 should replace the ephemeral in-memory dev stores and offline provider catalog
 * with PostgreSQL repositories and live provider inventory here.
 */
export function getRecoveryOrchestrator(): RecoveryOrchestrator {
  if (!globalForCore.__claimliftDevOrchestrator) {
    const stores = createInMemoryDevStores();
    globalForCore.__claimliftDevOrchestrator = createRecoveryOrchestrator({
      quotes: stores.quoteRepo,
      attempts: stores.attemptRepo,
      receipts: stores.receiptRepo,
      idempotency: stores.idempotencyStore,
      leases: stores.leaseStore,
      providerCatalog: createOfflineProviderCatalog(),
      providerSigner: createEnvTestnetProviderSigner(),
      submitter: createHorizonTestnetSubmitter(),
      horizonClient: createTestnetHorizonClient(),
    });
  }
  return globalForCore.__claimliftDevOrchestrator;
}
