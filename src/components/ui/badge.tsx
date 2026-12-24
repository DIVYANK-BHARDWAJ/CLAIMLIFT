import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type BadgeVariant = "neutral" | "brand" | "eligible" | "ordinary" | "testnet" | "blocked";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant | undefined;
}

const variantClasses: Record<BadgeVariant, string> = {
  neutral: "bg-surface-muted/90 text-ink-secondary border-border-strong",
  brand: "bg-brand-subtle text-purple-200 border-brand-border",
  eligible: "bg-status-eligible-bg text-status-eligible border-status-eligible-border",
  ordinary: "bg-status-ordinary-bg text-status-ordinary border-status-ordinary-border",
  testnet: "bg-status-testnet-bg text-status-testnet border-status-testnet-border",
  blocked: "bg-status-blocked-bg text-status-blocked border-status-blocked-border",
};

export function Badge({ className, variant = "neutral", ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap",
        variantClasses[variant],
        className,
      )}
      {...props}
    />
  );
}
