// NIKA first game — Connect Four core (DRAFT, 2026-12-28 evening).
//
// Prepared while Vivaldi's design doc (NIKA-first-game-design.md) is still
// not openable from Sam's side, so the acked implementation task does not
// sit idle. This is only the standard, design-independent game core:
// 7x6 board, gravity, four-in-a-row in every direction, draw on a full
// board. It plugs into the slice-1 session as its `applyMove` reducer.
//
// NOT yet checked against the design doc's 17 acceptance criteria, and
// deliberately silent on everything the doc must decide: who starts a
// rematch, disconnect/reconnect flow (leader summary: 120s), resign,
// timers, and all UI. Reconcile against the doc before pushing anywhere.

export const COLUMNS = 7;
export const ROWS = 6;
export const PLAYERS = ["host", "guest"];

function fail(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

export function initialConnectFourState() {
  return {
    board: Array.from({ length: ROWS }, () => Array(COLUMNS).fill(null)),
    status: "playing", // playing | won | draw
    winner: null,
    winningLine: null, // [[row, column], ...] top row is row 0
    moveCount: 0,
    lastMove: null, // { player, column, row }
  };
}

const DIRECTIONS = [
  [0, 1], // horizontal
  [1, 0], // vertical
  [1, 1], // diagonal down-right
  [1, -1], // diagonal down-left
];

function winningLineThrough(board, row, column, player) {
  for (const [dr, dc] of DIRECTIONS) {
    const line = [[row, column]];
    for (const sign of [1, -1]) {
      let r = row + dr * sign;
      let c = column + dc * sign;
      while (r >= 0 && r < ROWS && c >= 0 && c < COLUMNS && board[r][c] === player) {
        if (sign === 1) line.push([r, c]);
        else line.unshift([r, c]);
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (line.length >= 4) return line.slice(0, 4);
  }
  return null;
}

/**
 * Slice-1 session reducer signature: (state, move, playerId) -> newState.
 * move is { column: 0..6 }. Pure: the input state is never mutated, and a
 * rejected move throws with a stable `code` and leaves state untouched.
 */
export function applyConnectFourMove(state, move, player) {
  if (!PLAYERS.includes(player)) {
    throw fail("game.invalid_player", `Unknown player: ${player}.`);
  }
  if (!state || !Array.isArray(state.board) || state.board.length !== ROWS) {
    throw fail("game.invalid_state", "State is not a Connect Four state.");
  }
  if (state.status !== "playing") {
    throw fail("game.finished", `Game is already ${state.status}.`);
  }
  const column = move?.column;
  if (!Number.isInteger(column) || column < 0 || column >= COLUMNS) {
    throw fail("game.invalid_column", `Column must be an integer 0..${COLUMNS - 1}.`);
  }

  const board = state.board.map((row) => [...row]);
  let row = ROWS - 1;
  while (row >= 0 && board[row][column] !== null) row -= 1;
  if (row < 0) throw fail("game.column_full", `Column ${column} is full.`);
  board[row][column] = player;

  const line = winningLineThrough(board, row, column, player);
  const moveCount = state.moveCount + 1;
  const status = line ? "won" : moveCount === ROWS * COLUMNS ? "draw" : "playing";

  return {
    board,
    status,
    winner: line ? player : null,
    winningLine: line,
    moveCount,
    lastMove: { player, column, row },
  };
}
