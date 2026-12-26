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
  info: "border-white/[0.1] bg-white/[0.025] text-[#d4d1de]",
  warning: "border-amber-400/20 bg-amber-500/[0.05] text-amber-200",
  success: "border-emerald-400/22 bg-emerald-500/[0.05] text-emerald-200",
  danger: "border-rose-400/22 bg-rose-500/[0.05] text-rose-200",
};

const iconClasses: Record<AlertVariant, string> = {
  info: "text-[#9b6df6]",
  warning: "text-amber-300",
  success: "text-emerald-300",
  danger: "text-rose-300",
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
        "flex gap-3.5 rounded-2xl border px-5 py-4 text-sm",
        variantClasses[variant],
        className,
      )}
      {...props}
    >
      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", iconClasses[variant])} aria-hidden="true" />
      <div className="min-w-0 space-y-1">
        {title ? (
          <p className="text-[13px] leading-5 font-medium tracking-[-0.005em]">{title}</p>
        ) : null}
        <div className="text-[12.5px] leading-5 font-light opacity-90">{children}</div>
      </div>
    </div>
  );
}
