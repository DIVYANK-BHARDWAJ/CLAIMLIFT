import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant | undefined;
  size?: ButtonSize | undefined;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-[#f5f4f8] text-[#050509] border border-transparent hover:bg-white focus-visible:ring-white/40",
  secondary:
    "bg-white/[0.03] text-ink border border-white/14 hover:bg-white/[0.07] hover:border-white/28 focus-visible:ring-white/30",
  ghost:
    "bg-transparent text-ink-secondary border border-transparent hover:bg-white/[0.05] hover:text-ink focus-visible:ring-white/25",
  danger:
    "bg-status-blocked-bg text-status-blocked border border-status-blocked-border hover:bg-rose-500/18 focus-visible:ring-rose-400/40",
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: "h-8 px-3.5 text-xs gap-1.5 rounded-full",
  md: "h-9 px-4 text-sm gap-2 rounded-full",
  lg: "h-11 px-6 text-sm gap-2 rounded-full",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = "primary", size = "md", type = "button", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex cursor-pointer items-center justify-center font-medium transition-all duration-200",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-offset-canvas",
        "disabled:cursor-not-allowed disabled:opacity-50",
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...props}
    />
  );
});
