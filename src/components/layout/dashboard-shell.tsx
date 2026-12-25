"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Globe, KeyRound, Menu, Radio, X } from "lucide-react";
import { STELLAR_TESTNET_HORIZON_URL, STELLAR_TESTNET_PASSPHRASE } from "@/config/env";
import { cn } from "@/lib/utils";
import { WalletProvider } from "@/lib/wallet";
import { BrandMark, StellarMark } from "./brand-mark";
import { NAV_ITEMS } from "./nav-items";
import { WalletButton } from "./wallet-button";

export interface DashboardShellProps {
  children: ReactNode;
}

const HORIZON_HOST = new URL(STELLAR_TESTNET_HORIZON_URL).hostname;

function SidebarContent({ onNavigate }: { onNavigate?: (() => void) | undefined }) {
  const pathname = usePathname();

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-[#0a0614]">
      {/* Subtle purple ambient wave at bottom of sidebar */}
      <svg
        viewBox="0 0 320 260"
        fill="none"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-64 w-full opacity-80"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="sidebar-glow" cx="25%" cy="72%" r="72%">
            <stop offset="0%" stopColor="#9333ea" stopOpacity="0.45" />
            <stop offset="55%" stopColor="#4c1d95" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#0a0614" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="sidebar-arc" x1="0" y1="210" x2="320" y2="120">
            <stop offset="0%" stopColor="#a855f7" stopOpacity="0.15" />
            <stop offset="48%" stopColor="#c084fc" stopOpacity="0.7" />
            <stop offset="100%" stopColor="#7c3aed" stopOpacity="0" />
          </linearGradient>
        </defs>
        <rect width="320" height="260" fill="url(#sidebar-glow)" />
        <path
          d="M-20 198 C 80 155, 190 120, 340 162"
          stroke="url(#sidebar-arc)"
          strokeWidth="2.5"
          fill="none"
        />
        <path
          d="M-20 206 C 95 162, 185 132, 340 174"
          stroke="url(#sidebar-arc)"
          strokeWidth="1"
          strokeOpacity="0.45"
          fill="none"
        />
      </svg>

      {/* Brand Header */}
      <Link
        href="/"
        onClick={() => onNavigate?.()}
        className="relative z-10 flex items-center gap-3 px-5 pt-6 pb-7"
      >
        <BrandMark className="h-8 w-8 shrink-0" />
        <div className="min-w-0">
          <span className="block text-[19px] leading-none font-bold tracking-tight text-white">
            CLAIMLIFT
          </span>
          <div className="mt-1.5 flex items-center gap-2">
            <span className="truncate text-[11px] text-ink-muted">
              Stellar Recovery Infrastructure
            </span>
            <span className="shrink-0 rounded-full border border-purple-400/25 bg-purple-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-purple-200">
              v2.0
            </span>
          </div>
        </div>
      </Link>

      {/* Primary Navigation */}
      <nav className="relative z-10 flex-1 space-y-1.5 px-3" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => {
                onNavigate?.();
              }}
              className={cn(
                "group relative flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition-all duration-200",
                isActive
                  ? "border border-purple-400/30 bg-gradient-to-r from-[#7c3aed]/90 via-[#5b21b6]/55 to-[#241345]/25 text-white shadow-[0_6px_22px_rgba(124,58,237,0.28)]"
                  : "border border-transparent text-ink-secondary hover:bg-purple-500/10 hover:text-white",
              )}
            >
              <Icon
                className={cn(
                  "h-4.5 w-4.5 shrink-0 transition-colors",
                  isActive ? "text-white" : "text-ink-muted group-hover:text-purple-200",
                )}
                aria-hidden="true"
              />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Stellar Testnet Bottom Panel */}
      <div className="relative z-10 p-4">
        <div className="rounded-2xl border border-purple-400/20 bg-[#120b24]/85 p-4 backdrop-blur-md">
          <div className="flex items-center gap-2.5 text-white">
            <StellarMark className="h-5 w-5 text-emerald-300" />
            <span className="text-sm font-semibold tracking-tight">Stellar Testnet</span>
          </div>

          <dl className="mt-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="flex items-center gap-1.5 text-ink-muted">
                <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Network</span>
              </dt>
              <dd className="font-medium text-ink">Testnet</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="flex items-center gap-1.5 text-ink-muted">
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Horizon</span>
              </dt>
              <dd
                className="max-w-[140px] truncate font-mono text-[11px] text-ink-secondary"
                title={STELLAR_TESTNET_HORIZON_URL}
              >
                {HORIZON_HOST}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="flex items-center gap-1.5 text-ink-muted">
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Passphrase</span>
              </dt>
              <dd className="font-medium text-ink-secondary" title={STELLAR_TESTNET_PASSPHRASE}>
                Stellar Testnet
              </dd>
            </div>
          </dl>

          <div className="mt-4">
            <span className="inline-flex items-center rounded-md border border-purple-400/30 bg-purple-500/18 px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wider text-purple-200 uppercase">
              ENV: DEVELOPMENT
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function NetworkStatusSelector() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="inline-flex h-10 cursor-pointer items-center gap-2.5 rounded-xl border border-border-strong bg-[#150f27]/85 px-4 text-xs font-medium text-ink transition-colors hover:border-purple-400/45 hover:bg-[#1c1434]"
      >
        <span
          className="h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]"
          aria-hidden="true"
        />
        <span>Stellar Testnet</span>
        <ChevronDown
          className={cn("h-3.5 w-3.5 text-ink-muted transition-transform", open && "rotate-180")}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Active Stellar network details"
          className="claimlift-glass absolute top-full left-0 z-50 mt-2 w-80 rounded-xl border border-border-strong p-4 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-white">Stellar Testnet Only</span>
            <span className="rounded-full border border-status-eligible-border bg-status-eligible-bg px-2 py-0.5 font-mono text-[10px] text-status-eligible">
              ACTIVE
            </span>
          </div>
          <p className="mt-2 leading-5 text-ink-secondary">
            Mainnet is explicitly disabled for this MVP. No real-value assets or live funds are
            processed.
          </p>
          <div className="mt-3 space-y-1.5 border-t border-border pt-3 font-mono text-[11px]">
            <div className="flex justify-between gap-2">
              <span className="text-ink-muted">Horizon:</span>
              <span className="truncate text-ink">{HORIZON_HOST}</span>
            </div>
            <div className="text-ink-muted">
              Passphrase: <span className="text-ink-secondary">{STELLAR_TESTNET_PASSPHRASE}</span>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function DashboardShell({ children }: DashboardShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <WalletProvider>
      <div className="relative flex min-h-screen bg-canvas text-ink">
        {/* Global ambient midnight-purple glows */}
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
          <div className="absolute -top-48 right-[8%] h-[420px] w-[620px] rounded-full bg-purple-700/18 blur-[120px]" />
          <div className="absolute top-[38%] left-[18%] h-[340px] w-[420px] rounded-full bg-violet-800/12 blur-[120px]" />
        </div>

        {/* Desktop Sidebar (~272-292px matching ~300px on 1640px desktop) */}
        <aside className="hidden w-[272px] shrink-0 border-r border-border lg:block xl:w-[292px]">
          <div className="sticky top-0 h-screen">
            <SidebarContent />
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen ? (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="fixed inset-0 bg-black/65 backdrop-blur-xs"
              aria-hidden="true"
              onClick={() => setMobileMenuOpen(false)}
            />
            <div className="relative flex w-[280px] max-w-[82vw] flex-col border-r border-border-strong bg-[#0a0614] shadow-2xl">
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="absolute top-5 right-4 z-20 cursor-pointer rounded-lg p-1.5 text-ink-muted hover:bg-surface-muted hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
              <SidebarContent onNavigate={() => setMobileMenuOpen(false)} />
            </div>
          </div>
        ) : null}

        {/* Main Content Column */}
        <div className="relative z-10 flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-[72px] items-center justify-between gap-4 border-b border-border bg-[#07040f]/75 px-4 backdrop-blur-md sm:px-6 lg:px-8">
            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-label="Open navigation menu"
                onClick={() => setMobileMenuOpen(true)}
                className="cursor-pointer rounded-xl border border-border-strong bg-surface p-2 text-ink-secondary hover:text-white lg:hidden"
              >
                <Menu className="h-4.5 w-4.5" />
              </button>
              <NetworkStatusSelector />
            </div>

            <div className="flex items-center gap-3">
              <WalletButton />
            </div>
          </header>

          <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            <div className="mx-auto max-w-[1320px] space-y-6">
              <div
                role="note"
                data-testid="testnet-banner"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-100"
              >
                <span className="font-medium">
                  <strong className="font-semibold text-amber-200">Stellar Testnet Only:</strong>{" "}
                  Mainnet is unsupported. Do not use real-value assets. Never enter a secret key.
                </span>
                <span className="font-mono text-[11px] text-amber-200/80">
                  Test SDF Network ; September 2015
                </span>
              </div>
              {children}
            </div>
          </main>
        </div>
      </div>
    </WalletProvider>
  );
}
