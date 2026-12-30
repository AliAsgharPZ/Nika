import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DESIGN_MESSAGE_TYPES, MessageGate, decodeDesignMessage,
  encodeDesignMessage, makeDesignEnvelope, makeEnvelope,
  makeErrorEnvelope, tryDecodeDesignMessage, upgradeEnvelope,
  validateDesignEnvelope,
} from "../src/protocol.js";

test("design envelope round-trips for all 19 types", () => {
  assert.equal(DESIGN_MESSAGE_TYPES.length, 19);
  for (const type of DESIGN_MESSAGE_TYPES) {
    const env = makeDesignEnvelope({
      type, sessionId: "s1", messageId: `m-${type}`,
      sentAtMs: 1767000000000, payload: { column: 3 },
    });
    assert.deepEqual(decodeDesignMessage(encodeDesignMessage(env)), env);
  }
  // defaults: unique messageId, numeric sentAtMs, empty payload
  const a = makeDesignEnvelope({ type: "PING", sessionId: "s1" });
  const b = makeDesignEnvelope({ type: "PING", sessionId: "s1" });
  assert.notEqual(a.messageId, b.messageId);
  assert.ok(Number.isFinite(a.sentAtMs) && a.sentAtMs >= 0);
  assert.deepEqual(a.payload, {});
});

test("validation rejects with stable codes", () => {
  const good = {
    protocolVersion: 1, type: "MOVE_REQUEST", sessionId: "s1",
    messageId: "m1", sentAtMs: 1, payload: { moveId: "mv1", column: 3 },
  };
  assert.equal(validateDesignEnvelope(good), good);
  const code = (env) => {
    try { validateDesignEnvelope(env); } catch (e) { return e.code; }
    return null;
  };
  assert.equal(code(null), "message.invalid");
  assert.equal(code([]), "message.invalid");
  assert.equal(code({ ...good, protocolVersion: 2 }), "message.version");
  assert.equal(code({ ...good, protocolVersion: undefined }), "message.version");
  assert.equal(code({ ...good, type: "move" }), "message.unknown_type");
  assert.equal(code({ ...good, type: "TELEPORT" }), "message.unknown_type");
  assert.equal(code({ ...good, sessionId: "" }), "message.invalid");
  assert.equal(code({ ...good, messageId: "" }), "message.invalid");
  assert.equal(code({ ...good, sentAtMs: -1 }), "message.invalid");
  assert.equal(code({ ...good, sentAtMs: NaN }), "message.invalid");
  assert.equal(code({ ...good, payload: null }), "message.invalid");
  assert.equal(code({ ...good, payload: [1] }), "message.invalid");
  assert.throws(() => decodeDesignMessage("{not json"),
    (e) => e.code === "message.invalid");
});

test("unknown/incompatible input yields an ERROR reply, never throws", () => {
  const ok = tryDecodeDesignMessage(encodeDesignMessage(
    makeDesignEnvelope({ type: "READY", sessionId: "s1", messageId: "m1" }),
  ));
  assert.equal(ok.ok, true);
  assert.equal(ok.envelope.type, "READY");

  const unknown = tryDecodeDesignMessage(JSON.stringify({
    protocolVersion: 1, type: "TELEPORT", sessionId: "s9",
    messageId: "mx", sentAtMs: 5, payload: {},
  }));
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.type, "ERROR");
  assert.equal(unknown.error.sessionId, "s9");
  assert.equal(unknown.error.payload.code, "message.unknown_type");
  assert.equal(unknown.error.payload.inReplyTo, "mx");
  // the ERROR reply is itself a valid design envelope
  assert.equal(validateDesignEnvelope(unknown.error), unknown.error);

  const version = tryDecodeDesignMessage(JSON.stringify({
    protocolVersion: 99, type: "PING", sessionId: "s9",
    messageId: "mv", sentAtMs: 5, payload: {},
  }));
  assert.equal(version.ok, false);
  assert.equal(version.error.payload.code, "message.version");

  const garbage = tryDecodeDesignMessage("not json", { sessionId: "s7" });
  assert.equal(garbage.ok, false);
  assert.equal(garbage.error.sessionId, "s7");
  assert.equal(garbage.error.payload.code, "message.invalid");
  assert.equal(garbage.error.payload.inReplyTo, null);
});

test("message gate dedupes by messageId and stays bounded", () => {
  const gate = new MessageGate({ maxEntries: 3 });
  const env = (id) => makeDesignEnvelope({
    type: "MOVE_REQUEST", sessionId: "s1", messageId: id,
    payload: { moveId: id, column: 0 },
  });
  assert.deepEqual(gate.check(env("a")), { status: "accepted" });
  assert.deepEqual(gate.check(env("a")), { status: "duplicate" });
  gate.check(env("b")); gate.check(env("c")); gate.check(env("d"));
  assert.equal(gate.size, 3);
  // oldest ("a") was evicted, so it is accepted again; "d" still deduped
  assert.deepEqual(gate.check(env("d")), { status: "duplicate" });
  assert.deepEqual(gate.check(env("a")), { status: "accepted" });
  assert.throws(() => gate.check({ type: "PING" }),
    (e) => e.code === "message.version");
  assert.throws(() => new MessageGate({ maxEntries: 0 }),
    (e) => e.code === "message.invalid");
});

test("error envelope carries code/message/inReplyTo", () => {
  const err = makeErrorEnvelope({
    sessionId: "s1", code: "join.bad_code",
    message: "Wrong join code.", inReplyTo: "m1",
  });
  assert.equal(err.type, "ERROR");
  assert.deepEqual(err.payload, {
    code: "join.bad_code", message: "Wrong join code.", inReplyTo: "m1",
  });
  assert.throws(() => makeErrorEnvelope({ sessionId: "s1", code: "" }),
    (e) => e.code === "message.invalid");
});

test("legacy slice-1 envelopes upgrade onto the design shape", () => {
  const legacy = makeEnvelope({
    type: "move", sessionId: "s1", seq: 4, payload: { column: 2 },
  });
  const up = upgradeEnvelope(legacy, { messageId: "m1", sentAtMs: 10 });
  assert.deepEqual(up, {
    protocolVersion: 1, type: "MOVE_REQUEST", sessionId: "s1",
    messageId: "m1", sentAtMs: 10, payload: { column: 2, seq: 4 },
  });
  const ping = upgradeEnvelope(
    makeEnvelope({ type: "ping", sessionId: "s1" }),
    { messageId: "m2", sentAtMs: 11 },
  );
  assert.equal(ping.type, "PING");
  assert.deepEqual(ping.payload, { data: null, seq: 0 });
  assert.throws(() => upgradeEnvelope({ type: "nope", sessionId: "s1" }),
    (e) => e.code === "message.unknown_type");
});
