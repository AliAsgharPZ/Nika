// NIKA slice 1 — wire protocol core (transport-agnostic, no dependencies).
// The phone transport (LAN WebSocket/TCP) carries these envelopes as JSON;
// nothing here opens a socket, so the contract is testable without two phones.

export const PROTOCOL_VERSION = 1;
export const MESSAGE_TYPES = Object.freeze([
  "hello", // guest -> host: join request, carries the session code
  "welcome", // host -> guest: accepted, carries the state snapshot
  "move", // either peer: one game move, sequenced
  "snapshot", // host -> guest: authoritative resync after a gap
  "ping",
  "pong",
  "bye",
]);

const CODE_RE = /^\d{6}$/;
const HOST_RE = /^[A-Za-z0-9.-]+$/;

function fail(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/** QR payload the host shows and the guest scans: nika://join?host=..&port=..&code=...... */
export function encodeJoinPayload({ host, port, code }) {
  validateEndpoint(host, port, code);
  const q = new URLSearchParams({ host, port: String(port), code });
  return `nika://join?${q.toString()}`;
}

export function decodeJoinPayload(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    throw fail("join.invalid", "Join payload is not a URL.");
  }
  if (url.protocol !== "nika:" || url.hostname !== "join") {
    throw fail("join.invalid", "Join payload must start with nika://join.");
  }
  const host = url.searchParams.get("host") ?? "";
  const port = Number(url.searchParams.get("port"));
  const code = url.searchParams.get("code") ?? "";
  validateEndpoint(host, port, code);
  return { host, port, code };
}

function validateEndpoint(host, port, code) {
  if (!HOST_RE.test(host)) throw fail("join.invalid", "Host is missing or malformed.");
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw fail("join.invalid", "Port must be an integer in 1024..65535.");
  }
  if (!CODE_RE.test(code)) throw fail("join.invalid", "Session code must be 6 digits.");
}

export function makeEnvelope({ type, sessionId, seq = 0, payload = null }) {
  const env = { v: PROTOCOL_VERSION, type, sessionId, seq, payload };
  validateEnvelope(env);
  return env;
}

export function validateEnvelope(env) {
  if (env === null || typeof env !== "object" || Array.isArray(env)) {
    throw fail("message.invalid", "Envelope must be an object.");
  }
  if (env.v !== PROTOCOL_VERSION) {
    throw fail("message.version", `Unsupported protocol version: ${env.v}`);
  }
  if (!MESSAGE_TYPES.includes(env.type)) {
    throw fail("message.invalid", `Unknown message type: ${env.type}`);
  }
  if (typeof env.sessionId !== "string" || env.sessionId.length === 0) {
    throw fail("message.invalid", "sessionId is required.");
  }
  if (!Number.isInteger(env.seq) || env.seq < 0) {
    throw fail("message.invalid", "seq must be a non-negative integer.");
  }
  return env;
}

export function encodeMessage(env) {
  validateEnvelope(env);
  return JSON.stringify(env);
}

export function decodeMessage(text) {
  let env;
  try {
    env = JSON.parse(text);
  } catch {
    throw fail("message.invalid", "Message is not valid JSON.");
  }
  return validateEnvelope(env);
}

// --- Protocol step: stateVersion/move dedupe, resume token, ping/pong ---
// Additive to slice 1 (existing types unchanged). Host is authoritative:
// a move is accepted only against the current stateVersion and only once
// per moveId; a snapshot carries a hash so a guest can detect divergence
// and request resync instead of applying stale state.

export const STEP_MESSAGE_TYPES = Object.freeze([
  "move_request",
  "state_snapshot",
  "resume_request",
]);

/** FNV-1a 32-bit over UTF-8, 8 hex chars. Divergence check, not security. */
export function hashState(text) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(String(text))) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function makeStateSnapshot({ sessionId, seq = 0, stateVersion, board, turn, status }) {
  if (!Number.isInteger(stateVersion) || stateVersion < 0) {
    throw fail("message.invalid", "stateVersion must be a non-negative integer.");
  }
  if (typeof board !== "string" || board.length !== 42 || /[^012]/.test(board)) {
    throw fail("message.invalid", "board must be 42 chars of 0/1/2.");
  }
  const payload = {
    stateVersion, board, turn, status,
    stateHash: hashState(`${stateVersion}:${board}:${turn}:${status}`),
  };
  return { v: PROTOCOL_VERSION, type: "state_snapshot", sessionId, seq, payload };
}

