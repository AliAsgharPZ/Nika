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
