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
import { STELLAR_TESTNET_PASSPHRASE } from "@/config/env";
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

export interface ClientAuthSession {
  readonly sessionId: string;
  readonly publicKey: string;
  readonly actorType: "RECIPIENT" | "PROVIDER";
  readonly expiresAt: string;
  readonly csrfToken?: string | undefined;
}

export interface WalletContextValue {
  readonly state: WalletConnectionState;
  readonly authSession: ClientAuthSession | null;
  readonly isConnecting: boolean;
  readonly isAuthenticating: boolean;
  readonly error: string | null;
  connect(): Promise<void>;
  authenticate(): Promise<ClientAuthSession | null>;
  logout(): Promise<void>;
  disconnect(): Promise<void>;
  signTransaction(request: SignTransactionRequest): Promise<SignedTransactionResult>;
  clearAuthSession(): void;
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
  const [authSession, setAuthSession] = useState<ClientAuthSession | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/auth/session", { credentials: "same-origin" })
      .then(async (res) => {
        if (!active || !res.ok) return;
        const data = (await res.json()) as { session?: ClientAuthSession; csrfToken?: string };
        if (active && data.session) {
          setAuthSession({ ...data.session, csrfToken: data.csrfToken });
        }
      })
      .catch(() => {
        // Ignore unauthenticated startup state
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const adapter = adapterRef.current;
    if (!adapter.onAccountChange) return;
    return adapter.onAccountChange((publicKey) => {
      setState((prev) =>
        publicKey === null ? INITIAL_STATE : { ...prev, connected: true, publicKey },
      );
      setAuthSession((prev) => (prev && prev.publicKey !== publicKey ? null : prev));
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

  const authenticate = useCallback(async (): Promise<ClientAuthSession | null> => {
    const publicKey = state.publicKey;
    if (!publicKey) {
      setError("Connect your Stellar Testnet wallet before signing in.");
      return null;
    }

    const signMessageFn = adapterRef.current.signMessage;
    if (!signMessageFn) {
      setError("Connected wallet adapter does not support message signing.");
      return null;
    }

    setIsAuthenticating(true);
    setError(null);

    try {
      const challengeRes = await fetch("/api/v1/auth/challenge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ publicKey }),
      });
      const challengeData = (await challengeRes.json()) as {
        challengeId?: string;
        challengeMessage?: string;
        network?: string;
        domain?: string;
        purpose?: string;
        error?: { message?: string };
      };

      if (!challengeRes.ok || !challengeData.challengeId || !challengeData.challengeMessage) {
        setError(challengeData.error?.message ?? "Failed to obtain authentication challenge.");
        return null;
      }

      const signed = await signMessageFn({
        message: challengeData.challengeMessage,
        networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
        address: publicKey,
      });

      const verifyRes = await fetch("/api/v1/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          challengeId: challengeData.challengeId,
          publicKey,
          signature: signed.signedMessage,
          network: challengeData.network,
          domain: challengeData.domain,
          purpose: challengeData.purpose,
        }),
      });
      const verifyData = (await verifyRes.json()) as {
        session?: ClientAuthSession;
        csrfToken?: string;
        error?: { message?: string };
      };

      if (!verifyRes.ok || !verifyData.session) {
        setError(verifyData.error?.message ?? "Wallet authentication verification failed.");
        return null;
      }

      const nextSession = { ...verifyData.session, csrfToken: verifyData.csrfToken };
      setAuthSession(nextSession);
      return nextSession;
    } catch (err) {
      setError(
        err instanceof WalletAdapterError
          ? err.message
          : "Wallet authentication failed or was cancelled.",
      );
      return null;
    } finally {
      setIsAuthenticating(false);
    }
  }, [state.publicKey]);

  const logout = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (authSession?.csrfToken) {
        headers["x-csrf-token"] = authSession.csrfToken;
      }
      await fetch("/api/v1/auth/logout", {
        method: "POST",
        headers,
        credentials: "same-origin",
      });
    } finally {
      setAuthSession(null);
    }
  }, [authSession]);

  const disconnect = useCallback(async () => {
    setError(null);
    try {
      await Promise.allSettled([adapterRef.current.disconnect(), logout()]);
    } finally {
      setState(INITIAL_STATE);
      setAuthSession(null);
    }
  }, [logout]);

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

  const clearAuthSession = useCallback(() => setAuthSession(null), []);
  const clearError = useCallback(() => setError(null), []);

  const value = useMemo<WalletContextValue>(
    () => ({
      state,
      authSession,
      isConnecting,
      isAuthenticating,
      error,
      connect,
      authenticate,
      logout,
      disconnect,
      signTransaction,
      clearAuthSession,
      clearError,
    }),
    [
      state,
      authSession,
      isConnecting,
      isAuthenticating,
      error,
      connect,
      authenticate,
      logout,
      disconnect,
      signTransaction,
      clearAuthSession,
      clearError,
    ],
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