export function verifyStateSnapshot(env) {
  if (env?.type !== "state_snapshot" || env.payload === null || typeof env.payload !== "object") {
    throw fail("message.invalid", "Not a state_snapshot envelope.");
  }
  const { stateVersion, board, turn, status, stateHash } = env.payload;
  const expected = hashState(`${stateVersion}:${board}:${turn}:${status}`);
  if (stateHash !== expected) {
    throw fail("message.hash_mismatch", "Snapshot hash mismatch; request resync.");
  }
  return env.payload;
}

/** Host-side gate: dedupe by moveId, reject stale stateVersion. */
export class MoveGate {
  #seen = new Map();
  submit({ moveId, stateVersion }, currentVersion) {
    if (typeof moveId !== "string" || moveId.length === 0) {
      throw fail("message.invalid", "moveId is required.");
    }
    if (this.#seen.has(moveId)) {
      return { status: "duplicate", stateVersion: this.#seen.get(moveId) };
    }
    if (stateVersion !== currentVersion) {
      return { status: "stale", stateVersion: currentVersion };
    }
    const nextVersion = currentVersion + 1;
    this.#seen.set(moveId, nextVersion);
    return { status: "accepted", stateVersion: nextVersion };
  }
  get size() { return this.#seen.size; }
}

/** 128-bit resume token (hex). Only its SHA-256 hash is stored by host. */
export function generateResumeToken() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hashResumeToken(token) {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(String(token)),
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function verifyResumeToken(token, expectedHash) {
  if (typeof token !== "string" || typeof expectedHash !== "string") return false;
  const actual = await hashResumeToken(token);
  if (actual.length !== expectedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expectedHash.charCodeAt(i);
  return diff === 0;
}

/** Ping every 2s; link is unstable after 6s without pong (design v1). */
export class PingTracker {
  #lastPongAt;
  #lastPingAt = null;
  constructor({ intervalMs = 2000, unstableMs = 6000, now = () => Date.now() } = {}) {
    this.intervalMs = intervalMs;
    this.unstableMs = unstableMs;
    this.now = now;
    this.#lastPongAt = now();
  }
  pingSent() { this.#lastPingAt = this.now(); }
  pongReceived() { this.#lastPongAt = this.now(); }
  shouldPing() {
    return this.#lastPingAt === null || this.now() - this.#lastPingAt >= this.intervalMs;
  }
  status() {
    return this.now() - this.#lastPongAt > this.unstableMs ? "unstable" : "ok";
  }
}

// --- Design envelope integration (Vivaldi v1 §6.1) ---
// Additive: the slice-1 envelope above ({v,type,sessionId,seq,payload})
// keeps working unchanged. This is the design wire shape
// {protocolVersion,type,sessionId,messageId,sentAtMs,payload} with the
// 19 design types. Rules from the design: messageId is unique per
// message and a receiver never executes a duplicate twice; sentAtMs is
// diagnostics only (phone clocks may differ, never used for ordering
// or game rules); an unknown type or incompatible protocolVersion must
// not crash the app — it gets an ERROR reply with a clear code.

export const DESIGN_MESSAGE_TYPES = Object.freeze([
  "HELLO", "WELCOME", "JOIN_REJECTED", "READY", "GAME_START",
  "MOVE_REQUEST", "MOVE_APPLIED", "MOVE_REJECTED", "STATE_REQUEST",
  "STATE_SNAPSHOT", "RESIGN", "GAME_END", "REMATCH_REQUEST",
  "REMATCH_RESPONSE", "PING", "PONG", "RESUME_REQUEST", "LEAVE",
  "ERROR",
]);

function newMessageId() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function makeDesignEnvelope({
  type, sessionId, messageId = newMessageId(),
  sentAtMs = Date.now(), payload = {},
} = {}) {
  const env = {
    protocolVersion: PROTOCOL_VERSION, type, sessionId,
    messageId, sentAtMs, payload,
  };
  validateDesignEnvelope(env);
  return env;
}

/** Throws with a stable code: message.invalid / .version / .unknown_type. */
export function validateDesignEnvelope(env) {
  if (env === null || typeof env !== "object" || Array.isArray(env)) {
    throw fail("message.invalid", "Envelope must be an object.");
  }
  if (env.protocolVersion !== PROTOCOL_VERSION) {
    throw fail("message.version",
      `Unsupported protocol version: ${env.protocolVersion}`);
  }
  if (!DESIGN_MESSAGE_TYPES.includes(env.type)) {
    throw fail("message.unknown_type", `Unknown message type: ${env.type}`);
  }
  if (typeof env.sessionId !== "string" || env.sessionId.length === 0) {
    throw fail("message.invalid", "sessionId is required.");
  }
  if (typeof env.messageId !== "string" || env.messageId.length === 0) {
    throw fail("message.invalid", "messageId is required.");
  }
  if (!Number.isFinite(env.sentAtMs) || env.sentAtMs < 0) {
    throw fail("message.invalid", "sentAtMs must be a non-negative number.");
  }
  if (env.payload === null || typeof env.payload !== "object"
      || Array.isArray(env.payload)) {
    throw fail("message.invalid", "payload must be an object.");
  }
  return env;
}

export function encodeDesignMessage(env) {
  validateDesignEnvelope(env);
  return JSON.stringify(env);
}

export function decodeDesignMessage(text) {
  let env;
  try {
    env = JSON.parse(text);
  } catch {
    throw fail("message.invalid", "Message is not valid JSON.");
  }
  return validateDesignEnvelope(env);
}

/** ERROR reply envelope; payload carries the stable code + inReplyTo. */
export function makeErrorEnvelope({
  sessionId, code, message, inReplyTo = null,
  messageId = newMessageId(), sentAtMs = Date.now(),
} = {}) {
  if (typeof code !== "string" || code.length === 0) {
    throw fail("message.invalid", "error code is required.");
  }
  return makeDesignEnvelope({
    type: "ERROR", sessionId, messageId, sentAtMs,
    payload: { code, message: String(message ?? code), inReplyTo },
  });
}

/**
 * Receive path that never throws on peer input: returns
 * { ok: true, envelope } or { ok: false, error } where error is an
 * ERROR envelope to send back (design: unknown/incompatible input
 * must not crash the app). sessionId is only a fallback for the
 * ERROR reply when the incoming text carries none.
 */
export function tryDecodeDesignMessage(
  text, { sessionId = "unknown", validatePayload = false } = {},
) {
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: makeErrorEnvelope({
      sessionId, code: "message.invalid",
      message: "Message is not valid JSON.",
    }) };
  }
  try {
    const envelope = validatePayload
      ? validateDesignMessage(parsed)
      : validateDesignEnvelope(parsed);
    return { ok: true, envelope };
  } catch (err) {
    const replySession = typeof parsed?.sessionId === "string"
      && parsed.sessionId.length > 0 ? parsed.sessionId : sessionId;
    return { ok: false, error: makeErrorEnvelope({
      sessionId: replySession,
      code: err.code ?? "message.invalid",
      message: err.message,
      inReplyTo: typeof parsed?.messageId === "string"
        ? parsed.messageId : null,
    }) };
  }
}

/**
 * Receiver-side dedupe by messageId (design §6.1). Bounded FIFO:
 * once maxEntries ids are remembered the oldest is evicted, so a
 * long match cannot grow memory without limit.
 */
export class MessageGate {
  #seen = new Map();
  constructor({ maxEntries = 1024 } = {}) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw fail("message.invalid", "maxEntries must be a positive integer.");
    }
    this.maxEntries = maxEntries;
  }
  /** env is validated first; returns {status:"accepted"|"duplicate"}. */
  check(env) {
    validateDesignEnvelope(env);
    if (this.#seen.has(env.messageId)) return { status: "duplicate" };
    this.#seen.set(env.messageId, true);
    if (this.#seen.size > this.maxEntries) {
      this.#seen.delete(this.#seen.keys().next().value);
    }
    return { status: "accepted" };
  }
  get size() { return this.#seen.size; }
}

// Slice-1 type -> design type, for upgrading envelopes already
// produced by session.js/transport.js onto the design wire shape.
export const LEGACY_TO_DESIGN_TYPE = Object.freeze({
  hello: "HELLO",
  welcome: "WELCOME",
  move: "MOVE_REQUEST",
  snapshot: "STATE_SNAPSHOT",
  move_request: "MOVE_REQUEST",
  state_snapshot: "STATE_SNAPSHOT",
  resume_request: "RESUME_REQUEST",
  ping: "PING",
  pong: "PONG",
  bye: "LEAVE",
});

/** Convert a slice-1 envelope to the design shape; seq rides in payload. */
export function upgradeEnvelope(env, { messageId, sentAtMs } = {}) {
  const type = LEGACY_TO_DESIGN_TYPE[env?.type];
  if (!type) {
    throw fail("message.unknown_type", `Unknown message type: ${env?.type}`);
  }
  const base = env.payload !== null && typeof env.payload === "object"
    && !Array.isArray(env.payload) ? env.payload : { data: env.payload ?? null };
  return makeDesignEnvelope({
    type,
    sessionId: env.sessionId,
    ...(messageId !== undefined ? { messageId } : {}),
    ...(sentAtMs !== undefined ? { sentAtMs } : {}),
    payload: { ...base, seq: env.seq ?? 0 },
  });
}

// --- Per-type payload validation (design §6.3/§6.4) ---
// Additive: validateDesignEnvelope above is unchanged, so existing
// producers keep working. Receivers that want the full design
// contract call validateDesignMessage(env), or pass
// { validatePayload: true } to tryDecodeDesignMessage. Extra payload
// fields are allowed (forward compatibility); required fields must
// be present and well-typed. Failures throw code
// "message.payload_invalid" with err.field naming the bad field,
// e.g. "payload.column" or "payload.state.board".

export const DESIGN_STATUSES = Object.freeze([
  "lobby", "playing", "paused_disconnected", "finished", "abandoned",
]);
export const DESIGN_END_REASONS = Object.freeze([
  "connect_four", "draw", "resign", "disconnect_timeout", "abandoned",
]);
export const MOVE_REJECT_REASONS = Object.freeze([
  "not_your_turn", "column_full", "invalid_column",
  "game_finished", "stale_state",
]);

function payloadFail(field, message) {
  const err = fail("message.payload_invalid", `${field}: ${message}`);
  err.field = field;
  return err;
}
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function reqString(p, key, field = `payload.${key}`) {
  if (typeof p[key] !== "string" || p[key].length === 0) {
    throw payloadFail(field, "required non-empty string.");
  }
  return p[key];
}
function reqInt(p, key, min, max, field = `payload.${key}`) {
  const v = p[key];
  if (!Number.isInteger(v) || v < min || (max !== undefined && v > max)) {
    throw payloadFail(field,
      `required integer in ${min}..${max === undefined ? "∞" : max}.`);
  }
  return v;
}
function reqBool(p, key) {
  if (typeof p[key] !== "boolean") {
    throw payloadFail(`payload.${key}`, "required boolean.");
  }
  return p[key];
}
/** Design §6.1: display name ≤20 chars, no control characters. */
function checkPlayerName(name, field) {
  if (typeof name !== "string" || name.length === 0 || name.length > 20
      || /[\u0000-\u001f\u007f]/.test(name)) {
    throw payloadFail(field,
      "player name must be 1..20 chars without control characters.");
  }
}
/** Player descriptor: bare id string, or {playerId|id, playerName|name?}. */
function checkPlayer(v, field) {
  if (typeof v === "string" && v.length > 0) return;
  if (!isObj(v)) throw payloadFail(field, "player id or object required.");
  const id = v.playerId ?? v.id;
  if (typeof id !== "string" || id.length === 0) {
    throw payloadFail(`${field}.playerId`, "required non-empty string.");
  }
  const name = v.playerName ?? v.name;
  if (name !== undefined) checkPlayerName(name, `${field}.playerName`);
}
function checkScore(v, field = "payload.score") {
  if (!isObj(v) || Object.keys(v).length === 0) {
    throw payloadFail(field, "score object required.");
  }
  for (const [k, n] of Object.entries(v)) {
    if (!Number.isInteger(n) || n < 0) {
      throw payloadFail(`${field}.${k}`, "score must be a non-negative integer.");
    }
  }
}
function checkCell(v, field) {
  const column = Array.isArray(v) ? v[0] : v?.column;
  const row = Array.isArray(v) ? v[1] : v?.row;
  if (!Number.isInteger(column) || column < 0 || column > 6
      || !Number.isInteger(row) || row < 0 || row > 5) {
    throw payloadFail(field, "cell needs column 0..6 and row 0..5.");
  }
}
function checkWinningCells(v, field) {
  if (!Array.isArray(v)) throw payloadFail(field, "array required.");
  v.forEach((cell, i) => checkCell(cell, `${field}[${i}]`));
}

/** Design §6.4 game-state object. */
export function validateDesignState(state, field = "payload.state") {
  if (!isObj(state)) throw payloadFail(field, "state object required.");
  reqInt(state, "gameNumber", 1, undefined, `${field}.gameNumber`);
  reqInt(state, "stateVersion", 0, undefined, `${field}.stateVersion`);
  const { board } = state;
  if (typeof board !== "string" || board.length !== 42 || /[^012]/.test(board)) {
    throw payloadFail(`${field}.board`, "board must be 42 chars of 0/1/2.");
  }
  const ones = [...board].filter((c) => c === "1").length;
  const twos = [...board].filter((c) => c === "2").length;
  if (Math.abs(ones - twos) > 1) {
    throw payloadFail(`${field}.board`,
      "piece counts differ by more than one; unreachable position.");
  }
  if (state.currentTurnPlayerId !== null
      && (typeof state.currentTurnPlayerId !== "string"
        || state.currentTurnPlayerId.length === 0)) {
    throw payloadFail(`${field}.currentTurnPlayerId`,
      "player id string or null required.");
  }
  if (!DESIGN_STATUSES.includes(state.status)) {
    throw payloadFail(`${field}.status`,
      `status must be one of ${DESIGN_STATUSES.join("/")}.`);
  }
  if (state.lastMove !== null) {
    const m = state.lastMove;
    if (!isObj(m)) throw payloadFail(`${field}.lastMove`, "object or null required.");
    reqString(m, "moveId", `${field}.lastMove.moveId`);
    reqString(m, "playerId", `${field}.lastMove.playerId`);
    reqInt(m, "column", 0, 6, `${field}.lastMove.column`);
    reqInt(m, "row", 0, 5, `${field}.lastMove.row`);
  }
  if (state.winnerPlayerId !== null
      && (typeof state.winnerPlayerId !== "string"
        || state.winnerPlayerId.length === 0)) {
    throw payloadFail(`${field}.winnerPlayerId`, "player id string or null required.");
  }
  checkWinningCells(state.winningCells, `${field}.winningCells`);
  if (state.endReason !== null && !DESIGN_END_REASONS.includes(state.endReason)) {
    throw payloadFail(`${field}.endReason`,
      `endReason must be null or one of ${DESIGN_END_REASONS.join("/")}.`);
  }
  if (state.status === "finished" && state.endReason === null) {
    throw payloadFail(`${field}.endReason`, "finished game needs an endReason.");
  }
  if (["lobby", "playing", "paused_disconnected"].includes(state.status)
      && state.endReason !== null) {
    throw payloadFail(`${field}.endReason`,
      "unfinished game must have endReason null.");
  }
  return state;
}

/** Validate payload against its design type (§6.3 table). */
export function validateDesignPayload(env) {
  validateDesignEnvelope(env);
  const p = env.payload;
  switch (env.type) {
    case "HELLO": {
      if (p.protocolVersion !== undefined
          && p.protocolVersion !== PROTOCOL_VERSION) {
        throw fail("message.version",
          `Unsupported protocol version: ${p.protocolVersion}`);
      }
      checkPlayerName(p.playerName, "payload.playerName");
      if (typeof p.joinCode !== "string" || !CODE_RE.test(p.joinCode)) {
        throw payloadFail("payload.joinCode", "join code must be 6 digits.");
      }
      break;
    }
    case "WELCOME": {
      if (reqString(p, "sessionId") !== env.sessionId) {
        throw payloadFail("payload.sessionId",
          "must match the envelope sessionId.");
      }
      reqString(p, "guestPlayerId");
      checkPlayer(p.hostPlayer, "payload.hostPlayer");
      checkPlayer(p.guestPlayer, "payload.guestPlayer");
      if (typeof p.resumeToken !== "string" || p.resumeToken.length < 16) {
        throw payloadFail("payload.resumeToken",
          "resume token string of at least 16 chars required.");
      }
      break;
    }
    case "JOIN_REJECTED":
      reqString(p, "reason");
      break;
    case "READY":
      reqString(p, "playerId");
      reqBool(p, "ready");
      break;
    case "GAME_START":
      reqInt(p, "gameNumber", 1);
      reqString(p, "startingPlayerId");
      validateDesignState(p.state);
      break;
    case "MOVE_REQUEST":
      reqString(p, "moveId");
      reqInt(p, "column", 0, 6);
      reqInt(p, "expectedStateVersion", 0);
      break;
    case "MOVE_APPLIED":
      reqString(p, "moveId");
      reqInt(p, "column", 0, 6);
      reqInt(p, "row", 0, 5);
      reqString(p, "playerId");
      validateDesignState(p.state);
      break;
    case "MOVE_REJECTED":
      reqString(p, "moveId");
      if (!MOVE_REJECT_REASONS.includes(p.reason)) {
        throw payloadFail("payload.reason",
          `reason must be one of ${MOVE_REJECT_REASONS.join("/")}.`);
      }
      validateDesignState(p.state);
      break;
    case "STATE_REQUEST":
      reqInt(p, "lastKnownStateVersion", 0);
      break;
    case "STATE_SNAPSHOT": {
      validateDesignState(p.state);
      const players = Array.isArray(p.players)
        ? p.players
        : isObj(p.players) ? Object.values(p.players) : null;
      if (players === null || players.length !== 2) {
        throw payloadFail("payload.players", "exactly two players required.");
      }
      players.forEach((pl, i) => checkPlayer(pl, `payload.players[${i}]`));
      checkScore(p.score);
      break;
    }
    case "RESIGN":
    case "REMATCH_REQUEST":
      reqString(p, "playerId");
      break;
    case "GAME_END": {
      if (typeof p.result === "string") {
        if (p.result.length === 0) {
          throw payloadFail("payload.result", "non-empty result required.");
        }
      } else if (isObj(p.result)) {
        if (p.result.winnerPlayerId !== undefined
            && p.result.winnerPlayerId !== null
            && typeof p.result.winnerPlayerId !== "string") {
          throw payloadFail("payload.result.winnerPlayerId",
            "player id string or null required.");
        }
        if (p.result.reason !== undefined
            && !DESIGN_END_REASONS.includes(p.result.reason)) {
          throw payloadFail("payload.result.reason",
            `reason must be one of ${DESIGN_END_REASONS.join("/")}.`);
        }
      } else {
        throw payloadFail("payload.result", "result string or object required.");
      }
      if (!DESIGN_END_REASONS.includes(p.reason)) {
        throw payloadFail("payload.reason",
          `reason must be one of ${DESIGN_END_REASONS.join("/")}.`);
      }
      checkWinningCells(p.winningCells, "payload.winningCells");
      checkScore(p.score);
      validateDesignState(p.state);
      break;
    }
    case "REMATCH_RESPONSE":
      reqString(p, "playerId");
      reqBool(p, "accepted");
      break;
    case "PING":
    case "PONG":
      reqInt(p, "sequence", 0);
      break;
    case "RESUME_REQUEST": {
      if (reqString(p, "sessionId") !== env.sessionId) {
        throw payloadFail("payload.sessionId",
          "must match the envelope sessionId.");
      }
      reqString(p, "playerId");
      if (typeof p.resumeToken !== "string" || p.resumeToken.length < 16) {
        throw payloadFail("payload.resumeToken",
          "resume token string of at least 16 chars required.");
      }
      reqInt(p, "lastKnownStateVersion", 0);
      break;
    }
    case "LEAVE":
      reqString(p, "playerId");
      reqString(p, "reason");
      break;
    case "ERROR":
      reqString(p, "code");
      reqString(p, "message");
      if (p.inReplyTo !== undefined && p.inReplyTo !== null
          && typeof p.inReplyTo !== "string") {
        throw payloadFail("payload.inReplyTo", "message id string or null required.");
      }
      break;
    default: // unreachable: validateDesignEnvelope already gated the type
      throw fail("message.unknown_type", `Unknown message type: ${env.type}`);
  }
  return env;
}

/** Full design contract: envelope shape + per-type payload. */
export function validateDesignMessage(env) {
  return validateDesignPayload(env);
}
