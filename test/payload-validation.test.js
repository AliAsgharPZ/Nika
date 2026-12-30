import { test } from "node:test";
import assert from "node:assert/strict";
import {
  makeDesignEnvelope, tryDecodeDesignMessage,
  validateDesignEnvelope, validateDesignMessage, validateDesignPayload,
} from "../src/protocol.js";

const state = (over = {}) => ({
  gameNumber: 1, stateVersion: 7,
  board: "0".repeat(35) + "0012001".slice(0, 7).padStart(7, "0"),
  currentTurnPlayerId: "player-2", status: "playing",
  lastMove: { moveId: "mv0", playerId: "player-1", column: 3, row: 5 },
  winnerPlayerId: null, winningCells: [], endReason: null,
  ...over,
});
// board above: row5 = 0001200 -> ones=1, twos=1, reachable.
const finished = state({
  status: "finished", endReason: "connect_four",
  winnerPlayerId: "player-1",
  winningCells: [{ column: 0, row: 5 }, { column: 1, row: 5 }],
});
const env = (type, payload) => makeDesignEnvelope({
  type, sessionId: "s1", messageId: `m-${type}`, sentAtMs: 1, payload,
});

const VALID = {
  HELLO: { protocolVersion: 1, playerName: "سارا", joinCode: "123456" },
  WELCOME: {
    sessionId: "s1", guestPlayerId: "player-2",
    hostPlayer: { playerId: "player-1", playerName: "Host" },
    guestPlayer: { playerId: "player-2", playerName: "Guest" },
    resumeToken: "a".repeat(32),
  },
  JOIN_REJECTED: { reason: "bad_code" },
  READY: { playerId: "player-1", ready: true },
  GAME_START: { gameNumber: 1, startingPlayerId: "player-1", state: state() },
  MOVE_REQUEST: { moveId: "mv1", column: 3, expectedStateVersion: 6 },
  MOVE_APPLIED: {
    moveId: "mv1", column: 3, row: 5, playerId: "player-1", state: state(),
  },
  MOVE_REJECTED: { moveId: "mv1", reason: "stale_state", state: state() },
  STATE_REQUEST: { lastKnownStateVersion: 6 },
  STATE_SNAPSHOT: {
    state: state(),
    players: [{ playerId: "player-1" }, { playerId: "player-2" }],
    score: { "player-1": 2, "player-2": 1 },
  },
  RESIGN: { playerId: "player-2" },
  GAME_END: {
    result: { winnerPlayerId: "player-1", reason: "connect_four" },
    reason: "connect_four",
    winningCells: finished.winningCells,
    score: { "player-1": 3, "player-2": 1 }, state: finished,
  },
  REMATCH_REQUEST: { playerId: "player-2" },
  REMATCH_RESPONSE: { playerId: "player-1", accepted: false },
  PING: { sequence: 4 },
  PONG: { sequence: 4 },
  RESUME_REQUEST: {
    sessionId: "s1", playerId: "player-2",
    resumeToken: "b".repeat(32), lastKnownStateVersion: 6,
  },
  LEAVE: { playerId: "player-2", reason: "quit" },
  ERROR: { code: "message.invalid", message: "bad", inReplyTo: "m0" },
};

test("valid payloads pass for all 19 design types", () => {
  assert.equal(Object.keys(VALID).length, 19);
  for (const [type, payload] of Object.entries(VALID)) {
    const e = env(type, payload);
    assert.equal(validateDesignPayload(e), e, type);
    assert.equal(validateDesignMessage(e), e, type);
  }
  // extra fields are forward-compatible, not an error
  assert.ok(validateDesignPayload(
    env("PING", { sequence: 1, futureField: true })));
});

function bad(type, payload) {
  try {
    validateDesignPayload(env(type, payload));
  } catch (e) {
    return e;
  }
  return null;
}

test("move payloads: column/row/version/reason are enforced", () => {
  assert.equal(bad("MOVE_REQUEST",
    { moveId: "m", column: 7, expectedStateVersion: 0 }).field,
  "payload.column");
  assert.equal(bad("MOVE_REQUEST",
    { moveId: "m", column: 3 }).field, "payload.expectedStateVersion");
  assert.equal(bad("MOVE_REQUEST",
    { column: 3, expectedStateVersion: 0 }).field, "payload.moveId");
  assert.equal(bad("MOVE_APPLIED", {
    moveId: "m", column: 3, row: 6, playerId: "p1", state: state(),
  }).field, "payload.row");
  assert.equal(bad("MOVE_REJECTED",
    { moveId: "m", reason: "nope", state: state() }).field,
  "payload.reason");
  for (const e of [bad("MOVE_REQUEST", { moveId: "m", column: -1, expectedStateVersion: 0 })]) {
    assert.equal(e.code, "message.payload_invalid");
  }
});

