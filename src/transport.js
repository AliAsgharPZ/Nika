// NIKA slice 1 — LAN TCP transport (newline-delimited JSON, no dependencies).
// Proves the two-phone path end to end on loopback: host listens, guest joins
// with the QR code, moves cross a real socket. Discovery (mDNS/NSD) and the
// phone UI stay out; the QR payload already carries host:port + code.

import net from "node:net";
import { decodeMessage, encodeMessage, makeEnvelope } from "./protocol.js";

const MAX_FRAME = 64 * 1024;

function fail(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/** Splits a byte stream into newline-delimited frames, however TCP chunks it. */
export class LineDecoder {
  #buf = "";
  push(chunk) {
    this.#buf += chunk;
    if (this.#buf.length > MAX_FRAME && !this.#buf.includes("\n")) {
      throw fail("transport.frame_too_large", `Frame exceeds ${MAX_FRAME} bytes.`);
    }
    const lines = [];
    let i;
    while ((i = this.#buf.indexOf("\n")) >= 0) {
      if (i > MAX_FRAME) throw fail("transport.frame_too_large", `Frame exceeds ${MAX_FRAME} bytes.`);
      const line = this.#buf.slice(0, i).trim();
      this.#buf = this.#buf.slice(i + 1);
      if (line) lines.push(line);
    }
    return lines;
  }
}

class TcpPeer {
  constructor(socket, session, { onRemoteMove = () => {}, onError = () => {} } = {}) {
    this.socket = socket;
    this.session = session;
    this.onRemoteMove = onRemoteMove;
    this.onError = onError;
    this.decoder = new LineDecoder();
    this.closed = false;
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      try {
        for (const line of this.decoder.push(chunk)) this.#handle(decodeMessage(line));
      } catch (err) {
        this.onError(err);
        this.close();
      }
    });
    socket.on("error", (err) => this.onError(err));
  }

  send(env) {
    if (!this.closed) this.socket.write(encodeMessage(env) + "\n");
  }

  /** Local move: session validates + applies, envelope crosses the socket. */
  sendMove(move) {
    this.send(this.session.localMove(move));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    const bye = this.session.close();
    if (bye && !this.socket.destroyed) this.socket.write(encodeMessage(bye) + "\n");
    this.socket.end();
  }

  #handle(env) {
    switch (env.type) {
      case "hello": // host side
        try {
          this.send(this.session.acceptHello(env));
        } catch (err) {
          this.send(makeEnvelope({
            type: "bye", sessionId: this.session.sessionId,
            payload: { reason: err.code ?? "session.invalid" },
          }));
          this.closed = true;
          this.socket.end();
          this.onError(err);
        }
        break;
      case "welcome":
        this.session.acceptWelcome(env);
        this.onWelcome?.();
        break;
      case "move":
        this.session.receiveMove(env);
        this.onRemoteMove(env.payload.move, env.payload.player);
        break;
      case "snapshot":
        this.session.acceptSnapshot(env);
        break;
      case "ping":
        this.send(makeEnvelope({ type: "pong", sessionId: this.session.sessionId }));
        break;
      case "bye":
        if (this.session.phase === "joining") {
          this.onJoinRefused?.(env.payload?.reason ?? "session.invalid");
        }
        this.closed = true;
        this.session.close();
        this.socket.end();
        break;
      default:
        break; // pong: liveness only
    }
  }
}

/** Host: listen for one guest. Resolves { port, peer(), close() }. */
export function hostTcp(session, opts = {}) {
  let peer = null;
  const server = net.createServer((socket) => {
    if (peer && !peer.closed) { socket.destroy(); return; } // one guest only
    peer = new TcpPeer(socket, session, opts);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 0, opts.host ?? "0.0.0.0", () => {
      resolve({
        port: server.address().port,
        peer: () => peer,
        close: () => { peer?.close(); server.close(); },
      });
    });
  });
}

/** Guest: connect, say hello with the session code, resolve once welcomed. */
export function joinTcp(session, { host, port, ...opts }) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const peer = new TcpPeer(socket, session, opts);
    const timer = setTimeout(() => reject(fail("transport.timeout", "Join timed out.")), 5000);
    peer.onWelcome = () => { clearTimeout(timer); resolve(peer); };
    peer.onJoinRefused = (reason) => {
      clearTimeout(timer);
      reject(fail(reason, `Host refused join: ${reason}`));
    };
    socket.once("error", (err) => { clearTimeout(timer); reject(err); });
    socket.once("connect", () => peer.send(session.hello()));
  });
}
