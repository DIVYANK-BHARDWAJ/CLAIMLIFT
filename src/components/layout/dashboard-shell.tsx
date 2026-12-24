"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, ShieldCheck, Wallet, X } from "lucide-react";
import { Badge } from "@/components/ui";
import { cn } from "@/lib/utils";
import { NAV_ITEMS } from "./nav-items";
import { TestnetBanner } from "./testnet-banner";

export interface DashboardShellProps {
  children: ReactNode;
}

function SidebarContent({ onNavigate }: { onNavigate?: (() => void) | undefined }) {
  const pathname = usePathname();

  return (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex h-16 items-center gap-2.5 border-b border-border px-5">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-white shadow-xs">
          <ShieldCheck className="h-4.5 w-4.5" aria-hidden="true" />
        </div>
        <div className="leading-tight">
          <span className="block text-sm font-bold tracking-tight text-ink">CLAIMLIFT</span>
          <span className="block text-[10px] font-medium tracking-wider text-ink-muted uppercase">
            Recovery Core 2.0
          </span>
        </div>
      </div>

      <nav className="flex-1 space-y-1 p-3" aria-label="Primary navigation">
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
                "group flex items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                isActive
                  ? "bg-brand-subtle text-brand"
                  : "text-ink-secondary hover:bg-surface-muted hover:text-ink",
              )}
            >
              <span className="flex items-center gap-2.5">
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0",
                    isActive ? "text-brand" : "text-ink-muted group-hover:text-ink-secondary",
                  )}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
              </span>
              {item.milestone ? (
                <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-muted">
                  {item.milestone}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-border p-4">
        <div className="rounded-lg border border-border bg-canvas p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
              Network
            </span>
            <Badge variant="testnet">Testnet</Badge>
          </div>
          <p className="mt-1.5 font-mono text-[11px] leading-4 text-ink-secondary">
            Test SDF Network ; Sep 2015
          </p>
          <p className="mt-1 text-[11px] leading-4 text-ink-muted">
            Deterministic engine — no AI in eligibility, pricing, or signing.
          </p>
        </div>
      </div>
    </div>
  );
}

export function DashboardShell({ children }: DashboardShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="flex min-h-screen flex-col bg-canvas">
      <TestnetBanner />

      <div className="flex flex-1">
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 border-r border-border lg:block">
          <div className="sticky top-0 h-[calc(100vh-2rem)]">
            <SidebarContent />
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen ? (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="fixed inset-0 bg-ink/30 backdrop-blur-[1px]"
              aria-hidden="true"
              onClick={() => setMobileMenuOpen(false)}
            />
            <div className="relative flex w-64 max-w-[80vw] flex-col border-r border-border bg-surface shadow-xl">
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="absolute top-4 right-3 rounded-md p-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
              <SidebarContent onNavigate={() => setMobileMenuOpen(false)} />
            </div>
          </div>
        ) : null}

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-border bg-surface/95 px-4 backdrop-blur sm:px-6">
            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-label="Open navigation menu"
                onClick={() => setMobileMenuOpen(true)}
                className="rounded-lg border border-border p-2 text-ink-secondary hover:bg-surface-muted lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-ink lg:hidden">CLAIMLIFT</span>
                <Badge variant="testnet" className="font-mono uppercase">
                  Stellar Testnet
                </Badge>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span
                className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-border-strong bg-canvas px-3 py-1.5 text-xs font-medium text-ink-muted"
                title="Wallet connection via @creit.tech/stellar-wallets-kit will be implemented in Milestone 4"
              >
                <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Wallet adapter pending (M4)</span>
                <span className="sm:hidden">Wallet (M4)</span>
              </span>
            </div>
          </header>

          <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-6xl">{children}</div>
          </main>
        </div>
      </div>
    </div>
  );
}
