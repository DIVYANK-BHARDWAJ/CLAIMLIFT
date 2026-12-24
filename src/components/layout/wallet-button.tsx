"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, ChevronDown, Copy, Loader2, LogOut, Wallet, X } from "lucide-react";
import { cn, truncateMiddle } from "@/lib/utils";
import { useWallet } from "@/lib/wallet";

export function WalletButton() {
  const { state, isConnecting, error, connect, disconnect, clearError } = useWallet();
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function handleOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [menuOpen]);

  async function handleCopy() {
    if (!state.publicKey) return;
    try {
      await navigator.clipboard.writeText(state.publicKey);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div ref={containerRef} className="relative flex items-center gap-2">
      {state.connected && state.publicKey ? (
        <>
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-purple-400/35 bg-[#1a1130]/90 px-3.5 text-xs font-medium text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-all hover:border-purple-400/55 hover:bg-[#231740]"
          >
            <Wallet className="h-3.5 w-3.5 text-purple-300" aria-hidden="true" />
            <span className="font-mono tracking-tight" title={state.publicKey}>
              {truncateMiddle(state.publicKey, 4, 4)}
            </span>
            <ChevronDown
              className={cn(
                "h-3.5 w-3.5 text-ink-muted transition-transform",
                menuOpen && "rotate-180",
              )}
              aria-hidden="true"
            />
          </button>

          {menuOpen ? (
            <div
              role="menu"
              className="claimlift-glass absolute top-full right-0 z-50 mt-2 w-64 rounded-xl border border-border-strong p-2 text-xs"
            >
              <div className="border-b border-border px-2.5 py-2">
                <span className="block text-[10px] font-semibold tracking-wider text-ink-muted uppercase">
                  Connected Wallet (Testnet)
                </span>
                <p className="mt-1 font-mono text-[11px] break-all text-ink-secondary">
                  {state.publicKey}
                </p>
              </div>
              <div className="mt-1 space-y-0.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleCopy()}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-ink-secondary transition-colors hover:bg-surface-muted hover:text-ink"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-status-eligible" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{copied ? "Address copied" : "Copy public key"}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    void disconnect();
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-status-blocked transition-colors hover:bg-status-blocked-bg"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Disconnect wallet</span>
                </button>
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <button
          type="button"
          onClick={() => void connect()}
          disabled={isConnecting}
          className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-purple-400/35 bg-[#1a1130]/90 px-4 text-xs font-medium text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-all hover:border-purple-400/60 hover:bg-[#241842] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isConnecting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-purple-300" aria-hidden="true" />
              Connecting...
            </>
          ) : (
            <>
              <Wallet className="h-3.5 w-3.5 text-purple-300" aria-hidden="true" />
              Connect Wallet
            </>
          )}
        </button>
      )}

      {error ? (
        <div
          role="alert"
          className="claimlift-glass absolute top-full right-0 z-50 mt-2 flex w-72 items-start gap-2 rounded-xl border border-status-blocked-border bg-[#220d1b]/95 p-3 text-xs text-status-blocked shadow-xl"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="flex-1 leading-4">{error}</span>
          <button
            type="button"
            onClick={clearError}
            aria-label="Dismiss wallet error"
            className="cursor-pointer rounded p-0.5 hover:bg-rose-500/15"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
