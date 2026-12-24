import type { LucideIcon } from "lucide-react";
import { ArrowLeftRight, FileCheck2, History, LayoutDashboard, SearchCode } from "lucide-react";

export interface NavItem {
  readonly label: string;
  readonly href: string;
  readonly icon: LucideIcon;
  readonly description: string;
  readonly milestone?: string | undefined;
}

export const NAV_ITEMS: readonly NavItem[] = [
  {
    label: "Overview",
    href: "/",
    icon: LayoutDashboard,
    description: "Infrastructure status and recovery pipeline",
  },
  {
    label: "Inspect Claims",
    href: "/inspect",
    icon: SearchCode,
    description: "Read-only claimable-balance diagnosis",
    milestone: "M3",
  },
  {
    label: "Recovery",
    href: "/recover",
    icon: ArrowLeftRight,
    description: "Quotes, cost breakdown and signing",
    milestone: "M4–M6",
  },
  {
    label: "History",
    href: "/history",
    icon: History,
    description: "Attempt lifecycle and reconciliation status",
    milestone: "M5–M6",
  },
  {
    label: "Receipts",
    href: "/receipts",
    icon: FileCheck2,
    description: "Independent ledger-level verification",
    milestone: "M6",
  },
] as const;
