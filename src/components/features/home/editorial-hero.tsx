"use client";

import Link from "next/link";
import Image from "next/image";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowDown, ArrowUpRight } from "lucide-react";
import { FourPointStar, StellarMark } from "@/components/layout/brand-mark";

export interface HeroMetrics {
  readonly recovered: number;
  readonly pending: number;
  readonly verified: number;
}

export function EditorialHero({ metrics }: { metrics: HeroMetrics }) {
  const prefersReduced = useReducedMotion();

  const reveal = (delay: number) =>
    prefersReduced
      ? {}
      : {
          initial: { opacity: 0, y: 12 },
          animate: { opacity: 1, y: 0 },
          transition: { duration: 0.72, delay, ease: [0.22, 1, 0.36, 1] as const },
        };

  return (
    <section className="relative flex min-h-svh flex-col justify-between overflow-hidden bg-[#050509] pt-[76px]">
      {/* Exact 1:1 crystal prism sculpture, orbital paths, planet horizon & obsidian ridge */}
      <motion.div
        aria-hidden="true"
        {...(prefersReduced
          ? {}
          : {
              initial: { opacity: 0, scale: 1.02 },
              animate: { opacity: 1, scale: 1 },
              transition: { duration: 1.05, ease: [0.22, 1, 0.36, 1] as const },
            })}
        className="pointer-events-none absolute inset-0"
      >
        <Image
          src="/images/hero-prism-4k.jpg"
          alt=""
          fill
          priority
          unoptimized
          sizes="100vw"
          className="object-cover object-center"
        />
        {/* Subtle left scrim keeping typography razor-sharp */}
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse 46% 62% at 22% 45%, rgba(5,5,9,0.72) 0%, rgba(5,5,9,0.28) 58%, rgba(5,5,9,0) 100%)",
          }}
        />
        {/* Soft top-right feather to blend any edge seam invisibly into #050509 */}
        <div
          className="absolute top-0 right-0 h-[38%] w-[34%]"
          style={{
            background:
              "radial-gradient(ellipse 80% 80% at 88% 0%, #050509 0%, rgba(5,5,9,0) 100%)",
          }}
        />
      </motion.div>

      {/* Main Split Hero Content */}
      <div className="relative z-10 mx-auto flex w-full max-w-[1440px] flex-1 items-center px-6 py-10 sm:px-10 lg:px-14">
        <div className="relative max-w-[540px] lg:pl-10">
          {/* Reference left-margin four-point star */}
          <FourPointStar className="pointer-events-none absolute top-[62px] -left-6 hidden h-6 w-6 text-[#b39be8]/80 lg:block" />

          {/* Eyebrow + horizontal hairline extending right */}
          <motion.div {...reveal(0.05)} className="flex items-center gap-4">
            <span className="text-[10.5px] font-medium tracking-[0.26em] text-[#a5a0b5] uppercase">
              Stellar Recovery Infrastructure
            </span>
            <span className="hidden h-px w-36 bg-white/[0.12] sm:block" aria-hidden="true" />
          </motion.div>

          {/* Exact 3-line sculptural serif lockup */}
          <motion.h1
            {...reveal(0.14)}
            className="font-editorial mt-5 text-[clamp(4.2rem,8.4vw,7.4rem)] leading-[0.87] font-normal tracking-[-0.025em] text-[#eeecf3]"
          >
            <span className="block">Recover</span>
            <span className="block">What&apos;s</span>
            <span className="block text-[#9b6df6] italic">Yours</span>
          </motion.h1>

          {/* Exact 2-line supporting description */}
          <motion.p
            {...reveal(0.24)}
            className="mt-7 max-w-[410px] text-[16px] leading-[1.58] font-light text-[#9c99ab]"
          >
            A secure, deterministic way to diagnose,
            <br />
            recover and verify blocked Stellar payments.
          </motion.p>

          {/* Exact reference CTAs: dark pill with warm cream arrow circle + divider + Learn More ↓ */}
          <motion.div {...reveal(0.32)} className="mt-9 flex flex-wrap items-center gap-6">
            <Link
              href="/inspect"
              className="group inline-flex h-[54px] items-center gap-4 rounded-full border border-white/18 bg-[#08080c]/90 pr-7 pl-2 text-[14px] font-medium text-white transition-all duration-300 hover:border-white/35 hover:bg-[#101018]"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#f3ece0] text-[#0b0a0e] transition-transform duration-300 group-hover:translate-x-[1.5px] group-hover:-translate-y-[1.5px]">
                <ArrowUpRight className="h-4 w-4 stroke-[2]" aria-hidden="true" />
              </span>
              <span>Inspect an Account</span>
            </Link>

            <span className="hidden h-5 w-px bg-white/18 sm:block" aria-hidden="true" />

            <a
              href="#runtime-overview"
              className="group inline-flex items-center gap-2 text-[13.5px] font-medium text-[#d4d1de] transition-colors duration-200 hover:text-white"
            >
              <span>Learn More</span>
              <ArrowDown
                className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-y-0.5"
                aria-hidden="true"
              />
            </a>
          </motion.div>
        </div>
      </div>

      {/* Transparent Bottom Status Strip Floating Directly Over Obsidian Ridge & Planet Horizon */}
      <motion.div {...reveal(0.42)} className="relative z-20 w-full">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-6 px-6 pt-4 pb-8 sm:px-10 lg:px-14 lg:pb-10">
          {/* Left: Powered by Stellar + Live Metrics */}
          <div className="flex flex-wrap items-center gap-7 sm:gap-9">
            <div className="flex items-center gap-2.5">
              <div className="leading-none">
                <span className="block text-[9px] font-medium tracking-[0.22em] text-[#7f7a8f] uppercase">
                  Powered by
                </span>
                <div className="mt-1.5 flex items-center gap-2">
                  <StellarMark className="h-5 w-5 text-white/90" />
                  <span className="text-[16px] font-normal tracking-[-0.01em] text-[#e9e7f0]">
                    Stellar
                  </span>
                </div>
              </div>
            </div>

            <span className="hidden h-8 w-px bg-white/18 sm:block" aria-hidden="true" />

            <div className="flex items-start gap-2.5">
              <span
                className="mt-1.5 h-2 w-2 rounded-full bg-[#a878f8] shadow-[0_0_8px_rgba(168,120,248,0.8)]"
                aria-hidden="true"
              />
              <div className="leading-tight">
                <span className="block text-[13px] font-semibold text-white tabular-nums">
                  {metrics.recovered}
                </span>
                <span className="block text-[12px] text-[#8d899d]">Recovered</span>
              </div>
            </div>

            <span className="hidden h-8 w-px bg-white/14 sm:block" aria-hidden="true" />

            <div className="leading-tight">
              <span className="block text-[13px] font-semibold text-white tabular-nums">
                {metrics.pending}
              </span>
              <span className="block text-[12px] text-[#8d899d]">Pending</span>
            </div>

            <span className="hidden h-8 w-px bg-white/14 sm:block" aria-hidden="true" />

            <div className="leading-tight">
              <span className="block text-[13px] font-semibold text-white tabular-nums">
                {metrics.verified}
              </span>
              <span className="block text-[12px] text-[#8d899d]">Verified</span>
            </div>
          </div>

          {/* Right: Hairline + 4-point star + CLAIMLIFT 2.0 */}
          <div className="hidden items-center gap-4 lg:flex">
            <span className="h-px w-24 bg-white/[0.14]" aria-hidden="true" />
            <FourPointStar className="h-6 w-6 text-[#d9d6e3]" />
            <span className="font-mono text-[10.5px] tracking-[0.22em] text-[#a7a3b7] uppercase">
              ClaimLift 2.0
            </span>
          </div>
        </div>
      </motion.div>
    </section>
  );
}
