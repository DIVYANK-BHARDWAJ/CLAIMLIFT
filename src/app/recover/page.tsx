import { RecoveryWorkspace } from "@/components/features/recover/recovery-workspace";
import { PageHeader } from "@/components/layout/page-header";

export default function RecoverPage() {
  return (
    <div className="animate-fade-up space-y-10">
      <PageHeader
        eyebrow="Orchestration & Signing"
        title={
          <>
            Recovery Options &amp; <span className="text-[#9b6df6] italic">Signing</span>
          </>
        }
        description="Review time-bounded recovery quotes, coordinate dual-signature approval, submit once with a persisted transaction hash, and verify settlement independently on Stellar Testnet."
      />

      <RecoveryWorkspace />
    </div>
  );
}
