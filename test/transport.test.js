import { test } from "node:test";
import assert from "node:assert/strict";
import { NikaSession } from "../src/session.js";
import { LineDecoder, hostTcp, joinTcp } from "../src/transport.js";

const applyMove = (state, move) => ({ moves: [...(state?.moves ?? []), move] });
const mk = (role, code = "123456") =>
  new NikaSession({ role, sessionId: "s1", code, initialState: { moves: [] }, applyMove });
const waitFor = async (fn) => {
  for (let i = 0; i < 100 && !fn(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(fn(), "condition not met in time");
};

test("line decoder survives fragmented and coalesced frames", () => {
  const d = new LineDecoder();
  assert.deepEqual(d.push('{"a":'), []);
  assert.deepEqual(d.push('1}\n{"b":2}\n{"c"'), ['{"a":1}', '{"b":2}']);
  assert.deepEqual(d.push(":3}\n"), ['{"c":3}']);
});

test("two peers play alternating moves over a real TCP socket", async () => {
  const host = mk("host");
  const guest = mk("guest");
  const server = await hostTcp(host, { host: "127.0.0.1" });
  try {
    const guestPeer = await joinTcp(guest, { host: "127.0.0.1", port: server.port });
    assert.equal(guest.phase, "connected");
    assert.equal(host.phase, "connected");

    server.peer().sendMove("X@0");
    await waitFor(() => guest.state.moves.length === 1);
    guestPeer.sendMove("O@4");
    await waitFor(() => host.state.moves.length === 2);
    server.peer().sendMove("X@8");
    await waitFor(() => guest.state.moves.length === 3);

    assert.deepEqual(host.state.moves, ["X@0", "O@4", "X@8"]);
    assert.deepEqual(guest.state, host.state);
    assert.equal(host.nextSeq, guest.nextSeq);
    guestPeer.close();
  } finally {
    server.close();
  }
});

test("guest with the wrong code is refused over the socket", async () => {
  const host = mk("host", "123456");
  const guest = mk("guest", "999999");
  const server = await hostTcp(host, { host: "127.0.0.1" });
  try {
    await assert.rejects(
      joinTcp(guest, { host: "127.0.0.1", port: server.port }),
      (err) => err.code === "session.bad_code",
    );
    assert.equal(host.phase, "hosting"); // still waiting for a real guest
  } finally {
    server.close();
  }
});
