/**
 * Structured logs: one JSON object per line on stderr, so stdout stays free for data (castmod stdin)
 * and any collector (journald, Docker, Loki, Vector) can parse fields without regexes.
 *   {"ts":"2026-10-26T17:00:00.000Z","level":"info","event":"listening","port":8787,...}
 * Events are state changes (listening, reload, overload on/off, drain, shard exit), never one line
 * per message: at 1M msgs/s per-message logs would cost more than moderation itself.
 */
export type LogLevel = "debug" | "info" | "warn" | "error";
export type Logger = (level: LogLevel, event: string, fields?: Record<string, unknown>) => void;

export function jsonLogger(write: (line: string) => void = (l) => process.stderr.write(l), base: Record<string, unknown> = {}): Logger {
  return (level, event, fields) => {
    write(JSON.stringify({ ts: new Date().toISOString(), level, event, ...base, ...fields }) + "\n");
  };
}

export const silentLogger: Logger = () => {};
