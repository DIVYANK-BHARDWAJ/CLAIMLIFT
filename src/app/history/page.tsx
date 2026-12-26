import { HistoryView } from "@/components/features/history/history-view";
import { PageHeader } from "@/components/layout/page-header";

export default function HistoryPage() {
  return (
    <div className="animate-fade-up space-y-10">
      <PageHeader
        eyebrow="Live Attempts"
        title={
          <>
            Transaction &amp; Attempt <span className="text-[#9b6df6] italic">History</span>
          </>
        }
        description="Track real recovery attempts across the deterministic state machine and jump directly to independent receipt verification."
      />

      <HistoryView />
    </div>
  );
}
