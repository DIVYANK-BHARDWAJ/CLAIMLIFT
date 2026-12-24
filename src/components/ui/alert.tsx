import type { HTMLAttributes, ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";

export type AlertVariant = "info" | "warning" | "success" | "danger";

export interface AlertProps extends HTMLAttributes<HTMLDivElement> {
  variant?: AlertVariant | undefined;
  title?: string | undefined;
  children: ReactNode;
}

const variantClasses: Record<AlertVariant, string> = {
  info: "bg-status-ordinary-bg border-status-ordinary-border text-status-ordinary",
  warning: "bg-status-testnet-bg border-status-testnet-border text-status-testnet",
  success: "bg-status-eligible-bg border-status-eligible-border text-status-eligible",
  danger: "bg-status-blocked-bg border-status-blocked-border text-status-blocked",
};

const icons: Record<AlertVariant, typeof Info> = {
  info: Info,
  warning: AlertTriangle,
  success: CheckCircle2,
  danger: ShieldAlert,
};

export function Alert({ className, variant = "info", title, children, ...props }: AlertProps) {
  const Icon = icons[variant];
  return (
    <div
      role="status"
      className={cn(
        "flex gap-3 rounded-xl border p-4 text-sm backdrop-blur-sm",
        variantClasses[variant],
        className,
      )}
      {...props}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 space-y-1">
        {title ? <p className="leading-5 font-semibold">{title}</p> : null}
        <div className="text-xs leading-5 opacity-95">{children}</div>
      </div>
    </div>
  );
}
