/**
 * `castmod/web`: the engine and the AI cascade with no Node-only modules (no node:http, net,
 * buffer or child_process), for browsers, bundlers, Deno, Bun, Cloudflare Workers and the like.
 * Same verdicts as the Node entry: test/web.test.ts checks the import graph and the results.
 */
export { Cast, createCast } from "./engine.js";
export { defaultRules } from "./defaults.js";
export { presets } from "./presets.js";
export * from "./features.js";
export { Tier0, openAiModerator, perspectiveModerator } from "./tier0.js";
export type { AiDecision, AiModerator, AiRequest, Tier0Options, Tier0Result } from "./tier0.js";
export { ConfigError } from "./validate.js";
export type * from "./types.js";
export type { MaskKeep, MaskOptions } from "./mask.js";
