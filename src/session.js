// NIKA slice 1 — two-peer session core.
// One phone hosts on the LAN, the other joins by QR (host:port + 6-digit code).
// The host is authoritative for move order: moves carry a sequence number,
// duplicates and out-of-order moves are rejected, and a guest that detects a
// gap asks for a snapshot instead of guessing. Game rules stay outside: the
// caller supplies `applyMove(state, move, playerId) -> newState`.

import { makeEnvelope, validateEnvelope } from "./protocol.js";

function fail(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export class NikaSession {
  /**
   * role: "host" | "guest". Host creates the session and the join code;
   * guest joins with the code from the QR payload.
   */
  constructor({ role, sessionId, code, initialState = null, applyMove }) {
    if (role !== "host" && role !== "guest") throw fail("session.invalid", "role must be host or guest.");
    if (typeof applyMove !== "function") throw fail("session.invalid", "applyMove is required.");
    this.role = role;
    this.sessionId = sessionId;
    this.code = code;
    this.state = clone(initialState);
    this.applyMove = applyMove;
    this.phase = role === "host" ? "hosting" : "idle"; // idle|hosting|joining|connected|closed
    this.nextSeq = 1; // seq of the next move this peer will accept/send
    this.turn = "host"; // host moves first; flips after every accepted move
    this.moveLog = [];
  }

  /** Guest: build the hello to send to the host. */
  hello() {
    if (this.role !== "guest" || this.phase !== "idle") {
      throw fail("session.invalid_state", "Only an idle guest can say hello.");
    }
    this.phase = "joining";
    return makeEnvelope({
      type: "hello",
      sessionId: this.sessionId,
      payload: { code: this.code },
    });
  }

  /** Host: accept a hello with the right code; returns the welcome snapshot. */
  acceptHello(env) {
    validateEnvelope(env);
    if (this.role !== "host" || this.phase !== "hosting") {
      throw fail("session.invalid_state", "Host is not waiting for a guest.");
    }
    if (env.type !== "hello" || env.sessionId !== this.sessionId) {
      throw fail("session.invalid", "Expected hello for this session.");
    }
    if (env.payload?.code !== this.code) {
      throw fail("session.bad_code", "Session code does not match.");
    }
    this.phase = "connected";
    return this.snapshot("welcome");
  }

  /** Guest: consume the host's welcome and become connected. */
  acceptWelcome(env) {
    validateEnvelope(env);
    if (this.role !== "guest" || this.phase !== "joining") {
      throw fail("session.invalid_state", "Guest is not joining.");
    }
    if (env.type !== "welcome" || env.sessionId !== this.sessionId) {
      throw fail("session.invalid", "Expected welcome for this session.");
    }
    this.#applySnapshot(env.payload);
    this.phase = "connected";
  }

  snapshot(type = "snapshot") {
    return makeEnvelope({
      type,
      sessionId: this.sessionId,
      seq: this.nextSeq - 1,
      payload: {
        state: clone(this.state),
        nextSeq: this.nextSeq,
        turn: this.turn,
        moveLog: clone(this.moveLog),
      },
    });
  }

  /** Guest resync: replace local state with the host's snapshot. */
  acceptSnapshot(env) {
    validateEnvelope(env);
    if (this.role !== "guest" || !["joining", "connected"].includes(this.phase)) {
      throw fail("session.invalid_state", "Only a joining or connected guest can accept a snapshot.");
    }
    if (env.type !== "snapshot" || env.sessionId !== this.sessionId) {
      throw fail("session.invalid", "Expected snapshot for this session.");
    }
    this.#applySnapshot(env.payload);
    if (this.phase === "joining") this.phase = "connected";
  }

  #applySnapshot(payload) {
    this.state = clone(payload.state);
    this.nextSeq = payload.nextSeq;
    this.turn = payload.turn;
    this.moveLog = clone(payload.moveLog);
  }

  /** Local player's move: validate turn, apply, return envelope to send. */
  localMove(move) {
    this.#requireConnected();
    if (this.turn !== this.role) throw fail("move.out_of_turn", `It is ${this.turn}'s turn.`);
    const env = makeEnvelope({
      type: "move",
      sessionId: this.sessionId,
      seq: this.nextSeq,
      payload: { player: this.role, move: clone(move) },
    });
    this.#commit(env);
    return env;
  }

  /** Remote peer's move envelope: sequence-checked before it touches state. */
  receiveMove(env) {
    validateEnvelope(env);
    this.#requireConnected();
    if (env.type !== "move" || env.sessionId !== this.sessionId) {
      throw fail("session.invalid", "Expected move for this session.");
    }
    const remote = this.role === "host" ? "guest" : "host";
    if (env.payload?.player !== remote) {
      throw fail("move.forged_player", `Remote move must be from ${remote}.`);
    }
    if (env.seq < this.nextSeq) throw fail("move.duplicate", `Move ${env.seq} already applied.`);
    if (env.seq > this.nextSeq) {
      throw fail("move.gap", `Expected move ${this.nextSeq}, got ${env.seq}; request a snapshot.`);
    }
    if (env.payload?.player !== this.turn) {
      throw fail("move.out_of_turn", `It is ${this.turn}'s turn.`);
    }
    this.#commit(env);
  }

  #commit(env) {
    this.state = this.applyMove(clone(this.state), clone(env.payload.move), env.payload.player);
    this.moveLog.push({ seq: env.seq, player: env.payload.player, move: clone(env.payload.move) });
    this.nextSeq += 1;
    this.turn = this.turn === "host" ? "guest" : "host";
  }

  ping() {
    this.#requireConnected();
    return makeEnvelope({ type: "ping", sessionId: this.sessionId });
  }

  close() {
    const was = this.phase;
    this.phase = "closed";
    return was === "closed"
      ? null
      : makeEnvelope({ type: "bye", sessionId: this.sessionId });
  }

  #requireConnected() {
    if (this.phase !== "connected") {
      throw fail("session.invalid_state", `Session is ${this.phase}, not connected.`);
    }
  }
}
