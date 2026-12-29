import { test } from "node:test";
import assert from "node:assert/strict";
import {
  initialConnectFourState,
  applyConnectFourMove,
} from "../src/connect-four.js";
// Slice-1 session core, to prove the reducer plugs into the real session.
import { NikaSession } from "../../2026-12-18-nika-slice1/src/session.js";

const play = (columns) => {
  let state = initialConnectFourState();
  columns.forEach((column, i) => {
    state = applyConnectFourMove(state, { column }, i % 2 === 0 ? "host" : "guest");
  });
  return state;
};

test("discs fall to the lowest free row and stack", () => {
  const state = play([3, 3, 0]);
  assert.equal(state.board[5][3], "host");
  assert.equal(state.board[4][3], "guest");
  assert.equal(state.board[5][0], "host");
  assert.equal(state.moveCount, 3);
  assert.deepEqual(state.lastMove, { player: "host", column: 0, row: 5 });
  assert.equal(state.status, "playing");
});

test("reducer is pure: input state is not mutated", () => {
  const before = initialConnectFourState();
  applyConnectFourMove(before, { column: 2 }, "host");
  assert.deepEqual(before, initialConnectFourState());
});

test("invalid player, column and state are rejected with codes", () => {
  const state = initialConnectFourState();
  assert.throws(() => applyConnectFourMove(state, { column: 0 }, "spectator"),
    (e) => e.code === "game.invalid_player");
  for (const column of [-1, 7, 1.5, "3", undefined]) {
    assert.throws(() => applyConnectFourMove(state, { column }, "host"),
      (e) => e.code === "game.invalid_column");
  }
  assert.throws(() => applyConnectFourMove(null, { column: 0 }, "host"),
    (e) => e.code === "game.invalid_state");
});

test("a full column is rejected", () => {
  const state = play([0, 0, 0, 0, 0, 0]); // alternating, no vertical four
  assert.equal(state.status, "playing");
  assert.throws(() => applyConnectFourMove(state, { column: 0 }, "host"),
    (e) => e.code === "game.column_full");
});

test("horizontal four wins and reports the line", () => {
  const state = play([0, 0, 1, 1, 2, 2, 3]);
  assert.equal(state.status, "won");
  assert.equal(state.winner, "host");
  assert.deepEqual(state.winningLine, [[5, 0], [5, 1], [5, 2], [5, 3]]);
});

test("vertical four wins", () => {
  const state = play([4, 0, 4, 0, 4, 0, 4]);
  assert.equal(state.status, "won");
  assert.equal(state.winner, "host");
  assert.deepEqual(state.winningLine, [[2, 4], [3, 4], [4, 4], [5, 4]]);
});

test("diagonal four wins in both directions", () => {
  // host builds 0,1,2,3 rising diagonal; guest fills underneath.
  const up = play([0, 1, 1, 2, 3, 2, 2, 3, 3, 6, 3]);
  assert.equal(up.status, "won");
  assert.equal(up.winner, "host");
  // Mirror image for the other diagonal.
  const down = play([6, 5, 5, 4, 3, 4, 4, 3, 3, 0, 3]);
  assert.equal(down.status, "won");
  assert.equal(down.winner, "host");
});

test("guest can win too", () => {
  const state = play([6, 0, 6, 1, 5, 2, 5, 3]);
  assert.equal(state.status, "won");
  assert.equal(state.winner, "guest");
});

test("no moves after the game is finished", () => {
  const state = play([0, 0, 1, 1, 2, 2, 3]);
  assert.throws(() => applyConnectFourMove(state, { column: 6 }, "guest"),
    (e) => e.code === "game.finished");
});

test("a full board with no four is a draw", () => {
  const H = "host", G = "guest";
  const state = {
    board: [
      [H, H, G, G, H, H, null],
      [G, G, H, H, G, G, H],
      [H, H, G, G, H, H, G],
      [G, G, H, H, G, G, H],
      [H, H, G, G, H, H, G],
      [G, G, H, H, G, G, H],
    ],
    status: "playing", winner: null, winningLine: null, moveCount: 41, lastMove: null,
  };
  const done = applyConnectFourMove(state, { column: 6 }, G);
  assert.equal(done.status, "draw");
  assert.equal(done.winner, null);
  assert.equal(done.moveCount, 42);
});

test("plugs into the slice-1 session: both peers converge on a win", () => {
  const make = (role) => new NikaSession({
    role, sessionId: "nika-c4", code: "123456",
    initialState: initialConnectFourState(), applyMove: applyConnectFourMove,
  });
  const host = make("host");
  const guest = make("guest");
  guest.acceptWelcome(host.acceptHello(guest.hello()));

  const moves = [4, 0, 4, 0, 4, 0, 4]; // host vertical four in column 4
  moves.forEach((column, i) => {
    const [from, to] = i % 2 === 0 ? [host, guest] : [guest, host];
    to.receiveMove(from.localMove({ column }));
  });

  assert.deepEqual(host.state, guest.state);
  assert.equal(host.state.status, "won");
  assert.equal(host.state.winner, "host");
  // Turn flipped to guest, but the finished game rejects any further move
  // and the rejection leaves session state untouched.
  assert.throws(() => guest.localMove({ column: 1 }), (e) => e.code === "game.finished");
  assert.equal(guest.state.moveCount, 7);
});

test("snapshot resync carries a mid-game board", () => {
  const make = (role) => new NikaSession({
    role, sessionId: "nika-c4", code: "123456",
    initialState: initialConnectFourState(), applyMove: applyConnectFourMove,
  });
  const host = make("host");
  const guest = make("guest");
  guest.acceptWelcome(host.acceptHello(guest.hello()));
  guest.receiveMove(host.localMove({ column: 3 }));
  host.receiveMove(guest.localMove({ column: 3 }));
  guest.acceptSnapshot(host.snapshot());
  assert.deepEqual(guest.state, host.state);
  assert.equal(guest.state.board[4][3], "guest");
});
