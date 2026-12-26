export interface NavItem {
  readonly label: string;
  readonly href: string;
  readonly description: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
  {
    label: "Overview",
    href: "/",
    description: "Infrastructure overview and live recovery metrics",
  },
  {
    label: "Inspect",
    href: "/inspect",
    description: "Read-only claimable-balance diagnosis",
  },
  {
    label: "Recover",
    href: "/recover",
    description: "Quotes, dual-signature approval and settlement",
  },
  {
    label: "History",
    href: "/history",
    description: "Attempt lifecycle and reconciliation status",
  },
  {
    label: "Receipts",
    href: "/receipts",
    description: "Independent ledger-level verification",
  },
] as const;
