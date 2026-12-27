import Link from "next/link";
import Image from "next/image";
import { ArrowDown, ArrowUpRight } from "lucide-react";
import { FourPointStar, StellarMark } from "@/components/layout/brand-mark";

export interface HeroMetrics {
  readonly recovered: number;
  readonly pending: number;
  readonly verified: number;
}

export function EditorialHero({ metrics }: { metrics: HeroMetrics }) {
  return (
    <section className="relative flex min-h-svh flex-col justify-between overflow-hidden bg-[#050509] pt-[76px]">
      {/* Main Split Hero Content */}
      <div className="z-10 mx-auto flex w-full max-w-[1440px] flex-1 flex-col justify-center px-5 pt-4 pb-2 sm:px-10 lg:flex-row lg:items-center lg:justify-start lg:px-14 lg:py-10">
        <div className="relative z-10 max-w-[540px] lg:pl-10">
          {/* Reference left-margin four-point star */}
          <FourPointStar className="pointer-events-none absolute top-[62px] -left-6 hidden h-6 w-6 text-[#b39be8]/80 lg:block" />

          {/* Eyebrow + horizontal hairline extending right */}
          <div className="flex items-center gap-3.5">
            <span className="text-[10px] font-medium tracking-[0.24em] text-[#a5a0b5] uppercase sm:text-[10.5px] sm:tracking-[0.26em]">
              Stellar Recovery Infrastructure
            </span>
            <span className="hidden h-px w-36 bg-white/[0.12] sm:block" aria-hidden="true" />
          </div>

          {/* Crisp 3-line sculptural serif lockup (paints immediately for optimal LCP) */}
          <h1 className="font-editorial mt-4 text-[clamp(3.35rem,13.5vw,4.7rem)] leading-[0.89] font-normal tracking-[-0.025em] text-[#eeecf3] lg:mt-5 lg:text-[clamp(4.2rem,8.4vw,7.4rem)] lg:leading-[0.87]">
            <span className="block">Recover</span>
            <span className="block">What&apos;s</span>
            <span className="block text-[#9b6df6] italic">Yours</span>
          </h1>

          {/* Supporting description */}
          <p className="mt-5 max-w-[360px] text-[15px] leading-[1.58] font-light text-[#9c99ab] sm:max-w-[410px] sm:text-[16px] lg:mt-7">
            A secure, deterministic way to diagnose,
            <span className="hidden sm:inline">
              <br />
            </span>{" "}
            recover and verify blocked Stellar payments.
          </p>

          {/* CTAs: dark pill with warm cream arrow circle + Learn More ↓ */}
          <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3 sm:gap-6 lg:mt-9">
            <Link
              href="/inspect"
              className="group inline-flex h-[50px] items-center gap-3.5 rounded-full border border-white/18 bg-[#08080c]/95 pr-6 pl-2 text-[13.5px] font-medium text-white transition-colors duration-200 hover:border-white/35 hover:bg-[#101018] sm:h-[54px] sm:gap-4 sm:pr-7 sm:text-[14px]"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f3ece0] text-[#0b0a0e] transition-transform duration-200 group-hover:translate-x-[1.5px] group-hover:-translate-y-[1.5px] sm:h-9 sm:w-9">
                <ArrowUpRight className="h-4 w-4 stroke-[2]" aria-hidden="true" />
              </span>
              <span>Inspect an Account</span>
            </Link>

            <span className="hidden h-5 w-px bg-white/18 sm:block" aria-hidden="true" />

            <a
              href="#runtime-overview"
              className="group inline-flex h-[44px] items-center gap-1.5 text-[13.5px] font-medium text-[#d4d1de] transition-colors duration-200 hover:text-white"
            >
              <span>Learn More</span>
              <ArrowDown
                className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-y-0.5"
                aria-hidden="true"
              />
            </a>
          </div>
        </div>

        {/* Single responsive crystal prism <Image>: framed on mobile, full-bleed background on lg+ */}
        <div
          aria-hidden="true"
          className="pointer-events-none relative mx-auto mt-6 aspect-[16/10] w-full max-w-[520px] overflow-hidden lg:absolute lg:inset-0 lg:mx-0 lg:mt-0 lg:aspect-auto lg:max-w-none"
        >
          <Image
            src="/images/hero-prism-4k.jpg"
            alt=""
            fill
            loading="eager"
            fetchPriority="high"
            quality={82}
            sizes="100vw"
            className="scale-[1.2] object-cover object-[86%_46%] lg:scale-100 lg:object-center"
          />
          {/* Mobile seamless vignette blending all 4 edges into #050509 */}
          <div
            className="absolute inset-0 lg:hidden"
            style={{
              background:
                "linear-gradient(to bottom, #050509 0%, transparent 18%, transparent 78%, #050509 100%), linear-gradient(to right, #050509 0%, transparent 16%, transparent 90%, #050509 100%)",
            }}
          />
          {/* Desktop subtle left scrim keeping typography razor-sharp */}
          <div
            className="absolute inset-0 hidden lg:block"
            style={{
              background:
                "radial-gradient(ellipse 46% 62% at 22% 45%, rgba(5,5,9,0.72) 0%, rgba(5,5,9,0.28) 58%, rgba(5,5,9,0) 100%)",
            }}
          />
          {/* Desktop soft top-right feather */}
          <div
            className="absolute top-0 right-0 hidden h-[38%] w-[34%] lg:block"
            style={{
              background:
                "radial-gradient(ellipse 80% 80% at 88% 0%, #050509 0%, rgba(5,5,9,0) 100%)",
            }}
          />
        </div>
      </div>

      {/* Transparent Bottom Status Strip */}
      <div className="relative z-20 w-full border-t border-white/[0.06] lg:border-t-0">
        <div className="mx-auto flex max-w-[1440px] flex-col gap-4 px-5 pt-4 pb-6 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-10 sm:pb-8 lg:px-14 lg:pb-10">
          {/* Powered by Stellar + Live Metrics */}
          <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:gap-8 lg:gap-9">
            <div className="flex items-center justify-between gap-4 sm:justify-start">
              <div className="leading-none">
                <span className="block text-[9px] font-medium tracking-[0.22em] text-[#7f7a8f] uppercase">
                  Powered by
                </span>
                <div className="mt-1.5 flex items-center gap-2">
                  <StellarMark className="h-4 w-4 text-white/90 sm:h-5 sm:w-5" />
                  <span className="text-[15px] font-normal tracking-[-0.01em] text-[#e9e7f0] sm:text-[16px]">
                    Stellar
                  </span>
                </div>
              </div>
              <span className="font-mono text-[10px] tracking-[0.2em] text-[#8d899d] uppercase sm:hidden">
                ClaimLift 2.0
              </span>
            </div>

            <span className="hidden h-8 w-px bg-white/18 sm:block" aria-hidden="true" />

            <div className="grid grid-cols-3 divide-x divide-white/[0.1] sm:flex sm:items-center sm:gap-8 sm:divide-x-0 lg:gap-9">
              <div className="flex items-start gap-2 pr-3 sm:pr-0">
                <span
                  className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#a878f8] shadow-[0_0_8px_rgba(168,120,248,0.8)] sm:h-2 sm:w-2"
                  aria-hidden="true"
                />
                <div className="leading-tight">
                  <span className="block text-[13px] font-semibold text-white tabular-nums">
                    {metrics.recovered}
                  </span>
                  <span className="block text-[11.5px] text-[#8d899d] sm:text-[12px]">
                    Recovered
                  </span>
                </div>
              </div>

              <div className="px-3 leading-tight sm:border-l sm:border-white/14 sm:px-0 sm:pl-8 lg:pl-9">
                <span className="block text-[13px] font-semibold text-white tabular-nums">
                  {metrics.pending}
                </span>
                <span className="block text-[11.5px] text-[#8d899d] sm:text-[12px]">Pending</span>
              </div>

              <div className="pl-3 leading-tight sm:border-l sm:border-white/14 sm:pl-8 lg:pl-9">
                <span className="block text-[13px] font-semibold text-white tabular-nums">
                  {metrics.verified}
                </span>
                <span className="block text-[11.5px] text-[#8d899d] sm:text-[12px]">Verified</span>
              </div>
            </div>
          </div>

          {/* Desktop Right: Hairline + 4-point star + CLAIMLIFT 2.0 */}
          <div className="hidden items-center gap-4 lg:flex">
            <span className="h-px w-24 bg-white/[0.14]" aria-hidden="true" />
            <FourPointStar className="h-6 w-6 text-[#d9d6e3]" />
            <span className="font-mono text-[10.5px] tracking-[0.22em] text-[#a7a3b7] uppercase">
              ClaimLift 2.0
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
