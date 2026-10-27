// The admission controller in isolation, driven with synthetic lag samples (no timers).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Admission } from "../src/admission.js";

const feed = (a: Admission, lags: number[], t0 = 1000, step = 10) => lags.forEach((l, i) => a.noteLag(l, t0 + i * step));
const shedShare = (a: Admission, n = 1000) => {
  let shed = 0;
  for (let i = 0; i < n; i++) {
    if (a.admit() !== null) shed++;
    else a.done();
  }
  return shed / n;
};

test("burst allowance: lag above target for less than an interval sheds nothing", () => {
  const a = new Admission({ lagTargetMs: 20, lagIntervalMs: 200, maxHeapRatio: 0, queueTargetMs: 0 });
  feed(a, [5, 5, 120, 5, 5, 5]); // one 120 ms stall (a GC pause, one huge batch)
  assert.equal(a.ready, true);
  assert.equal(shedShare(a), 0);
});

test("sustained lag: sheds a share that grows with the excess, not everything", () => {
  const a = new Admission({ lagTargetMs: 20, lagIntervalMs: 200, maxHeapRatio: 0, queueTargetMs: 0 });
  feed(a, Array(40).fill(60)); // 400 ms at 3x target
  assert.equal(a.ready, false);
  const mild = shedShare(a);
  assert.ok(mild > 0 && mild < 1, `share ${mild}`);
  feed(a, Array(40).fill(60), 2000);
  const longer = shedShare(a);
  assert.ok(longer > mild, `p keeps rising while lag stays above target: ${mild} -> ${longer}`);
  assert.ok(Math.abs(longer - a.shedP) < 0.01, "error diffusion sheds exactly p");
});

test("recovery: lag back under target decays p to 0 and readiness returns", () => {
  const a = new Admission({ lagTargetMs: 20, lagIntervalMs: 200, maxHeapRatio: 0, queueTargetMs: 0 });
  feed(a, Array(40).fill(80));
  assert.equal(a.ready, false);
  let t = 2000;
  while (!a.ready && t < 60_000) {
    a.noteLag(2, t);
    t += 10;
  }
  assert.equal(a.ready, true, "recovers");
  assert.equal(shedShare(a), 0);
  assert.ok(t - 2000 >= 50, "hysteresis: not on the first quiet sample");
});

test("in-flight cap and heap pressure are independent of lag", () => {
  let used = 0;
  const a = new Admission({ maxInFlight: 2, lagTargetMs: 0, heap: () => ({ used, limit: 100 }) });
  assert.equal(a.admit(), null);
  assert.equal(a.admit(), null);
  assert.equal(a.admit(), "inflight");
  a.done();
  assert.equal(a.admit(), null);
  used = 90;
  a.refresh();
  assert.equal(a.admit(), "heap");
  assert.deepEqual(a.shed, { inflight: 1, queue: 0, lag: 0, heap: 1 });
});

test("queue delay: a request that waited past the target inside one loop turn is shed; the next turn starts fresh", async () => {
  const a = new Admission({ lagTargetMs: 0, maxHeapRatio: 0, queueTargetMs: 1 });
  assert.equal(a.admit(), null); // first request of the turn: waited 0 ms
  a.done();
  const t = performance.now();
  while (performance.now() - t < 2); // 2 ms of work for earlier requests in this turn
  assert.equal(a.admit(), "queue");
  assert.equal(a.shed.queue, 1);
  await new Promise((r) => setImmediate(r)); // the turn ends
  assert.equal(a.admit(), null);
  // Off switch.
  const off = new Admission({ lagTargetMs: 0, maxHeapRatio: 0, queueTargetMs: 0 });
  off.admit();
  const t2 = performance.now();
  while (performance.now() - t2 < 2);
  assert.equal(off.admit(), null);
});
