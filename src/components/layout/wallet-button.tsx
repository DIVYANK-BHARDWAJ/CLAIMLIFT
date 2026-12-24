"use client";

import { AlertTriangle, Loader2, LogOut, Wallet, X } from "lucide-react";
import { Button } from "@/components/ui";
import { truncateMiddle } from "@/lib/utils";
import { useWallet } from "@/lib/wallet";

export function WalletButton() {
  const { state, isConnecting, error, connect, disconnect, clearError } = useWallet();

  return (
    <div className="relative flex items-center gap-2">
      {state.connected && state.publicKey ? (
        <div className="flex items-center gap-2 rounded-lg border border-status-eligible-border bg-status-eligible-bg px-2.5 py-1 text-xs">
          <span className="h-2 w-2 rounded-full bg-status-eligible" aria-hidden="true" />
          <span className="font-mono font-medium text-status-eligible" title={state.publicKey}>
            {truncateMiddle(state.publicKey, 5, 5)}
          </span>
          <button
            type="button"
            onClick={() => void disconnect()}
            title="Disconnect wallet"
            aria-label="Disconnect wallet"
            className="rounded p-1 text-status-eligible/80 transition-colors hover:bg-status-eligible/10 hover:text-status-eligible"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <Button variant="primary" size="sm" onClick={() => void connect()} disabled={isConnecting}>
          {isConnecting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              Connecting...
            </>
          ) : (
            <>
              <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
              Connect Wallet
            </>
          )}
        </Button>
      )}

      {error ? (
        <div
          role="alert"
          className="absolute top-full right-0 z-50 mt-2 flex w-72 items-start gap-2 rounded-lg border border-status-blocked-border bg-status-blocked-bg p-2.5 text-xs text-status-blocked shadow-md"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="flex-1 leading-4">{error}</span>
          <button
            type="button"
            onClick={clearError}
            aria-label="Dismiss wallet error"
            className="rounded p-0.5 hover:bg-status-blocked/10"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
