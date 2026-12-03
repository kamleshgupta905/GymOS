import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { countdownFunction, patchCountdown, patchExpiryRoute } from "./patch-youpi-countdown.mjs";

function clockHarness() {
  let monotonic = 0;
  let interval = null;
  let completed = 0;
  let wallClock = 1_800_000_000_000;
  const ticks = [];
  const context = vm.createContext({
    performance: { now: () => monotonic },
    Date: class extends Date { static now() { return wallClock; } },
    document: { querySelectorAll: () => [] },
    formatTime: value => String(value),
    setInterval: callback => { interval = callback; return 1; },
    clearInterval: () => { interval = null; },
  });
  const run = vm.runInContext(`let countdownTimer=null; let _activeCountdownTargetTime=null; ${countdownFunction}; runCountdown`, context);
  return {
    start: seconds => run(seconds, value => ticks.push(value), () => { completed++; }, "2026-12-03T10:00:00.000Z"),
    advance: milliseconds => { monotonic += milliseconds; interval?.(); },
    jumpWallClock: milliseconds => { wallClock += milliseconds; },
    ticks,
    get completed() { return completed; },
  };
}

test("QR keeps its five-minute server window with a browser clock hours ahead", () => {
  const clock = clockHarness();
  clock.start(300);
  assert.equal(clock.ticks.at(-1), 300);
  clock.advance(3000);
  assert.equal(clock.ticks.at(-1), 297);
  assert.equal(clock.completed, 0);
  clock.jumpWallClock(24 * 3600 * 1000);
  clock.advance(1000);
  assert.equal(clock.ticks.at(-1), 296);
  clock.jumpWallClock(-48 * 3600 * 1000);
  clock.advance(1000);
  assert.equal(clock.ticks.at(-1), 295);
  assert.equal(clock.completed, 0);
});

test("repeated state rendering neither restarts nor extends the countdown", () => {
  const clock = clockHarness();
  clock.start(300);
  clock.advance(3000);
  clock.start(297);
  clock.advance(297000);
  assert.equal(clock.ticks.at(-1), 0);
  assert.equal(clock.completed, 1);
  clock.advance(3000);
  assert.equal(clock.completed, 1);
});

test("zero remaining seconds never turns into an extra five minutes", () => {
  const clock = clockHarness();
  clock.start(0);
  assert.equal(clock.ticks.at(-1), 0);
  clock.advance(1000);
  assert.equal(clock.completed, 1);
});

function expiryHarness({ status = "ACTIVE", deadline = 300000, now = 0 } = {}) {
  let calls = 0;
  let output;
  const fixture = `// POST /api/v1/checkout/:id/expire (Explicit Client Expiry Trigger)
server.post('/api/v1/checkout/:id/expire', async (req,res,params) => {
const session=ctx.sessionRepo.findById(params.id);
if (session.status === PaymentStatus.ACTIVE) { ctx.timingEngine.handleActiveTimerExpiration(session.id); }
HttpServer.json(res,200,{status: PaymentStatus.EXPIRED
});
});
// POST /api/v1/checkout/:id/trigger-hook`;
  let handler;
  vm.runInNewContext(patchExpiryRoute(fixture), {
    server: { post: (_path, callback) => { handler = callback; } },
    PaymentStatus: { ACTIVE: "ACTIVE", EXPIRED: "EXPIRED" },
    Date: { now: () => now },
    HttpServer: { json: (_res, code, body) => { output = { code, body }; } },
    ctx: {
      sessionRepo: { findById: () => ({ id: "test", status, expiresAt: deadline === null ? null : { getTime: () => deadline } }) },
      timingEngine: { handleActiveTimerExpiration: () => { calls++; } },
    },
  });
  return { run: async () => { await handler({}, {}, { id: "test" }); return { output, calls }; } };
}

test("server refuses browser expiry before its authoritative deadline", async () => {
  const { output, calls } = await expiryHarness({ now: 3000 }).run();
  assert.equal(output.code, 409);
  assert.equal(output.body.error, "SESSION_NOT_EXPIRED");
  assert.equal(output.body.timeRemainingSeconds, 297);
  assert.equal(calls, 0);
});

test("server expires only at or after the actual deadline", async () => {
  for (const now of [300000, 301000]) {
    const { output, calls } = await expiryHarness({ now }).run();
    assert.equal(output.code, 200);
    assert.equal(output.body.status, "EXPIRED");
    assert.equal(calls, 1);
  }
});

test("missing deadlines and settled or processing states cannot be falsely expired", async () => {
  assert.equal((await expiryHarness({ deadline: null }).run()).output.code, 409);
  for (const status of ["SUCCESS", "PROCESSING", "CANCELLED"]) {
    const { output, calls } = await expiryHarness({ status }).run();
    assert.equal(output.body.status, status);
    assert.equal(calls, 0);
  }
});

test("unsupported vendor sources fail closed and already patched sources are idempotent", () => {
  assert.throws(() => patchCountdown("unexpected source"), /Unsupported/);
  assert.throws(() => patchExpiryRoute("unexpected source"), /Unsupported/);
  const patched = `// GYMOS_SERVER_TIME_COUNTDOWN_V1\n${countdownFunction}`;
  assert.equal(patchCountdown(patched), patched);
});
