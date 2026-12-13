/**
 * Browser entry: the engine with no Node-only modules (no node:buffer / http / net / child_process).
 * Built by `npm run build:playground` into one file for the playground page; not part of the package.
 */
export { Cast } from "./engine.js";
export { defaultRules } from "./defaults.js";
export { describeFeatures, FEATURE_NAMES } from "./features.js";
export { presets } from "./presets.js";
export { simulateStream } from "../tools/simulate.js";
