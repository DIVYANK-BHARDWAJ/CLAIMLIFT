import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE } from "@/stellar";
import { CoreOrchestrationError } from "@/core/errors";
import type { ProviderSignerPort } from "@/core/ports";

/**
 * Isolated server-only provider signer backed by a disposable Stellar Testnet secret key.
 * NEVER import this module from client components or expose PROVIDER_SIGNER_SECRET_KEY.
 */
export function createEnvTestnetProviderSigner(): ProviderSignerPort {
  function loadKeypair(): Keypair {
    const secret = process.env["PROVIDER_SIGNER_SECRET_KEY"]
      ?.trim()
      .replace(/^["']|["']$/g, "");
    if (!secret || secret.length === 0) {
      throw new CoreOrchestrationError(
        "PROVIDER_SIGNER_UNCONFIGURED",
        "Server-side provider signer is not configured (PROVIDER_SIGNER_SECRET_KEY is unset).",
        { httpStatus: 503, retryable: false },
      );
    }

    try {
      return Keypair.fromSecret(secret);
    } catch (error) {
      throw new CoreOrchestrationError(
        "PROVIDER_SIGNER_UNCONFIGURED",
        "Configured PROVIDER_SIGNER_SECRET_KEY is not a valid Stellar Ed25519 secret key.",
        { httpStatus: 500, cause: error },
      );
    }
  }

  return {
    async getPublicKey(): Promise<string> {
      return loadKeypair().publicKey();
    },

    async signVerifiedTransaction(xdr: string, networkPassphrase: string): Promise<string> {
      if (networkPassphrase !== TESTNET_PASSPHRASE) {
        throw new CoreOrchestrationError(
          "INVALID_REQUEST",
          "Provider signer refuses to sign for any network other than Stellar Testnet.",
          { httpStatus: 400 },
        );
      }

      const keypair = loadKeypair();
      const tx = TransactionBuilder.fromXDR(xdr, TESTNET_PASSPHRASE);
      tx.sign(keypair);
      return tx.toXDR();
    },
  };
}
