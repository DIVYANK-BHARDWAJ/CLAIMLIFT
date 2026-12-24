"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  WalletAdapterError,
  type SignedTransactionResult,
  type SignTransactionRequest,
  type WalletAdapter,
  type WalletConnectionState,
} from "./adapter";
import { createStellarWalletsKitAdapter } from "./stellar-wallets-kit-adapter";

const INITIAL_STATE: WalletConnectionState = {
  connected: false,
  publicKey: null,
  networkPassphrase: null,
  walletId: null,
};

export interface WalletContextValue {
  readonly state: WalletConnectionState;
  readonly isConnecting: boolean;
  readonly error: string | null;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  signTransaction(request: SignTransactionRequest): Promise<SignedTransactionResult>;
  clearError(): void;
}

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({
  children,
  adapter: injectedAdapter,
}: {
  children: ReactNode;
  adapter?: WalletAdapter | undefined;
}) {
  const adapterRef = useRef<WalletAdapter>(injectedAdapter ?? createStellarWalletsKitAdapter());
  const [state, setState] = useState<WalletConnectionState>(INITIAL_STATE);
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const adapter = adapterRef.current;
    if (!adapter.onAccountChange) return;
    return adapter.onAccountChange((publicKey) => {
      setState((prev) =>
        publicKey === null ? INITIAL_STATE : { ...prev, connected: true, publicKey },
      );
    });
  }, []);

  const connect = useCallback(async () => {
    setIsConnecting(true);
    setError(null);
    try {
      const nextState = await adapterRef.current.connect();
      setState(nextState);
    } catch (err) {
      setState(INITIAL_STATE);
      setError(
        err instanceof WalletAdapterError
          ? err.message
          : "Unable to connect to Stellar wallet on Testnet.",
      );
    } finally {
      setIsConnecting(false);
    }
  }, []);

  const disconnect = useCallback(async () => {
    setError(null);
    try {
      await adapterRef.current.disconnect();
    } finally {
      setState(INITIAL_STATE);
    }
  }, []);

  const signTransaction = useCallback(async (request: SignTransactionRequest) => {
    setError(null);
    try {
      await adapterRef.current.verifyTestnetNetwork();
      return await adapterRef.current.signTransaction(request);
    } catch (err) {
      const message =
        err instanceof WalletAdapterError
          ? err.message
          : "Failed to sign transaction with connected wallet.";
      setError(message);
      throw err;
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);

  const value = useMemo<WalletContextValue>(
    () => ({
      state,
      isConnecting,
      error,
      connect,
      disconnect,
      signTransaction,
      clearError,
    }),
    [state, isConnecting, error, connect, disconnect, signTransaction, clearError],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (ctx === null) {
    throw new Error("useWallet must be used inside a WalletProvider.");
  }
  return ctx;
}
