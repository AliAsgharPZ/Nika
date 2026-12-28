import { test } from "node:test";
import assert from "node:assert/strict";
import {
  encodeJoinPayload,
  decodeJoinPayload,
  encodeMessage,
  decodeMessage,
  makeEnvelope,
} from "../src/protocol.js";
import { NikaSession } from "../src/session.js";

// Toy reducer for tests only: state is a list of claimed cells.
const applyMove = (state, move, player) => [...state, { cell: move.cell, player }];
const pair = () => {
  const host = new NikaSession({ role: "host", sessionId: "s1", code: "123456", initialState: [], applyMove });
  const guest = new NikaSession({ role: "guest", sessionId: "s1", code: "123456", initialState: [], applyMove });
  guest.acceptWelcome(host.acceptHello(guest.hello()));
  return { host, guest };
};

test("join payload round-trips host, port and code", () => {
  const text = encodeJoinPayload({ host: "192.168.1.20", port: 8765, code: "123456" });
  assert.deepEqual(decodeJoinPayload(text), { host: "192.168.1.20", port: 8765, code: "123456" });
});

test("join payload rejects bad port, short code and foreign scheme", () => {
  assert.throws(() => encodeJoinPayload({ host: "192.168.1.20", port: 80, code: "123456" }), /Port/);
  assert.throws(() => encodeJoinPayload({ host: "192.168.1.20", port: 8765, code: "123" }), /6 digits/);
  assert.throws(() => decodeJoinPayload("https://join?host=a&port=8765&code=123456"), /nika/);
});

test("message envelope round-trips and rejects wrong version", () => {
  const env = makeEnvelope({ type: "ping", sessionId: "s1" });
  assert.deepEqual(decodeMessage(encodeMessage(env)), env);
  assert.throws(() => decodeMessage(JSON.stringify({ ...env, v: 2 })), /version/);
  assert.throws(() => decodeMessage("not json"), /JSON/);
});

test("host rejects a guest with the wrong code", () => {
  const host = new NikaSession({ role: "host", sessionId: "s1", code: "123456", initialState: [], applyMove });
  const guest = new NikaSession({ role: "guest", sessionId: "s1", code: "000000", initialState: [], applyMove });
  assert.throws(() => host.acceptHello(guest.hello()), (e) => e.code === "session.bad_code");
  assert.equal(host.phase, "hosting");
});

test("moves alternate turns and both peers converge", () => {
  const { host, guest } = pair();
  guest.receiveMove(host.localMove({ cell: 0 }));
  host.receiveMove(guest.localMove({ cell: 4 }));
  guest.receiveMove(host.localMove({ cell: 1 }));
  assert.deepEqual(host.state, guest.state);
  assert.equal(host.state.length, 3);
  assert.equal(host.turn, "guest");
});

test("out-of-turn move is rejected locally and remotely", () => {
  const { host, guest } = pair();
  assert.throws(() => guest.localMove({ cell: 4 }), (e) => e.code === "move.out_of_turn");
  const forged = makeEnvelope({
    type: "move", sessionId: "s1", seq: 1, payload: { player: "guest", move: { cell: 4 } },
  });
  assert.throws(() => host.receiveMove(forged), (e) => e.code === "move.out_of_turn");
});

test("duplicate move is rejected without touching state", () => {
  const { host, guest } = pair();
  const env = host.localMove({ cell: 0 });
  guest.receiveMove(env);
  assert.throws(() => guest.receiveMove(env), (e) => e.code === "move.duplicate");
  assert.equal(guest.state.length, 1);
});

test("sequence gap is reported so the guest can resync from a snapshot", () => {
  const { host, guest } = pair();
  guest.receiveMove(host.localMove({ cell: 0 }));
  host.receiveMove(guest.localMove({ cell: 4 }));
  const third = host.localMove({ cell: 1 });
  const fourth = makeEnvelope({
    type: "move", sessionId: "s1", seq: 4, payload: { player: "guest", move: { cell: 5 } },
  });
  assert.throws(() => guest.receiveMove(fourth), (e) => e.code === "move.gap");
  guest.acceptSnapshot(host.snapshot());
  assert.deepEqual(guest.state, host.state);
  assert.equal(guest.nextSeq, 4);
  assert.equal(third.seq, 3);
});

test("welcome carries existing state to a late-joining guest", () => {
  const host = new NikaSession({ role: "host", sessionId: "s1", code: "123456", initialState: [{ cell: 0, player: "host" }], applyMove });
  const guest = new NikaSession({ role: "guest", sessionId: "s1", code: "123456", initialState: [], applyMove });
  guest.acceptWelcome(host.acceptHello(guest.hello()));
  assert.deepEqual(guest.state, [{ cell: 0, player: "host" }]);
  assert.equal(guest.phase, "connected");
});

test("moves before connect and after close are rejected; close is idempotent", () => {
  const guest = new NikaSession({ role: "guest", sessionId: "s1", code: "123456", initialState: [], applyMove });
  assert.throws(() => guest.localMove({ cell: 0 }), (e) => e.code === "session.invalid_state");
  const { host } = pair();
  assert.equal(host.close().type, "bye");
  assert.equal(host.close(), null);
  assert.throws(() => host.localMove({ cell: 0 }), (e) => e.code === "session.invalid_state");
});
