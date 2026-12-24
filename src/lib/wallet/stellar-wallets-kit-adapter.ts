"use client";

import { STELLAR_TESTNET_PASSPHRASE } from "@/config/env";
import {
  WalletAdapterError,
  type SignedMessageResult,
  type SignedTransactionResult,
  type SignMessageRequest,
  type SignTransactionRequest,
  type WalletAdapter,
  type WalletConnectionState,
} from "./adapter";

type KitModule = typeof import("@creit.tech/stellar-wallets-kit");
type SdkModule = typeof import("@creit.tech/stellar-wallets-kit/sdk");
type TypesModule = typeof import("@creit.tech/stellar-wallets-kit/types");

interface LoadedKit {
  readonly kit: SdkModule["StellarWalletsKit"];
  readonly KitEventType: TypesModule["KitEventType"];
  readonly Networks: TypesModule["Networks"];
}

let kitInitPromise: Promise<LoadedKit> | null = null;

/**
 * Lazily initializes @creit.tech/stellar-wallets-kit strictly on the client
 * and strictly configured for Stellar Testnet.
 */
async function ensureKitInitialized(): Promise<LoadedKit> {
  if (typeof window === "undefined") {
    throw new WalletAdapterError(
      "WALLET_UNAVAILABLE",
      "Stellar wallet connections are only available in the browser.",
    );
  }

  if (kitInitPromise !== null) {
    return kitInitPromise;
  }

  kitInitPromise = (async () => {
    const [sdkMod, typesMod, freighterMod, xbullMod, lobstrMod, albedoMod] = await Promise.all([
      import("@creit.tech/stellar-wallets-kit/sdk") as Promise<SdkModule>,
      import("@creit.tech/stellar-wallets-kit/types") as Promise<TypesModule>,
      import("@creit.tech/stellar-wallets-kit/modules/freighter"),
      import("@creit.tech/stellar-wallets-kit/modules/xbull"),
      import("@creit.tech/stellar-wallets-kit/modules/lobstr"),
      import("@creit.tech/stellar-wallets-kit/modules/albedo"),
    ]);

    // Suppress unused type import warning while documenting package root contract.
    type _RootCheck = KitModule;
    void (null as unknown as _RootCheck);

    sdkMod.StellarWalletsKit.init({
      network: typesMod.Networks.TESTNET,
      modules: [
        new freighterMod.FreighterModule(),
        new xbullMod.xBullModule(),
        new lobstrMod.LobstrModule(),
        new albedoMod.AlbedoModule(),
      ],
      authModal: {
        showInstallLabel: true,
        hideUnsupportedWallets: false,
      },
    });

    return {
      kit: sdkMod.StellarWalletsKit,
      KitEventType: typesMod.KitEventType,
      Networks: typesMod.Networks,
    };
  })();

  try {
    return await kitInitPromise;
  } catch (error) {
    kitInitPromise = null;
    throw new WalletAdapterError(
      "WALLET_UNAVAILABLE",
      "Failed to initialize Stellar Wallets Kit.",
      error,
    );
  }
}

function isUserRejection(error: unknown): boolean {
  if (typeof error === "object" && error !== null && "message" in error) {
    const msg = String((error as { message: unknown }).message).toLowerCase();
    return msg.includes("reject") || msg.includes("cancel") || msg.includes("denied");
  }
  return false;
}

const DISCONNECTED_STATE: WalletConnectionState = {
  connected: false,
  publicKey: null,
  networkPassphrase: null,
  walletId: null,
};

/**
 * Concrete WalletAdapter backed by @creit.tech/stellar-wallets-kit v2.
 * Strictly enforces Stellar Testnet and never silently switches to Mainnet.
 */
