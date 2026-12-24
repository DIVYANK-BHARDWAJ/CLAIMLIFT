"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { FileCheck2, Search } from "lucide-react";
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui";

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
        <div className="flex items-center gap-2">
          <FileCheck2 className="h-5 w-5 text-brand" aria-hidden="true" />
          <CardTitle>Verify a Stellar Testnet Transaction</CardTitle>
        </div>
        <CardDescription>
          Directly fetches and decodes transaction envelope XDR from Horizon Testnet. Never trusts
          cached database records alone.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-muted"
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
              className="h-11 w-full rounded-xl border border-border-strong bg-[#0b0717]/80 pr-3 pl-9 font-mono text-xs text-white placeholder:font-sans placeholder:text-ink-muted focus:border-purple-400/70 focus:ring-2 focus:ring-purple-500/25 focus:outline-none sm:text-sm"
            />
          </div>
          <Button type="submit" size="lg" className="h-11 shrink-0">
            Verify on Testnet
          </Button>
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
