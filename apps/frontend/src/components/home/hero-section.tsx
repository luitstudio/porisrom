"use client";

import Image from "next/image";
import Link from "next/link";
import { motion, type Variants, useReducedMotion } from "framer-motion";
import { ChevronRight, Play } from "lucide-react";

import { Navbar } from "@/components/layout/navbar";

type HeroSectionProps = {
  isAuthenticated?: boolean;
};

const contentVariants: Variants = {
  hidden: { opacity: 0, y: 20 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.6, ease: "easeOut", staggerChildren: 0.1 },
  },
};

const itemVariants: Variants = {
  hidden: { opacity: 0, y: 14 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.5, ease: "easeOut" } },
};

export function HeroSection({ isAuthenticated = false }: HeroSectionProps) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <section
      className="relative isolate flex min-h-[780px] overflow-hidden bg-[#427edb] sm:min-h-[840px] lg:min-h-[max(100svh,1000px)] xl:min-h-[1050px]"
      aria-labelledby="landing-hero-title"
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(ellipse_at_3%_48%,rgba(148,101,237,0.98),transparent_39%),radial-gradient(ellipse_at_22%_94%,rgba(181,155,239,0.66),transparent_31%),radial-gradient(ellipse_at_91%_8%,rgba(248,223,218,0.94),transparent_31%),radial-gradient(ellipse_at_91%_90%,rgba(101,156,235,0.9),transparent_38%),linear-gradient(116deg,#9465ed_0%,#416bcf_37%,#427edb_67%,#659ceb_100%)]"
      />
      <div aria-hidden="true" className="absolute inset-x-0 bottom-0 z-0 h-[54%] bg-gradient-to-t from-[#416bcf]/28 to-transparent" />

      <Navbar isAuthenticated={isAuthenticated} variant="landing" />

      <motion.div
        variants={contentVariants}
        initial={prefersReducedMotion ? false : "hidden"}
        animate="visible"
        className="relative z-20 mx-auto flex w-full max-w-6xl flex-col items-center px-5 pt-35 text-center sm:px-8 sm:pt-39 lg:pt-37"
      >
        <motion.p
          variants={itemVariants}
          className="rounded-full bg-[#f5b3d9] px-6 py-2.5 text-sm font-medium tracking-[-0.015em] text-[#16121e] shadow-[0_8px_24px_rgba(44,41,105,0.12)] sm:px-7 sm:text-[1.0625rem]"
        >
          India&apos;s Freelance Marketplace
        </motion.p>

        <motion.h1
          id="landing-hero-title"
          variants={itemVariants}
          className="mt-6 max-w-5xl text-balance font-display text-[clamp(2.65rem,6vw,5.125rem)] font-bold leading-[1.05] tracking-[-0.035em] text-white sm:mt-8"
        >
          <span className="block">Find Talent That Fits</span>
          <span className="block bg-gradient-to-r from-[#f6c5e1] via-[#e8c6fa] to-[#f5b1d8] bg-clip-text text-transparent">Your Project.</span>
        </motion.h1>

        <motion.p
          variants={itemVariants}
          className="mt-6 max-w-[44rem] text-pretty text-lg leading-[1.42] tracking-normal text-white sm:text-xl lg:mt-7 lg:text-2xl"
        >
          Save time searching. Discover skilled freelancers who match what your project needs.
        </motion.p>

        <motion.div variants={itemVariants} className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row sm:gap-6 lg:mt-9">
          <Link
            href="/freelancers"
            className="group inline-flex h-15 items-center gap-5 rounded-full bg-white py-1.5 pl-7 pr-1.5 text-base font-bold tracking-[-0.03em] text-[#15151b] shadow-[0_12px_30px_rgba(22,32,104,0.18)] transition-transform duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-white/70 motion-reduce:transform-none sm:text-lg"
          >
            Find Professionals
            <span className="flex size-12 items-center justify-center rounded-full bg-[#f6b0da] transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transform-none">
              <ChevronRight className="size-6" strokeWidth={2.5} aria-hidden="true" />
            </span>
          </Link>
          <Link
            href="#how-it-works"
            className="inline-flex h-15 items-center gap-3 rounded-full border-2 border-white px-6 text-base font-medium text-white transition-colors duration-200 hover:bg-white/12 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-white/70 sm:px-7 sm:text-lg"
          >
            <span className="flex size-6 items-center justify-center rounded-full border-2 border-white">
              <Play className="ml-0.5 size-3 fill-current" aria-hidden="true" />
            </span>
            How It Works
          </Link>
        </motion.div>
      </motion.div>

      <Image
        src="/images/landing/hero-people-cutout.webp"
        alt="Four creative professionals smiling toward the camera"
        width={1672}
        height={941}
        priority
        sizes="(min-width: 1280px) min(100vw, 1680px), 100vw"
        className="pointer-events-none absolute bottom-[-0.75rem] left-1/2 z-10 w-[135%] max-w-none -translate-x-1/2 sm:bottom-[-1.5rem] sm:w-full lg:bottom-[-3rem] lg:max-w-[1680px]"
      />
    </section>
  );
}
