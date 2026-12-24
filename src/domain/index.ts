/**
 * Domain layer entry point.
 *
 * Strictly pure TypeScript: no React, Next.js, Stellar SDK, database, or network imports.
 * Provides typed domain models, deterministic recovery decision engine,
 * attempt state machine, exact stroops pricing math, and input validation.
 */
export const DOMAIN_LAYER_VERSION = "0.2.0";

export * from "./engine";
export * from "./errors";
export * from "./pricing";
export * from "./state-machine";
export * from "./types";
export * from "./validation";
