import type { ReactNode } from "react";
import { FourPointStar } from "./brand-mark";

export interface PageHeaderProps {
  readonly eyebrow: string;
  readonly title: ReactNode;
  readonly description: string;
  readonly right?: ReactNode | undefined;
}

export function PageHeader({ eyebrow, title, description, right }: PageHeaderProps) {
  return (
    <div className="border-b border-white/[0.07] pb-9">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <div className="flex flex-wrap items-center gap-3.5">
            <FourPointStar className="h-3 w-3 text-[#9b6df6]" />
            <span className="text-[10.5px] font-medium tracking-[0.26em] text-[#a5a0b5] uppercase">
              {eyebrow}
            </span>
            <span className="hidden h-px w-20 bg-white/[0.12] sm:block" aria-hidden="true" />
            <span className="font-mono text-[10px] tracking-[0.16em] text-[#8d899d] uppercase">
              Testnet Only
            </span>
          </div>

          <h1 className="font-editorial mt-4 text-[clamp(2.6rem,5vw,4.1rem)] leading-[0.96] font-normal tracking-[-0.02em] text-[#f0eef5]">
            {title}
          </h1>

          <p className="mt-4 max-w-[540px] text-[15px] leading-[1.62] font-light text-[#9c99ab]">
            {description}
          </p>
        </div>

        {right ? <div className="shrink-0">{right}</div> : null}
      </div>
    </div>
  );
}
