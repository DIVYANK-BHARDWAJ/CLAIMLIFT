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
    <div ref={containerRef} className="relative flex items-center">
      {state.connected && state.publicKey ? (
        <>
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-white/15 bg-white/[0.03] px-3.5 text-xs font-medium text-ink transition-colors hover:border-white/30 hover:bg-white/[0.06]"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-brand" aria-hidden="true" />
            <span className="font-mono tracking-tight" title={state.publicKey}>
              {truncateMiddle(state.publicKey, 4, 4)}
            </span>
            <ChevronDown
              className={cn(
                "h-3 w-3 text-ink-muted transition-transform",
                menuOpen && "rotate-180",
              )}
              aria-hidden="true"
            />
          </button>

          {menuOpen ? (
            <div
              role="menu"
              className="absolute top-full right-0 z-50 mt-2.5 w-64 rounded-2xl border border-white/12 bg-[#0b0b12]/95 p-2 text-xs shadow-2xl backdrop-blur-xl"
            >
              <div className="border-b border-white/8 px-3 py-2.5">
                <span className="block text-[10px] font-medium tracking-widest text-ink-muted uppercase">
                  Connected · Testnet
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
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-ink-secondary transition-colors hover:bg-white/[0.05] hover:text-white"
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
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-status-blocked transition-colors hover:bg-rose-500/10"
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
          className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-white/14 bg-white/[0.03] px-4 text-xs font-medium text-ink transition-colors hover:border-white/30 hover:bg-white/[0.07] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isConnecting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-brand" aria-hidden="true" />
              <span>Connecting</span>
            </>
          ) : (
            <>
              <Wallet className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
              <span>Connect Wallet</span>
            </>
          )}
        </button>
      )}

      {error ? (
        <div
          role="alert"
          className="absolute top-full right-0 z-50 mt-2.5 flex w-72 items-start gap-2 rounded-xl border border-status-blocked-border bg-[#12090e]/95 p-3 text-xs text-status-blocked shadow-2xl backdrop-blur-xl"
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
