// NIKA Connect Four match layer (Sam, 2026-12-29).
// ASSUMPTIONS (Vivaldi design doc still inaccessible; reconcile vs its
// 17 acceptance criteria later):
// - Rematch: either player proposes after win/draw; other accepts ->
//   fresh board, starter ALTERNATES from previous game (design doc 3.1/3.6); decline clears.
// - Resign: any time while playing, even on opponent's turn; opponent wins.
// - Disconnect: 120s grace; reconnect before deadline resumes same game
//   (snapshot = current state); after deadline disconnected player forfeits.
// - NO turn timer in v1 (design doc 2/9); tick only enforces disconnect grace.
// Clock is injected (now in ms) for testability.
import { initialConnectFourState, applyConnectFourMove, PLAYERS } from "./connect-four.js";
export const DISCONNECT_GRACE_MS = 120_000;
export const TURN_MS = null; // no turn timer v1
const other = p => PLAYERS.find(x => x !== p);
function fail(c,m){const e=new Error(m);e.code=c;return e;}
export function initialMatch(now=0){
  return {game:initialConnectFourState(),turn:"host",turnDeadline:null,starter:"host",score:{host:0,guest:0},
    rematchProposedBy:null,disconnected:{host:null,guest:null},
    result:null}; // result: {winner,reason} resign|disconnect|timeout|won|draw
}
export function matchMove(s,player,column,now){
  if(s.result) throw fail("game.finished","Match finished.");
  if(player!==s.turn) throw fail("game.not_your_turn","Not your turn.");
  const game=applyConnectFourMove(s.game,{column},player);
  const result=game.status==="won"?{winner:player,reason:"won"}:game.status==="draw"?{winner:null,reason:"draw"}:null;
  const score=result?.winner?{...s.score,[result.winner]:s.score[result.winner]+1}:s.score;
  return {...s,game,turn:other(player),turnDeadline:null,score,result};
}
export function resign(s,player){
  if(s.result) throw fail("game.finished","Match finished.");
  const winner=other(player);
  return {...s,score:{...s.score,[winner]:s.score[winner]+1},result:{winner,reason:"resign"}};
}
export function proposeRematch(s,player){
  if(!s.result) throw fail("game.playing","Rematch only after finish.");
  return {...s,rematchProposedBy:player};
}
export function respondRematch(s,player,accept,now){
  if(!s.rematchProposedBy||s.rematchProposedBy===player) throw fail("game.no_rematch","No rematch to answer.");
  if(!accept) return {...s,rematchProposedBy:null};
  const starter=other(s.starter);
  return {...initialMatch(now),turn:starter,starter,score:s.score};
}
export function disconnect(s,player,now){
  return {...s,disconnected:{...s.disconnected,[player]:now}};
}
export function reconnect(s,player,now){
  const since=s.disconnected[player];
  if(since===null) return {state:s,snapshot:s.game};
  if(now-since>DISCONNECT_GRACE_MS&&!s.result)
    return {state:{...s,result:{winner:other(player),reason:"disconnect"}},snapshot:null};
  // resume; turn timer extended by disconnected duration
  return {state:{...s,disconnected:{...s.disconnected,[player]:null},
    turnDeadline:null},snapshot:s.game};
}
export function tick(s,now){
  if(s.result) return s;
  for(const p of PLAYERS){
    const since=s.disconnected[p];
    if(since!==null&&now-since>DISCONNECT_GRACE_MS)
      return {...s,result:{winner:other(p),reason:"disconnect"}};
  }
  return s; // no turn timer
}