test("hello/welcome/resume: name, code, token, session match", () => {
  assert.equal(bad("HELLO",
    { playerName: "x".repeat(21), joinCode: "123456" }).field,
  "payload.playerName");
  assert.equal(bad("HELLO",
    { playerName: "a\u0007b", joinCode: "123456" }).field,
  "payload.playerName");
  assert.equal(bad("HELLO",
    { playerName: "Sara", joinCode: "12345" }).field, "payload.joinCode");
  assert.equal(bad("HELLO",
    { protocolVersion: 2, playerName: "Sara", joinCode: "123456" }).code,
  "message.version");
  assert.equal(bad("WELCOME",
    { ...VALID.WELCOME, sessionId: "other" }).field, "payload.sessionId");
  assert.equal(bad("WELCOME",
    { ...VALID.WELCOME, resumeToken: "short" }).field,
  "payload.resumeToken");
  assert.equal(bad("RESUME_REQUEST",
    { ...VALID.RESUME_REQUEST, lastKnownStateVersion: -1 }).field,
  "payload.lastKnownStateVersion");
});

test("state object: board, status, endReason consistency", () => {
  const snap = (s) => bad("STATE_SNAPSHOT",
    { state: s, players: VALID.STATE_SNAPSHOT.players, score: { a: 0 } });
  assert.equal(snap(state({ board: "0".repeat(41) })).field,
    "payload.state.board");
  assert.equal(snap(state({ board: "1".repeat(42) })).field,
    "payload.state.board"); // unreachable piece counts
  assert.equal(snap(state({ status: "won" })).field, "payload.state.status");
  assert.equal(snap(state({ status: "finished" })).field,
    "payload.state.endReason");
  assert.equal(snap(state({ endReason: "draw" })).field,
    "payload.state.endReason");
  assert.equal(snap(state({
    lastMove: { moveId: "m", playerId: "p", column: 9, row: 0 },
  })).field, "payload.state.lastMove.column");
  assert.equal(bad("STATE_SNAPSHOT", {
    state: state(), players: [{ playerId: "only" }], score: { a: 0 },
  }).field, "payload.players");
  assert.equal(bad("STATE_SNAPSHOT", {
    state: state(), players: VALID.STATE_SNAPSHOT.players, score: { a: -1 },
  }).field, "payload.score.a");
});

test("remaining types reject missing/wrong-typed fields", () => {
  assert.equal(bad("READY", { playerId: "p", ready: "yes" }).field,
    "payload.ready");
  assert.equal(bad("GAME_START",
    { gameNumber: 0, startingPlayerId: "p", state: state() }).field,
  "payload.gameNumber");
  assert.equal(bad("GAME_END", { ...VALID.GAME_END, reason: "won" }).field,
    "payload.reason");
  assert.equal(bad("GAME_END", {
    ...VALID.GAME_END, winningCells: [{ column: 7, row: 0 }],
  }).field, "payload.winningCells[0]");
  assert.equal(bad("REMATCH_RESPONSE",
    { playerId: "p", accepted: 1 }).field, "payload.accepted");
  assert.equal(bad("PING", {}).field, "payload.sequence");
  assert.equal(bad("LEAVE", { playerId: "p" }).field, "payload.reason");
  assert.equal(bad("ERROR", { code: "x" }).field, "payload.message");
  assert.equal(bad("JOIN_REJECTED", {}).field, "payload.reason");
  assert.equal(bad("RESIGN", {}).field, "payload.playerId");
});

test("envelope-only validation unchanged; payload check is opt-in", () => {
  // slice-1-era producer shape still passes the envelope layer
  const loose = env("MOVE_REQUEST", { column: 3 });
  assert.equal(validateDesignEnvelope(loose), loose);
  const text = JSON.stringify(loose);
  assert.equal(tryDecodeDesignMessage(text).ok, true);
  const strict = tryDecodeDesignMessage(text, { validatePayload: true });
  assert.equal(strict.ok, false);
  assert.equal(strict.error.type, "ERROR");
  assert.equal(strict.error.payload.code, "message.payload_invalid");
  assert.equal(strict.error.payload.inReplyTo, loose.messageId);
  const good = JSON.stringify(env("MOVE_REQUEST", VALID.MOVE_REQUEST));
  assert.equal(tryDecodeDesignMessage(good, { validatePayload: true }).ok,
    true);
});
