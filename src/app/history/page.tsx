import { HistoryView } from "@/components/features/history/history-view";
import { Badge } from "@/components/ui";

export default function HistoryPage() {
  return (
    <div className="animate-fade-up space-y-6">
      <div>
        <div className="mb-2 flex items-center gap-2">
          <Badge variant="brand">Live Attempts</Badge>
          <Badge variant="testnet">Testnet Only</Badge>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
          Transaction & Attempt History
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm text-ink-secondary">
          Track real recovery attempts across the deterministic state machine and jump directly to
          independent receipt verification.
        </p>
      </div>

      <HistoryView />
    </div>
  );
}
