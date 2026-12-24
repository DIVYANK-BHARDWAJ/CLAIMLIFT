import { RecoveryWorkspace } from "@/components/features/recover/recovery-workspace";
import { Badge } from "@/components/ui";

export default function RecoverPage() {
  return (
    <div className="space-y-6">
      <div>
        <div className="mb-2 flex items-center gap-2">
          <Badge variant="brand">Milestone 5 Orchestration</Badge>
          <Badge variant="testnet">Testnet Only</Badge>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Recovery Options & Signing</h1>
        <p className="mt-1 max-w-2xl text-sm text-ink-secondary">
          Review time-bounded recovery quotes, coordinate dual-signature approval, submit once with
          a persisted transaction hash, and verify settlement independently on Stellar Testnet.
        </p>
      </div>

      <RecoveryWorkspace />
    </div>
  );
}
