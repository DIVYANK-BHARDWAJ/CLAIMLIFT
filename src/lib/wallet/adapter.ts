/**
 * Clean wallet adapter boundary for CLAIMLIFT.
 *
 * Keeps @creit.tech/stellar-wallets-kit isolated so UI and recovery code
 * never couple directly to a specific wallet SDK.
 *
 * Security invariants:
 * - Never requests, accepts, or stores a user's secret key.
 * - Never generates fake or simulated wallet signatures.
 * - Rejects non-Testnet networks and never silently switches to Mainnet.
 */

export type WalletAdapterErrorCode =
  | "WALLET_NOT_CONNECTED"
  | "WALLET_WRONG_NETWORK"
  | "WALLET_USER_REJECTED"
  | "WALLET_UNAVAILABLE"
  | "WALLET_SIGNING_FAILED";

export class WalletAdapterError extends Error {
  public readonly code: WalletAdapterErrorCode;

  constructor(code: WalletAdapterErrorCode, message: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "WalletAdapterError";
    this.code = code;
  }
}

export interface WalletConnectionState {
  readonly connected: boolean;
  readonly publicKey: string | null;
  readonly networkPassphrase: string | null;
  readonly walletId: string | null;
}

export interface SignTransactionRequest {
  readonly xdr: string;
  readonly networkPassphrase: string;
  readonly address?: string | undefined;
}

export interface SignedTransactionResult {
  readonly signedTxXdr: string;
  readonly signerAddress?: string | undefined;
}

export interface SignMessageRequest {
  readonly message: string;
  readonly networkPassphrase: string;
  readonly address?: string | undefined;
}

export interface SignedMessageResult {
  readonly signedMessage: string;
  readonly signerAddress?: string | undefined;
}

export interface WalletAdapter {
  connect(): Promise<WalletConnectionState>;
  disconnect(): Promise<void>;
  getConnectedAccount(): Promise<WalletConnectionState>;
  verifyTestnetNetwork(): Promise<void>;
  signTransaction(request: SignTransactionRequest): Promise<SignedTransactionResult>;
  signMessage?(request: SignMessageRequest): Promise<SignedMessageResult>;
  onAccountChange?(callback: (publicKey: string | null) => void): () => void;
}
