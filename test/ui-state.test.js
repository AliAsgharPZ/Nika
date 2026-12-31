import { test } from "node:test";
import assert from "node:assert/strict";
import { initialUi, uiReduce, boardCells, statusText, validJoinCode, DEMO_NOTICE } from "../src/ui-state.js";

const toLobby = () => {
  let ui = uiReduce(initialUi(), { type: "splash_done" });
  ui = uiReduce(ui, { type: "open_create" });
  return uiReduce(ui, { type: "create", name: "Sam", code: "123456" });
};
const toGame = () => {
  let ui = toLobby();
  ui = uiReduce(ui, { type: "ready", player: "host" });
  return uiReduce(ui, { type: "ready", player: "guest" });
};

test("splash -> home -> create -> lobby with code", () => {
  const ui = toLobby();
  assert.equal(ui.screen, "lobby"); assert.equal(ui.role, "host"); assert.equal(ui.joinCode, "123456");
  assert.match(DEMO_NOTICE, /same device/);
});
test("join validates name and 6-digit code", () => {
  let ui = uiReduce(uiReduce(initialUi(), { type: "splash_done" }), { type: "open_join" });
  assert.equal(uiReduce(ui, { type: "join", name: "", code: "123456" }).error, "ui.name_required");
  assert.equal(uiReduce(ui, { type: "join", name: "A", code: "12345" }).error, "ui.code_invalid");
  assert.equal(validJoinCode("000000"), true); assert.equal(validJoinCode("12345a"), false);
  ui = uiReduce(ui, { type: "join", name: " Guest ", code: "654321" });
  assert.equal(ui.screen, "lobby"); assert.equal(ui.role, "guest"); assert.equal(ui.name, "Guest");
});
test("game starts only when both ready", () => {
  let ui = uiReduce(toLobby(), { type: "ready", player: "host" });
  assert.equal(ui.screen, "lobby"); assert.match(statusText(ui), /Waiting/);
  ui = uiReduce(ui, { type: "ready", player: "guest" });
  assert.equal(ui.screen, "game"); assert.equal(boardCells(ui).length, 42);
  assert.match(statusText(ui), /Host to move/);
});
test("demo moves alternate, gravity applies, full column errors inline", () => {
  let ui = toGame();
  for (let i = 0; i < 6; i++) ui = uiReduce(ui, { type: "move", column: 0 });
  const cells = boardCells(ui).filter(c => c.column === 0);
  assert.deepEqual(cells.map(c => c.player), ["guest","host","guest","host","guest","host"]);
  const bad = uiReduce(ui, { type: "move", column: 0 });
  assert.equal(bad.error, "game.column_full"); assert.equal(bad.screen, "game");
  assert.equal(uiReduce(ui, { type: "move", column: 7 }).error, "game.invalid_column");
});
test("win reaches result, score increments, rematch alternates starter", () => {
  let ui = toGame();
  for (const c of [0,1,0,1,0,1,0]) ui = uiReduce(ui, { type: "move", column: c });
  assert.equal(ui.screen, "result"); assert.equal(ui.match.result.winner, "host");
  assert.equal(ui.match.score.host, 1);
  assert.equal(boardCells(ui).filter(c => c.winning).length, 4);
  ui = uiReduce(ui, { type: "rematch_propose", player: "guest" });
  ui = uiReduce(ui, { type: "rematch_respond", accept: true });
  assert.equal(ui.screen, "game"); assert.equal(ui.match.turn, "guest"); assert.equal(ui.match.score.host, 1);
});
test("rematch decline stays on result", () => {
  let ui = toGame();
  for (const c of [0,1,0,1,0,1,0]) ui = uiReduce(ui, { type: "move", column: c });
  ui = uiReduce(ui, { type: "rematch_propose", player: "host" });
  ui = uiReduce(ui, { type: "rematch_respond", accept: false });
  assert.equal(ui.screen, "result"); assert.equal(ui.match.rematchProposedBy, null);
});
test("resign needs confirm step", () => {
  let ui = toGame();
  ui = uiReduce(ui, { type: "resign" }); assert.equal(ui.screen, "game");
  ui = uiReduce(ui, { type: "resign_ask" }); assert.equal(ui.resignConfirm, true);
  ui = uiReduce(ui, { type: "resign_cancel" }); assert.equal(ui.resignConfirm, false);
  ui = uiReduce(uiReduce(ui, { type: "resign_ask" }), { type: "resign" });
  assert.equal(ui.screen, "result"); assert.equal(ui.match.result.reason, "resign");
  assert.equal(ui.match.score.guest, 1);
});
test("howto returns, back/home reset flow", () => {
  let ui = uiReduce(toGame(), { type: "open_howto" });
  assert.equal(ui.screen, "howto");
  ui = uiReduce(ui, { type: "back" }); assert.equal(ui.screen, "game");
  ui = uiReduce(ui, { type: "home" }); assert.equal(ui.screen, "home"); assert.equal(ui.match, null);
});
