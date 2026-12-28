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
