"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Menu, X } from "lucide-react";
import { STELLAR_TESTNET_HORIZON_URL, STELLAR_TESTNET_PASSPHRASE } from "@/config/env";
import { cn } from "@/lib/utils";
import { WalletProvider } from "@/lib/wallet";
import { BrandMark } from "./brand-mark";
import { NAV_ITEMS } from "./nav-items";
import { WalletButton } from "./wallet-button";

export interface DashboardShellProps {
  children: ReactNode;
}

const HORIZON_HOST = new URL(STELLAR_TESTNET_HORIZON_URL).hostname;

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
    <div ref={ref} className="relative" data-testid="testnet-banner">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Stellar Testnet Only — Mainnet is unsupported. Never enter a secret key."
        className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-white/[0.12] bg-[#0a0a10]/80 px-3.5 text-[12px] font-medium tracking-[-0.01em] text-ink transition-colors hover:border-white/25 hover:bg-white/[0.06]"
      >
        <span
          className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]"
          aria-hidden="true"
        />
        <span className="hidden sm:inline">Stellar Testnet</span>
        <span className="sm:hidden">Testnet</span>
        <ChevronDown
          className={cn(
            "h-3 w-3 text-ink-muted transition-transform duration-200",
            open && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Active Stellar network details"
          className="absolute top-full right-0 z-50 mt-2.5 w-80 rounded-2xl border border-white/12 bg-[#0a0a10]/95 p-4 text-xs shadow-2xl backdrop-blur-xl"
        >
          <div className="flex items-center justify-between">
            <span className="font-medium text-white">Stellar Testnet Only</span>
            <span className="rounded-full border border-status-eligible-border bg-status-eligible-bg px-2 py-0.5 font-mono text-[10px] text-status-eligible">
              ACTIVE
            </span>
          </div>
          <p className="mt-2 leading-5 text-ink-secondary">
            Mainnet is unsupported for this MVP. Never use real-value assets or enter a secret key.
          </p>
          <div className="mt-3 space-y-1.5 border-t border-white/8 pt-3 font-mono text-[11px]">
            <div className="flex justify-between gap-2">
              <span className="text-ink-muted">Horizon</span>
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
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const isHome = pathname === "/";

  return (
    <WalletProvider>
      <div className="relative flex min-h-screen flex-col bg-[#050509] text-ink">
        {/* Seamless transparent header overlaid on the home hero */}
        <header
          className={cn(
            "z-40 h-[76px] w-full",
            isHome
              ? "absolute inset-x-0 top-0 bg-transparent"
              : "sticky top-0 border-b border-white/[0.06] bg-[#050509]/85 backdrop-blur-md",
          )}
        >
          <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-4 px-6 sm:px-10 lg:px-14">
            {/* Left: 4-point star + ClaimLift + v2.0 */}
            <div className="flex min-w-0 items-center gap-3.5">
              <Link href="/" className="group flex items-center gap-2.5">
                <BrandMark className="h-[24px] w-[24px] transition-transform duration-500 group-hover:rotate-12" />
                <span className="font-editorial text-[27px] leading-none font-normal tracking-[-0.01em] text-[#f2f0f7]">
                  ClaimLift
                </span>
              </Link>
              <span className="hidden items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.03] px-2.5 py-[3px] font-mono text-[10px] text-ink-secondary sm:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-[#a878f8]" aria-hidden="true" />
                v2.0
              </span>
            </div>

            {/* Center: Horizontal Navigation matching reference spacing & short purple underline */}
            <nav aria-label="Primary navigation" className="hidden items-center gap-9 md:flex">
              {NAV_ITEMS.map((item) => {
                const isActive =
                  item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      "relative py-2.5 text-[13px] font-medium tracking-[-0.005em] transition-colors duration-200",
                      isActive ? "text-white" : "text-[#9c99ab] hover:text-white/90",
                    )}
                  >
                    <span>{item.label}</span>
                    {isActive ? (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 bottom-0 h-[1.5px] rounded-full bg-[#9b6df6]"
                      />
                    ) : null}
                  </Link>
                );
              })}
            </nav>

            {/* Right: Stellar Testnet pill + real WalletButton */}
            <div className="flex items-center gap-2.5">
              <NetworkStatusSelector />
              <div className="hidden sm:block">
                <WalletButton />
              </div>
              <button
                type="button"
                aria-label="Toggle navigation menu"
                aria-expanded={mobileMenuOpen}
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-white/12 bg-white/[0.03] text-ink-secondary hover:text-white md:hidden"
              >
                {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </header>

        {/* Mobile Dropdown Navigation */}
        {mobileMenuOpen ? (
          <div className="fixed inset-x-0 top-[76px] z-30 border-b border-white/10 bg-[#07070c]/98 p-5 backdrop-blur-xl md:hidden">
            <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
              {NAV_ITEMS.map((item) => {
                const isActive =
                  item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={cn(
                      "rounded-xl px-4 py-3 text-sm font-medium transition-colors",
                      isActive
                        ? "bg-white/[0.06] text-white"
                        : "text-ink-secondary hover:bg-white/[0.04] hover:text-white",
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
            <div className="mt-4 border-t border-white/8 pt-4">
              <WalletButton />
            </div>
          </div>
        ) : null}

        {/* Main Content */}
        <main className="relative z-10 flex-1">
          {isHome ? (
            children
          ) : (
            <div className="mx-auto max-w-[1280px] px-5 py-10 sm:px-8 lg:px-12 lg:py-14">
              {children}
            </div>
          )}
        </main>
      </div>
    </WalletProvider>
  );
}
