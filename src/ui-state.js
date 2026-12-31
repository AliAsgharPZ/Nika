// NIKA phone UI state (Sam, 2026-12-31) — pure screen-flow logic.
// Screens per design: splash/home/create/join/lobby/game/result/howto.
// DEMO MODE ONLY: same-device, both players tapped on one phone.
// No network is performed here; host/guest transport wiring is a later
// step (see docs/two-phone-test.md). Errors are stable codes, never thrown
// for ordinary user mistakes, so the UI can show them inline.
import { initialMatch, matchMove, resign, proposeRematch, respondRematch } from "./connect-four-match.js";

export const SCREENS = Object.freeze(["splash", "home", "create", "join", "lobby", "game", "result", "howto"]);
export const DEMO_NOTICE = "Demo mode: same device, both players. No network connection.";

export function initialUi() {
  return {
    screen: "splash",
    role: null, // "host" | "guest" (demo: who created/joined first)
    name: "",
    joinCode: "",
    error: null,
    ready: { host: false, guest: false },
    match: null,
    resignConfirm: false,
    demo: true,
  };
}

const cleanName = (n) => String(n ?? "").trim().slice(0, 20);
const validName = (n) => cleanName(n).length > 0 && !/[\u0000-\u001f\u007f]/.test(cleanName(n));
export const validJoinCode = (c) => /^[0-9]{6}$/.test(String(c ?? "").trim());

function fail(ui, error) { return { ...ui, error }; }

/** Pure reducer: (ui, action) -> new ui. action.type drives the flow. */
export function uiReduce(ui, action, now = 0) {
  switch (action?.type) {
    case "splash_done":
      return ui.screen === "splash" ? { ...ui, screen: "home", error: null } : ui;
    case "open_create":
      return { ...ui, screen: "create", error: null };
    case "open_join":
      return { ...ui, screen: "join", error: null };
    case "open_howto":
      return { ...ui, screen: "howto", error: null, returnTo: ui.screen === "howto" ? ui.returnTo : ui.screen };
    case "back":
      if (ui.screen === "howto") return { ...ui, screen: ui.returnTo ?? "home", error: null };
      if (["create", "join", "lobby"].includes(ui.screen)) return { ...initialUi(), screen: "home", name: ui.name };
      return ui;
    case "create": {
      if (!validName(action.name)) return fail(ui, "ui.name_required");
      if (!validJoinCode(action.code)) return fail(ui, "ui.code_invalid");
      return { ...ui, screen: "lobby", role: "host", name: cleanName(action.name),
        joinCode: String(action.code).trim(), error: null, ready: { host: false, guest: false } };
    }
    case "join": {
      if (!validName(action.name)) return fail(ui, "ui.name_required");
      if (!validJoinCode(action.code)) return fail(ui, "ui.code_invalid");
      return { ...ui, screen: "lobby", role: "guest", name: cleanName(action.name),
        joinCode: String(action.code).trim(), error: null, ready: { host: false, guest: false } };
    }
    case "ready": {
      if (ui.screen !== "lobby" || !["host", "guest"].includes(action.player)) return ui;
      const ready = { ...ui.ready, [action.player]: true };
      if (ready.host && ready.guest)
        return { ...ui, ready, screen: "game", match: initialMatch(now), resignConfirm: false, error: null };
      return { ...ui, ready, error: null };
    }
    case "move": {
      if (ui.screen !== "game" || !ui.match) return ui;
      try {
        const match = matchMove(ui.match, ui.match.turn, action.column, now);
        return { ...ui, match, error: null, screen: match.result ? "result" : "game" };
      } catch (e) { return fail(ui, e.code ?? "game.invalid"); }
    }
    case "resign_ask":
      return ui.screen === "game" ? { ...ui, resignConfirm: true } : ui;
    case "resign_cancel":
      return { ...ui, resignConfirm: false };
    case "resign": {
      if (ui.screen !== "game" || !ui.match || !ui.resignConfirm) return ui;
      const match = resign(ui.match, ui.match.turn);
      return { ...ui, match, resignConfirm: false, screen: "result", error: null };
    }
    case "rematch_propose": {
      if (ui.screen !== "result" || !ui.match) return ui;
      try { return { ...ui, match: proposeRematch(ui.match, action.player ?? "host"), error: null }; }
      catch (e) { return fail(ui, e.code ?? "game.no_rematch"); }
    }
    case "rematch_respond": {
      if (ui.screen !== "result" || !ui.match) return ui;
      const other = ui.match.rematchProposedBy === "host" ? "guest" : "host";
      try {
        const match = respondRematch(ui.match, other, Boolean(action.accept), now);
        return { ...ui, match, error: null, screen: action.accept ? "game" : "result" };
      } catch (e) { return fail(ui, e.code ?? "game.no_rematch"); }
    }
    case "home":
      return { ...initialUi(), screen: "home", name: ui.name };
    default:
      return ui;
  }
}

/** Flat 42-cell view model, row-major top-to-bottom (design board order). */
export function boardCells(ui) {
  const board = ui.match?.game?.board;
  const win = new Set((ui.match?.game?.winningLine ?? []).map(([r, c]) => `${r},${c}`));
  const cells = [];
  for (let r = 0; r < 6; r++) for (let c = 0; c < 7; c++)
    cells.push({ row: r, column: c, player: board?.[r]?.[c] ?? null, winning: win.has(`${r},${c}`) });
  return cells;
}

export function statusText(ui) {
  if (ui.screen === "lobby") return ui.ready.host && ui.ready.guest ? "Starting…" : "Waiting for both players to be ready";
  if (!ui.match) return "";
  const { result, turn, score } = ui.match;
  if (result?.reason === "draw") return "Draw";
  if (result) return `${result.winner === "host" ? "Host" : "Guest"} wins (${result.reason})`;
  return `${turn === "host" ? "Host" : "Guest"} to move · score ${score.host}–${score.guest}`;
}
