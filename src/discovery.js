// NIKA — LAN discovery prototype (UDP broadcast, no dependencies).
//
// Design point: the announcement carries host name + TCP port only, never
// the 6-digit session code. A guest can *find* a host on the LAN, but still
// needs the code from the host's screen (or the QR payload) to join — so
// discovery does not weaken the code check in session.js. QR join stays the
// fallback when broadcast is blocked (AP isolation, different subnets).

import dgram from "node:dgram";
import { PROTOCOL_VERSION } from "./protocol.js";

export const DISCOVERY_PORT = 47811;
const MAX_DATAGRAM = 1024;

function fail(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/** Announcement datagram. Deliberately no session code — see header. */
export function encodeAnnouncement({ name, port }) {
  if (typeof name !== "string" || name.length === 0 || name.length > 64) {
    throw fail("discovery.invalid", "Host name must be 1..64 characters.");
  }
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw fail("discovery.invalid", "Port must be an integer in 1024..65535.");
  }
  return JSON.stringify({ app: "nika", v: PROTOCOL_VERSION, type: "announce", name, port });
}

/** Returns { name, port } or null for anything that is not a NIKA announcement. */
export function decodeAnnouncement(buf) {
  if (buf.length > MAX_DATAGRAM) return null;
  let msg;
  try {
    msg = JSON.parse(buf.toString("utf8"));
  } catch {
    return null;
  }
  if (msg?.app !== "nika" || msg.v !== PROTOCOL_VERSION || msg.type !== "announce") return null;
  if (typeof msg.name !== "string" || msg.name.length === 0 || msg.name.length > 64) return null;
  if (!Number.isInteger(msg.port) || msg.port < 1024 || msg.port > 65535) return null;
  // A code in an announcement is a protocol violation, not a convenience:
  // accepting it would let anyone on the LAN join without seeing the host.
  if ("code" in msg) return null;
  return { name: msg.name, port: msg.port };
}

/**
 * Host side: broadcast the announcement every intervalMs until close().
 * targetAddress/targetPort are injectable so tests can use loopback unicast
 * instead of a real broadcast.
 */
export function announceHost({ name, port, intervalMs = 1000, targetAddress = "255.255.255.255", targetPort = DISCOVERY_PORT, onError = () => {} }) {
  const payload = Buffer.from(encodeAnnouncement({ name, port }));
  const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
  let timer = null;
  let closed = false;
  const send = () => { if (!closed) socket.send(payload, targetPort, targetAddress, (err) => { if (err) onError(err); }); };
  socket.bind(0, () => {
    socket.setBroadcast(true);
    send();
    timer = setInterval(send, intervalMs);
    timer.unref?.();
  });
  return {
    close() {
      closed = true;
      if (timer) clearInterval(timer);
      socket.close();
    },
  };
}

/**
 * Guest side: listen for announcements for timeoutMs, resolve the deduped
 * list [{ name, host, port }] (host = sender address). Junk datagrams and
 * other apps' broadcasts are ignored, not errors.
 */
export function discoverHosts({ timeoutMs = 3000, listenPort = DISCOVERY_PORT, listenAddress = "0.0.0.0" } = {}) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
    const found = new Map();
    const finish = () => {
      socket.close();
      resolve([...found.values()]);
    };
    const timer = setTimeout(finish, timeoutMs);
    socket.once("error", (err) => { clearTimeout(timer); reject(err); });
    socket.on("message", (buf, rinfo) => {
      const ann = decodeAnnouncement(buf);
      if (!ann) return;
      found.set(`${rinfo.address}:${ann.port}`, { name: ann.name, host: rinfo.address, port: ann.port });
    });
    socket.bind(listenPort, listenAddress);
  });
}
