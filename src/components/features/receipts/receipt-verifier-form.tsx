"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Search } from "lucide-react";
import { Alert, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui";

const HASH_PATTERN = /^[0-9a-fA-F]{64}$/;

export function ReceiptVerifierForm() {
  const router = useRouter();
  const [txHash, setTxHash] = useState("");
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleaned = txHash.trim().toLowerCase();
    if (!HASH_PATTERN.test(cleaned)) {
      setError("Enter a valid 64-character hexadecimal Stellar Testnet transaction hash.");
      return;
    }
    setError(null);
    router.push(`/receipts/${cleaned}`);
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Verify a Stellar Testnet Transaction</CardTitle>
          <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] tracking-[0.14em] text-ink-muted uppercase">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
            Horizon Testnet
          </span>
        </div>
        <CardDescription>
          Directly fetches and decodes transaction envelope XDR from Horizon Testnet. Never trusts
          cached database records alone.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <input
              type="text"
              value={txHash}
              onChange={(e) => setTxHash(e.target.value)}
              placeholder="64-character Stellar Testnet transaction hash"
              aria-label="Stellar Testnet transaction hash"
              spellCheck={false}
              autoComplete="off"
              className="h-12 w-full rounded-full border border-white/[0.12] bg-[#050509] pr-4 pl-11 font-mono text-xs text-white placeholder:font-sans placeholder:text-ink-muted focus:border-[#9b6df6]/70 focus:ring-2 focus:ring-[#9b6df6]/20 focus:outline-none sm:text-[13px]"
            />
          </div>
          <button
            type="submit"
            className="group inline-flex h-12 shrink-0 cursor-pointer items-center justify-center gap-3 rounded-full border border-white/18 bg-[#08080c] pr-6 pl-2 text-[13.5px] font-medium text-white transition-all duration-200 hover:border-white/35 hover:bg-[#11111a]"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f3ece0] text-[#0b0a0e]">
              <ArrowUpRight
                className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-[1px] group-hover:-translate-y-[1px]"
                aria-hidden="true"
              />
            </span>
            <span>Verify on Testnet</span>
          </button>
        </form>
        {error ? (
          <Alert variant="danger" title="Invalid transaction hash">
            {error}
          </Alert>
        ) : null}
      </CardContent>
    </Card>
  );
}
