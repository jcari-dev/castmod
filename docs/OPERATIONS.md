# Running castmod in production

**What you'll get:** castmod running as a service you can deploy, watch and size. You'll know what each failure looks like to your bot, which flags to set, which metrics to alert on, and what to do when an alert fires. For *why* castmod behaves this way, with arguments, ablations and related work, see [RESILIENCE.md](RESILIENCE.md).

castmod is one layer of a moderation stack. Pair it with an AI tier for the messages it escalates and with human moderators for appeals and anything unresolved.

When castmod itself is down, overloaded or unreachable, your bot gets `escalate`, not `allow`, so those messages go to the AI tier or a human. The exception is deliberately configuring allow-with-log (§6).

## 1. Start in one minute

Start the server (Node 20 or later, no dependencies):

```bash
npx castmod serve
```

It binds `127.0.0.1:8787` and prints exactly how to call it:

```text
castmod is ready on http://127.0.0.1:8787
  check one message:  curl -s http://127.0.0.1:8787/v1/check -d '{"text":"hello chat","user_id":"u1","channel_id":"c1"}'
  check a batch:      curl -s http://127.0.0.1:8787/v1/batch -d '{"messages":[{"text":"hi"},{"text":"free followers"}]}'
  health / metrics:   curl -s http://127.0.0.1:8787/readyz   and   curl -s http://127.0.0.1:8787/metrics
  verdicts: allow | escalate (send to your AI or human review) | block. Logs: JSON on stderr. Ctrl+C drains and exits.
```

Check a message:

```bash
curl -s http://127.0.0.1:8787/v1/check -d '{"text":"hello chat","user_id":"u1","channel_id":"c1"}'
```

```text
{"verdict":"allow","score":0,"reasons":[],"features":0}
```

From a Node bot, use `CastClient` with micro-batching. This excerpt is from [examples/sidecar-client.mjs](../examples/sidecar-client.mjs), which `test/examples-sre.test.ts` runs against a live server and against no server.

<!-- from: examples/sidecar-client.mjs#batcher -->
```js
const cast = new CastClient({
  port: Number(process.env.CASTMOD_PORT ?? 8787),
  timeoutMs: 1000, // a hung castmod costs at most 1 s, then escalate
  onFailure: (shard, why, err, n) => console.error(`castmod ${why} (shard ${shard}, ${n} messages): ${err}`),
});

let pending = [];
let timer = null;

/** Resolves with this message's verdict; messages are sent in batches of up to 128 or every 3 ms. */
export function check(message) {
  return new Promise((resolve) => {
    pending.push({ message, resolve });
    if (pending.length >= 128) void flush();
    else timer ??= setTimeout(flush, 3);
  });
}

async function flush() {
  clearTimeout(timer);
  timer = null;
  const batch = pending;
  pending = [];
  const results = await cast.check(batch.map((p) => p.message));
  batch.forEach((p, i) => p.resolve(results[i]));
}
```

Every failure (a dead shard, a timeout, overload, a garbled answer) reaches `check()` as `escalate`, with reason `shard.unavailable` or `shard.overloaded`. That gives your bot one code path for all of them.

Misused flags exit with one sentence that says what to do. For example, `castmod serve --port abc` prints `castmod: --port expects a whole number from 0 to 65535, got "abc".`

## 2. What each failure looks like (tested behaviour)