export function createStellarWalletsKitAdapter(): WalletAdapter {
  let activeUnsubscribe: (() => void) | null = null;

  return {
    async connect(): Promise<WalletConnectionState> {
      const { kit } = await ensureKitInitialized();

      try {
        const { address } = await kit.authModal();
        const networkInfo = await kit.getNetwork();

        if (networkInfo.networkPassphrase !== STELLAR_TESTNET_PASSPHRASE) {
          throw new WalletAdapterError(
            "WALLET_WRONG_NETWORK",
            `Connected wallet is on an unsupported network ("${networkInfo.network}"). Switch to Stellar Testnet and reconnect.`,
          );
        }

        let walletId: string | null = null;
        try {
          walletId = kit.selectedModule.productId;
        } catch {
          walletId = null;
        }

        return {
          connected: true,
          publicKey: address,
          networkPassphrase: networkInfo.networkPassphrase,
          walletId,
        };
      } catch (error) {
        if (error instanceof WalletAdapterError) throw error;
        if (isUserRejection(error)) {
          throw new WalletAdapterError(
            "WALLET_USER_REJECTED",
            "Wallet connection was cancelled by the user.",
            error,
          );
        }
        throw new WalletAdapterError(
          "WALLET_UNAVAILABLE",
          "Could not connect to a Stellar wallet. Ensure a supported wallet extension is installed.",
          error,
        );
      }
    },

    async disconnect(): Promise<void> {
      if (activeUnsubscribe) {
        activeUnsubscribe();
        activeUnsubscribe = null;
      }
      if (kitInitPromise === null) {
        return;
      }
      const { kit } = await ensureKitInitialized();
      await kit.disconnect();
    },

    async getConnectedAccount(): Promise<WalletConnectionState> {
      if (kitInitPromise === null) {
        return DISCONNECTED_STATE;
      }
      try {
        const { kit } = await ensureKitInitialized();
        const { address } = await kit.getAddress();
        if (!address) {
          return DISCONNECTED_STATE;
        }
        const networkInfo = await kit.getNetwork();
        let walletId: string | null = null;
        try {
          walletId = kit.selectedModule.productId;
        } catch {
          walletId = null;
        }
        return {
          connected: true,
          publicKey: address,
          networkPassphrase: networkInfo.networkPassphrase,
          walletId,
        };
      } catch {
        return DISCONNECTED_STATE;
      }
    },

    async verifyTestnetNetwork(): Promise<void> {
      const { kit } = await ensureKitInitialized();
      const networkInfo = await kit.getNetwork();
      if (networkInfo.networkPassphrase !== STELLAR_TESTNET_PASSPHRASE) {
        throw new WalletAdapterError(
          "WALLET_WRONG_NETWORK",
          `Unexpected wallet network "${networkInfo.network}". CLAIMLIFT MVP requires Stellar Testnet.`,
        );
      }
    },

    async signTransaction(request: SignTransactionRequest): Promise<SignedTransactionResult> {
      if (request.networkPassphrase !== STELLAR_TESTNET_PASSPHRASE) {
        throw new WalletAdapterError(
          "WALLET_WRONG_NETWORK",
          "Refusing to sign a transaction for a non-Testnet network passphrase.",
        );
      }

      const { kit } = await ensureKitInitialized();
      const networkInfo = await kit.getNetwork();
      if (networkInfo.networkPassphrase !== STELLAR_TESTNET_PASSPHRASE) {
        throw new WalletAdapterError(
          "WALLET_WRONG_NETWORK",
          `Connected wallet is on "${networkInfo.network}". Switch to Stellar Testnet before signing.`,
        );
      }

      try {
        return await kit.signTransaction(request.xdr, {
          networkPassphrase: request.networkPassphrase,
          ...(request.address !== undefined ? { address: request.address } : {}),
        });
      } catch (error) {
        if (error instanceof WalletAdapterError) throw error;
        if (isUserRejection(error)) {
          throw new WalletAdapterError(
            "WALLET_USER_REJECTED",
            "Transaction signing was rejected in the wallet.",
            error,
          );
        }
        throw new WalletAdapterError(
          "WALLET_SIGNING_FAILED",
          "Wallet failed to sign the requested Testnet transaction.",
          error,
        );
      }
    },

    async signMessage(request: SignMessageRequest): Promise<SignedMessageResult> {
      if (request.networkPassphrase !== STELLAR_TESTNET_PASSPHRASE) {
        throw new WalletAdapterError(
          "WALLET_WRONG_NETWORK",
          "Refusing to sign a message for a non-Testnet network passphrase.",
        );
      }

      const { kit } = await ensureKitInitialized();
      const networkInfo = await kit.getNetwork();
      if (networkInfo.networkPassphrase !== STELLAR_TESTNET_PASSPHRASE) {
        throw new WalletAdapterError(
          "WALLET_WRONG_NETWORK",
          `Connected wallet is on "${networkInfo.network}". Switch to Stellar Testnet before signing.`,
        );
      }

      try {
        return await kit.signMessage(request.message, {
          networkPassphrase: request.networkPassphrase,
          ...(request.address !== undefined ? { address: request.address } : {}),
        });
      } catch (error) {
        if (error instanceof WalletAdapterError) throw error;
        if (isUserRejection(error)) {
          throw new WalletAdapterError(
            "WALLET_USER_REJECTED",
            "Message signing was rejected in the wallet.",
            error,
          );
        }
        throw new WalletAdapterError(
          "WALLET_SIGNING_FAILED",
          "Wallet failed to sign the authentication challenge.",
          error,
        );
      }
    },

    onAccountChange(callback: (publicKey: string | null) => void): () => void {
      let cancelled = false;
      let innerUnsub: (() => void) | null = null;

      void ensureKitInitialized()
        .then(({ kit, KitEventType }) => {
          if (cancelled) return;
          innerUnsub = kit.on(KitEventType.STATE_UPDATED, (event) => {
            callback(event.payload.address ?? null);
          });
          activeUnsubscribe = innerUnsub;
        })
        .catch(() => {
          // Ignore listener attachment failures if browser has no wallet environment.
        });

      return () => {
        cancelled = true;
        if (innerUnsub) {
          innerUnsub();
          innerUnsub = null;
        }
      };
    },
  };
}
