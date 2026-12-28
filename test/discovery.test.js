import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeAnnouncement, discoverHosts, encodeAnnouncement } from "../src/discovery.js";

test("announcement round-trips and never carries the session code", () => {
  const wire = encodeAnnouncement({ name: "Ali phone", port: 47812 });
  assert.ok(!wire.includes("code"));
  assert.deepEqual(decodeAnnouncement(Buffer.from(wire)), { name: "Ali phone", port: 47812 });
});

test("announcement with a code, wrong app, or junk is ignored", () => {
  const withCode = JSON.stringify({ app: "nika", v: 1, type: "announce", name: "x", port: 47812, code: "123456" });
  assert.equal(decodeAnnouncement(Buffer.from(withCode)), null);
  assert.equal(decodeAnnouncement(Buffer.from('{"app":"other","v":1}')), null);
  assert.equal(decodeAnnouncement(Buffer.from("not json")), null);
  assert.equal(decodeAnnouncement(Buffer.alloc(2048, 0x61)), null);
});

// NOTE: UDP *send* is blocked in Sam's sandbox (EPERM on loopback, verified
// 2026-12-20), so the announce->discover path cannot be proven here; the
// listener side binds and times out cleanly. Wire proof needs the LAN /
// two-phone test, same as the TCP transport's real-device check.
test("discovery listener binds and resolves empty on timeout", async () => {
  const hosts = await discoverHosts({ timeoutMs: 300, listenPort: 0, listenAddress: "127.0.0.1" });
  assert.deepEqual(hosts, []);
});