Each row is covered by a test or a measurement under the conditions in [RESILIENCE.md §4](RESILIENCE.md#4-threats-to-validity).

| What happens | What your bot sees | What castmod does | Evidence |
|---|---|---|---|
| A shard crashes mid-batch | Its messages: `escalate`, `shard.unavailable`. Other shards answer normally. | Logs `shard_exit` with `state_reset`, then restarts it after 1 s, 2 s, 4 s … up to 30 s | `test/supervisor.test.ts` |
| A shard hangs (event loop stuck) | `escalate` after `timeoutMs` (default 5 s), then immediately for `cooldownMs` (default 1 s) | Kills the shard after 10 s without a heartbeat, then restarts it | `test/supervisor.test.ts` |
| castmod is overloaded | Some messages: `escalate`, `shard.overloaded` (HTTP 503 with `x-cast-shed` and `Retry-After`) | Refuses only the excess and keeps admitted latency low; `/readyz` turns 503 | §3; `test/resilience-http.test.ts` |
| The AI provider is slow or down (`Tier0`) | The `onError` verdict (default `escalate`) with `ai.timeout`, `ai.circuit_open` or `ai.queue_full` | Times out each call, opens a circuit breaker after 5 failures, caps the queue | `test/tier0-resilience.test.ts` |
| Rules reload while traffic flows | Each answer comes from exactly one rule set, named in `x-cast-fingerprint` | Validates, then swaps between batches; a bad file keeps the old rules | `test/resilience-http.test.ts`, `test/lifecycle-cli.test.ts` |
| Malformed or oversized input | 400 / 413 / 431 with a message (TSV errors name the record) | Never runs the engine on it | `test/resilience-http.test.ts` |
| Slow or silent connections (slowloris) | Nothing (other clients keep being served) | Closes them after 5 s (headers) or 10 s (a stream line) | `test/resilience-*.test.ts` |
| Memory pressure | Some messages: `shard.overloaded` (`x-cast-shed: heap`) | Sheds new work above 85% of the heap limit. All state is capped. Below about 64 MB of heap the process can still run out of memory and restart (measured), so size it per §5. | `tools/chaos-memory.ts` |
| Shutdown or deploy | In-flight requests are answered; new ones go elsewhere | Fails `/readyz`, drains, exits 0 | `test/lifecycle-cli.test.ts` |

## 3. Load shedding and latency

castmod refuses work it can't do in time, instead of queueing it. Refusal is visible to the client:

- HTTP 503 with `Retry-After: 1`;
- an `x-cast-shed` header naming the reason;
- a body of `{"error":"overloaded","shed":"<reason>"}`.

`CastClient` turns this into `escalate`. Refused messages never reach the engine, so they don't change any other verdict.

| Reason | Trigger | Default | Flag |
|---|---|---|---|
| `queue` | A request already waited this long inside the current event-loop turn | 1 ms | `--shed-queue-ms` (0 = off) |
| `lag` | Event-loop lag above target for 200 ms; then a share `p` is refused (PIE controller) | 20 ms | `--shed-lag-ms` (0 = off) |
| `inflight` | Admitted, unanswered requests reach the cap | 64 | `--max-inflight` |
| `heap` | V8 heap above this share of its limit | 0.85 | `--max-heap-ratio` (0 = off) |

`/healthz`, `/readyz`, `/metrics` and `/v1/raid` are never shed.

### Measured latency

Open-loop load, latency from each request's intended send time. One server process; median of 3 runs of 8 s; loopback. On a shared Windows machine, so the numbers are conservative ([RESILIENCE.md §4](RESILIENCE.md#4-threats-to-validity)). Source files are linked per row.

| Route | Batch | Offered msgs/s | Served | Shed | p50 ms | p99 ms | p99.9 ms | max ms | CPU cores | Source (`reports/sre/final/`) |
|---|---|---|---|---|---|---|---|---|---|---|
| `/v1/tsv` | 100 | 10,000 | 10,012 | 0% | 0.65 | 1.04 | 4.08 | 4.08 | 0.08 | `load-tsv-b100.json` |
| `/v1/tsv` | 100 | 100,000 | 100,007 | 0% | 0.35 | 0.56 | 0.75 | 1.62 | 0.29 | same |
| `/v1/tsv` | 100 | 400,000 | 399,996 | 0% | 0.35 | 0.72 | 1.25 | 3.23 | 0.88 | same |
| `/v1/tsv` | 1000 | 100,000 | 100,111 | 0% | 1.56 | 1.97 | 2.40 | 2.40 | 0.13 | `load-tsv-b1000.json` |
| `/v1/tsv` | 1000 | 1,000,000 | 1,000,017 | 0% | 0.72 | 1.40 | 2.06 | 2.33 | 0.71 | same |
| `/v1/tsv` | 1000 | 1,500,000 | 1,384,663 | 7.7% | 1.24 | 2.94 | 3.34 | 4.14 | 0.99 | same |
| `/v1/batch` (JSON) | 100 | 100,000 | 100,005 | 0% | 0.46 | 0.68 | 0.95 | 2.72 | 0.41 | `load-json-b100.json` |
| `/v1/batch` (JSON) | 100 | 200,000 | 200,003 | 0% | 0.35 | 0.66 | 0.98 | 2.10 | 0.55 | same |
| `/v1/check` | 1 | 1,000 | 1,000 | 0% | 0.20 | 0.36 | 0.50 | 0.87 | 0.16 | `load-check-b1.json` |
| `/v1/check` | 1 | 5,000 | 5,000 | 0% | 0.18 | 0.41 | 0.65 | 1.10 | 0.62 | same |
| `/v1/check` | 1 | 10,000 | 9,979 | 0.2% | 0.18 | 1.01 | 3.45 | 5.00 | 0.88 | same |
| `/v1/tsv` at **1.0×** saturation | 1000 | 1,800,000 | 1.11M–1.72M (6 runs) | 4–38% | | 2.75–3.88 | 3.28–4.91 | ≤ 6.41 | ~1.0 | `adaptive-budget.txt` |
| `/v1/tsv` at **2×** saturation | 1000 | 3,600,000 | 1.46M–1.48M (3 runs) | 59% | | **4.65–4.79** | 5.55–6.47 | ≤ 8.23 | ~1.0 | same |

What the table shows:

- **Saturation.** One core saturates at about 1.8M msgs/s with 1000-message TSV batches.
- **One message per request** (`/v1/check`) costs about 90–160 µs per request, which is HTTP framing, so batch whenever you can.
- **At exactly saturation, served throughput varies from run to run:** 1.11M–1.72M msgs/s over 6 runs. Refusing a request costs 95–170 µs, and on some runs the server settles into a mode where much of its time goes to refusals ([RESILIENCE.md H3](RESILIENCE.md#h3-under-overload-admitted-requests-keep-a-bounded-queueing-delay)). Size for 50% (§5) so you never run there.

### Stated latency targets per process

These were measured with headroom (§5 sizes for 50% of a core):

| Route and load | p99 | p99.9 |
|---|---|---|
| `/v1/tsv`, batches of 100–1000, up to 1M msgs/s | ≤ 2 ms | ≤ 5 ms |
| `/v1/batch` JSON, batches of 100, up to 200k msgs/s | ≤ 1 ms | ≤ 1 ms |
| `/v1/check`, one message per request, up to 5k requests/s | ≤ 0.5 ms | ≤ 1 ms |
| `/v1/tsv`, batches of 1000, at **2× saturation** (3.6M msgs/s offered, the excess refused) | < 5 ms (4.65–4.79 ms over 3 runs) | < 7 ms |

At 2× saturation with one message per request (20k requests/s), the measured p99 was 87 ms. That run was limited by the single-process load generator's own HTTP cost, so it is not a valid server measurement, and no target is stated for that case.

Add your network round trip to every figure.

## 4. Lifecycle

### Health checks

| Endpoint | Means | Fails when | Use it for |
|---|---|---|---|
| `GET /healthz` | Liveness: the process answers (also returns the fingerprint) | The process is hung or dead | Restarts (systemd, Docker `HEALTHCHECK`, k8s `livenessProbe`) |
| `GET /readyz` | Readiness: send traffic here | Draining, or overloaded by lag or heap | Routing (load balancer, k8s `readinessProbe`) |

Restart on liveness only. An overloaded instance restarted for failing readiness comes back cold under the same load.

### Shutdown and drain

SIGTERM, SIGINT, or `{op:"drain"}` over IPC (the supervisor uses IPC, which also works on Windows) runs these steps:

1. `/readyz` turns 503.
2. The listener closes.
3. Requests already in flight finish, each with `Connection: close`.
4. Idle sockets close.
5. The process exits 0, or force-closes after `--drain-ms` (default 10 s).

Keep `--drain-ms` below your stop timeout (systemd `TimeoutStopSec`, `docker stop -t`).

### Reloading rules without downtime

- `--config rules.json --watch` reloads when the file changes.
- On Linux and macOS, `kill -HUP <pid>` reloads too.
- A broken file is rejected: the old rules stay, and `reload_failed` is logged.
- Thresholds, rate and repeat settings, and capacities need a restart. With `--shards`, restart one shard at a time.

### Several cores

`castmod serve --shards N` runs N processes on ports `port … port+N−1`, routed by channel. Pass `shards: N` to `CastClient`. The supervisor does three things:

- restarts crashed shards with backoff (1 s doubling to 30 s, reset after 60 s healthy);
- kills shards that stop heartbeating for 10 s;
- drains every shard on stop.

## 5. Capacity and cost

**Formula:**

- **cores** = ⌈R × c / 0.5⌉, where `c` ≈ 0.55 µs + 90 µs ÷ batch size, fitted to the measured rows in §3. A bot that flushes every 5 ms at R msgs/s sends batches of about R × 0.005 messages (at most 5000). Plan for 50% utilisation: queueing delay grows like ρ/(1−ρ), and the measured knee is at about 83% of a core ([RESILIENCE.md, Kingman](RESILIENCE.md#2-related-work)).
- **RAM** = processes × 200 MB. That is the measured plateau with behaviour state full: [chaos-memory.json](../reports/sre/chaos-memory.json). Set `--max-old-space-size` to at least 128 MB per process.
- **AI spend per day** = R × e × 86,400 × p, where `e` is your escalate share and `p` the price per AI call. It is capped by channels × `budgetPerMinute` × 1,440 × p.

**Worked table** (an estimate built from measured inputs):

- `e` = 1.89% is the planning share on the synthetic production-like stream ([reports/accuracy.md](../reports/accuracy.md)).
- `e` = 0.02% is the share on 82 of 402,578 real messages ([real-sensai.md](../reports/real-sensai.md)).
- `p` = $1 per 1,000 calls is illustrative (`tools/eval.ts`).

| Load | Batch | castmod CPU | Processes | RAM | AI $/day at 1.89% | at 0.02% | All to AI |
|---|---|---|---|---|---|---|---|
| 1k msgs/s | 5 | 0.019 cores | 1 | 200 MB | $1,633 | $17.28 | $86,400 |
| 10k msgs/s | 50 | 0.024 cores | 1 | 200 MB | $16,330 | $172.80 | $864,000 |
| 100k msgs/s | 500 | 0.073 cores | 2 (failover) | 400 MB | $163,296 | $1,728 | $8,640,000 |

Check the model against measurement:

- 10k msgs/s at batch 100: 0.06 cores measured.
- 100k msgs/s at batch 100: 0.22 cores measured.

castmod's own cost is small. The bill is the AI tier, which scales with *your* escalate share, so measure it: `cast_verdicts_total{verdict="escalate"} / cast_checks_total`. Then set `Tier0`'s `budgetPerMinute` from what you can afford.

## 6. Deploy

### Plain Node

```bash
node dist/src/cli.js serve --port 8787 --config /etc/castmod/config.json --watch --token change-me
```

- Binds `127.0.0.1` by default.
- To expose it, add `--host 0.0.0.0 --max-conn-per-ip 64` and keep `--token` set.

### systemd

```ini
# /etc/systemd/system/castmod.service
[Unit]
Description=castmod chat moderation (tier 0)
After=network-online.target
Wants=network-online.target

[Service]
User=castmod
WorkingDirectory=/opt/cast
EnvironmentFile=-/etc/castmod/env
ExecStart=/usr/bin/node --max-old-space-size=512 dist/src/cli.js serve --port 8787 --shards 4 --config /etc/castmod/config.json --watch --drain-ms 8000
KillMode=mixed
KillSignal=SIGTERM
TimeoutStopSec=15
Restart=always
RestartSec=2
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
LimitNOFILE=65536
MemoryMax=3G

[Install]
WantedBy=multi-user.target
```

- `KillMode=mixed` sends SIGTERM to the supervisor only, and it drains its shards.
- `TimeoutStopSec` must be longer than `--drain-ms`.
- Put `CASTMOD_TOKEN=...` in `/etc/castmod/env`.

### Docker (not yet built or tested)

The `Dockerfile` has two stages:

- The build stage runs the whole test suite, so the image does not build if a test fails.
- The runtime stage holds only `dist/src` and runs as the non-root `node` user.

Inside the container it binds `0.0.0.0`; the CLI default of `127.0.0.1` would be unreachable through a published port. It drains in 8 s, under `docker stop`'s 10 s default. Its `HEALTHCHECK` uses `/healthz`.

- **Licence of the base image:** `node:22-alpine` is the official Node.js image. Node.js is MIT-licensed; Alpine packages carry their own licences. Check before redistributing.
- **Publishing:** publish on `127.0.0.1` or a private network.
- **Kubernetes:**
  - `livenessProbe: /healthz`.
  - `readinessProbe: /readyz` with `periodSeconds: 2`.
  - `terminationGracePeriodSeconds` longer than `--drain-ms`.
  - a 2–5 s `preStop` sleep, so endpoints update before the drain.

### A Discord bot with castmod

There are two shapes. Pick by how many bots share castmod.

**In-process (one bot, cheapest).** No network hop. `Tier0` adds the AI fallback with timeouts, a breaker and a budget. This excerpt is from [examples/tier0-gateway.mjs](../examples/tier0-gateway.mjs), which is tested:

<!-- from: examples/tier0-gateway.mjs#gateway -->
```js
const standInAi = async (batch, signal) => {
  signal?.throwIfAborted();
  return batch.map((m) => ({ verdict: m.normalized.includes("never send") ? "allow" : "block", reason: "stand-in" }));
};

const gateway = new Tier0(new Cast({ rules: defaultRules }), {
  ai: standInAi,
  timeoutMs: 3000, // a slow provider costs at most 3 s per call, then onError
  maxConcurrent: 4, // AI calls in flight
  maxQueue: 1000, // escalations waiting; beyond this they get onError at once
  failureThreshold: 5, // consecutive failed calls before the circuit opens...
  cooldownMs: 10_000, // ...and fails fast for this long
  budgetPerMinute: 30, // AI calls per channel per minute: a hard cap on spend
  overBudget: "escalate",
  onError: "escalate", // unresolved: hand it to a human moderator
});
```

Wire it to discord.js:

- In `client.on("messageCreate", ...)`, call `gateway.moderate({ text: m.content, userId: m.author.id, channelId: m.channelId, messageId: m.id, timestamp: m.createdTimestamp })`.
- Delete on `block`.
- Send `escalate` to a moderator queue.
- Serve `tier0Metrics(gateway)` on a local `/metrics` port.

**Sidecar (several bots or languages; or `--shards`).**

- Run `castmod serve` as its own service, with the systemd unit above.
- The bot uses the `CastClient` batcher from §1.
- Order the units: `discord-bot.service` gets `After=castmod.service` and `Wants=castmod.service`. Then a castmod restart never drops the gateway connection, and while castmod is down the bot's messages escalate.

**Allow-with-log.** If you prefer chat to keep flowing while castmod is unreachable, pass `CastClient({ onUnavailable: "allow", onFailure })`. Every such message still carries a `shard.*` reason. Alert on `onFailure`, because harmful messages pass unchecked while it fires.

## 7. Observe

### Metrics

`GET /metrics` returns Prometheus text format.

| Metric | Type | Use |
|---|---|---|
| `cast_http_request_duration_seconds{route}` | histogram | Server time per request; buckets sum across shards |
| `cast_shed_total{reason}` | counter | Refusals by reason (`queue`, `lag`, `inflight`, `heap`) |
| `cast_verdicts_total{verdict}` | counter | Verdict mix; escalate share |
| `cast_batch_messages{route}` | histogram | Whether clients batch |
| `cast_ready`, `cast_draining`, `cast_inflight_requests` | gauge | Readiness state |
| `cast_event_loop_lag_seconds`, `cast_event_loop_lag_max_seconds` | gauge | Loop health |
| `cast_heap_bytes`, `cast_heap_ratio`, `cast_rss_bytes`, `process_cpu_seconds_total` | gauge / counter | Resources |
| `cast_tracked_users`, `cast_tracked_channels` | gauge | Behaviour state (capped) |
| `cast_reloads_total{result}`, `cast_info{fingerprint}` | counter / gauge | Which rules are live |
| `cast_open_connections`, `cast_rejected_connections_total` | gauge / counter | Connections |
| `cast_stream_*` | mixed | Stream connections, records, malformed lines, backpressure, failures |
| `cast_tier0_*` (from `tier0Metrics()`, in your bot) | mixed | AI calls, timeouts, queue depth, circuit state, over-budget |

### Logs

One JSON object per line on stderr, for state changes only, never per message:

- `listening`
- `reload`, `reload_failed`
- `overload`, `overload_cleared`
- `drain_start`, `drain_done`
- `internal_error`, `uncaught_exception`
- from the supervisor: `shard_ready`, `shard_exit` (with `state_reset`) and `shard_unresponsive`

### Dashboard (description; castmod ships no UI)

| Row | Panels |
|---|---|
| Up and routed? | `up`, `cast_ready`, `cast_draining` per instance |
| Fast? | `histogram_quantile(0.99, sum by (le, route) (rate(cast_http_request_duration_seconds_bucket[1m])))` plus p50 and p99.9, against the §3 targets; `cast_event_loop_lag_max_seconds` |
| Shedding? | `sum by (reason) (rate(cast_shed_total[1m]))` stacked; shed share |
| Deciding what? | `sum by (verdict) (rate(cast_verdicts_total[5m]))`; escalate share, with reload markers |
| AI cost | `rate(cast_tier0_ai_calls_total[5m])`, circuit state, queue depth, over-budget rate |
| Inside | heap ratio against 0.85, RSS, tracked users against the cap, connections |
| Restarts | log query `event="shard_exit"` |

### Alerts

| Alert | Condition | First step |
|---|---|---|
| CastDown | `up == 0` for 1 m | §8 Instance down |
| CastNotReady | `cast_ready == 0 and cast_draining == 0` for 5 m | §8 Shedding |
| CastShedding | `rate(cast_shed_total[5m]) > 0` for 10 m | §8 Shedding |
| CastLatency | p99 above the §3 target for 10 m | §8 Slow |
| CastReloadFailed | `increase(cast_reloads_total{result="error"}[15m]) > 0` | §8 Reload failed |
| CastHeapHigh | `cast_heap_ratio > 0.75` for 15 m | §8 Memory |
| CastAiCircuitOpen | `cast_tier0_ai_circuit_open == 1` for 5 m | §8 AI provider |
| CastEscalateShare | escalate share above 3× its 7-day median for 30 m | §8 Verdict mix |

## 8. Runbook

**Instance down.**
1. Run `journalctl -u castmod -n 200` and look at the `error` and `warn` lines.
2. An `uncaught_exception` line carries the stack.
3. A `shard_exit` that repeats with growing `restart_in_ms` is a crash loop. The usual causes are a port in use (the log says which flag) or a bad config.
4. To test a config without serving, run `node dist/src/cli.js check hello --config <file>`.

**Shedding / not ready.** Read the `reason` label:

- `queue` or `lag`: the CPU is saturated. Add shards or instances per §5.
- `inflight`: clients send too many concurrent or slow requests. Check `cast_batch_messages`; batching fixes most of it.
- `heap`: compare `cast_tracked_users` with its cap. Raise `--max-old-space-size`. An RSS that keeps climbing while tracked users stay flat is a bug: take a heap snapshot.

Shed messages were escalated, so watch `cast_tier0_over_budget_total`.

**Slow without shedding.**

- Compare server time (the histogram) with client time. If the server is fast, look at the network or the client's event loop.
- Very large batches raise per-request time. Batches of 1000–5000 are the sweet spot.

**Reload failed.** The old rules are still live (`cast_info`). Fix the file named in the `reload_failed` line; `--watch` picks it up on the next save.

**Memory.** RSS should level off at about 200 MB per process (§5). Steady growth past that is a bug.

**AI provider.**

- Escalations get `onError` (default `escalate`: unresolved, handed to humans).
- If the circuit flaps, raise `cooldownMs`.
- If timeouts are routine, set `timeoutMs` to 2–3 s.
- If `onError` is `allow`, treat this alert as a page.

**Verdict mix changed.**

- Check whether a reload just happened (the `cast_info` fingerprint). If so, run `castmod explain` on samples.
- If not, it is probably a raid or a spam wave. Check that the `Tier0` dedupe ratio rose and that budgets are holding.

**Deploy.**

- One process: `systemctl restart castmod` drains first.
- Shards: restart one at a time.
- Behind a balancer: SIGTERM, wait for the drain, upgrade, then start.

## Next steps

- [RESILIENCE.md](RESILIENCE.md): why castmod behaves this way, with hypotheses, bounds, ablations, related work and threats to validity.
- [INTEGRATIONS.md](INTEGRATIONS.md): Discord, Twitch and YouTube adapters.
- [DESIGN.md](DESIGN.md): the engine behind the verdicts.
