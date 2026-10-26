/**
 * Data-only configuration presets. Spread one into a
 * config and add rules:  new Cast({ ...presets.tiny, rules })
 *
 * Every preset gives identical verdicts for the same rules except where a bound is reached
 * (input length, tracked users); they trade memory for headroom, not accuracy.
 */
import type { CastConfig } from "./types.js";

type Preset = Omit<CastConfig, "rules">;

export const presets: { tiny: Preset; standard: Preset; heavy: Preset } = {
  /** Weak hardware (Raspberry Pi, 128 MB containers): small cache and state, ~6 MB total. */
  tiny: { cacheSize: 1024, maxTrackedKeys: 10_000, maxInputLength: 1000, maxAutomatonBytes: 8 * 1048576 },
  /** The defaults: a laptop or a small VPS running many busy channels. */
  standard: {},
  /** Strong server, very large rule sets, many channels: bigger cache and state. */
  heavy: { cacheSize: 65_536, maxTrackedKeys: 1_000_000, maxAutomatonBytes: 256 * 1048576 },
};
