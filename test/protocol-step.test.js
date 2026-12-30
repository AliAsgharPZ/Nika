import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MoveGate, PingTracker, generateResumeToken, hashResumeToken,
  hashState, makeStateSnapshot, verifyResumeToken, verifyStateSnapshot,
} from "../src/protocol.js";

const board = "0".repeat(41) + "1";

test("snapshot hash verifies and tampering is detected", () => {
  const env = makeStateSnapshot({
    sessionId: "s1", stateVersion: 3, board, turn: "guest", status: "playing",
  });
  assert.equal(verifyStateSnapshot(env).stateVersion, 3);
  const tampered = structuredClone(env);
  tampered.payload.board = "1" + board.slice(1);
  assert.throws(() => verifyStateSnapshot(tampered), (e) => e.code === "message.hash_mismatch");
  assert.throws(
    () => makeStateSnapshot({ sessionId: "s1", stateVersion: 0, board: "short", turn: "host", status: "playing" }),
    (e) => e.code === "message.invalid",
  );
  assert.equal(hashState(""), "811c9dc5");
});

test("move gate: accept once, duplicate moveId, stale version", () => {
  const gate = new MoveGate();
  assert.deepEqual(gate.submit({ moveId: "m1", stateVersion: 0 }, 0),
    { status: "accepted", stateVersion: 1 });
  assert.deepEqual(gate.submit({ moveId: "m1", stateVersion: 0 }, 1),
    { status: "duplicate", stateVersion: 1 });
  assert.deepEqual(gate.submit({ moveId: "m2", stateVersion: 0 }, 1),
    { status: "stale", stateVersion: 1 });
  assert.deepEqual(gate.submit({ moveId: "m2", stateVersion: 1 }, 1),
    { status: "accepted", stateVersion: 2 });
  assert.equal(gate.size, 2);
});

test("resume token: hash-only verification", async () => {
  const token = generateResumeToken();
  assert.match(token, /^[0-9a-f]{32}$/);
  const hash = await hashResumeToken(token);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(await verifyResumeToken(token, hash), true);
  assert.equal(await verifyResumeToken(generateResumeToken(), hash), false);
  assert.equal(await verifyResumeToken(token, "00"), false);
});

test("ping tracker: 2s interval, unstable after 6s without pong", () => {
  let now = 0;
  const tracker = new PingTracker({ now: () => now });
  assert.equal(tracker.shouldPing(), true);
  tracker.pingSent();
  now = 1999; assert.equal(tracker.shouldPing(), false);
  now = 2000; assert.equal(tracker.shouldPing(), true);
  assert.equal(tracker.status(), "ok");
  now = 6000; assert.equal(tracker.status(), "ok");
  now = 6001; assert.equal(tracker.status(), "unstable");
  tracker.pongReceived();
  assert.equal(tracker.status(), "ok");
});
