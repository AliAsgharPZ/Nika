// NIKA Connect Four match layer (Sam, 2026-12-29).
// ASSUMPTIONS (Vivaldi design doc still inaccessible; reconcile vs its
// 17 acceptance criteria later):
// - Rematch: either player proposes after win/draw; other accepts ->
//   fresh board, LOSER starts (after draw, guest starts); decline clears.
// - Resign: any time while playing, even on opponent's turn; opponent wins.
// - Disconnect: 120s grace; reconnect before deadline resumes same game
//   (snapshot = current state); after deadline disconnected player forfeits.
// - Turn timer: 60s per turn (assumption); expiry forfeits the turn player;
//   valid move resets; timer pauses while a player is disconnected.
// Clock is injected (now in ms) for testability.
import { initialConnectFourState, applyConnectFourMove, PLAYERS } from "./connect-four.js";
export const DISCONNECT_GRACE_MS = 120_000;
export const TURN_MS = 60_000;
const other = p => PLAYERS.find(x => x !== p);
function fail(c,m){const e=new Error(m);e.code=c;return e;}
export function initialMatch(now=0){
  return {game:initialConnectFourState(),turn:"host",turnDeadline:now+TURN_MS,
    rematchProposedBy:null,disconnected:{host:null,guest:null},
    result:null}; // result: {winner,reason} resign|disconnect|timeout|won|draw
}
export function matchMove(s,player,column,now){
  if(s.result) throw fail("game.finished","Match finished.");
  if(player!==s.turn) throw fail("game.not_your_turn","Not your turn.");
  const game=applyConnectFourMove(s.game,{column},player);
  const result=game.status==="won"?{winner:player,reason:"won"}:game.status==="draw"?{winner:null,reason:"draw"}:null;
  return {...s,game,turn:other(player),turnDeadline:now+TURN_MS,result};
}
export function resign(s,player){
  if(s.result) throw fail("game.finished","Match finished.");
  return {...s,result:{winner:other(player),reason:"resign"}};
}
export function proposeRematch(s,player){
  if(!s.result) throw fail("game.playing","Rematch only after finish.");
  return {...s,rematchProposedBy:player};
}
export function respondRematch(s,player,accept,now){
  if(!s.rematchProposedBy||s.rematchProposedBy===player) throw fail("game.no_rematch","No rematch to answer.");
  if(!accept) return {...s,rematchProposedBy:null};
  const starter=s.result.winner?other(s.result.winner):"guest";
  return {...initialMatch(now),turn:starter};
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
    turnDeadline:s.turnDeadline+(now-since)},snapshot:s.game};
}
export function tick(s,now){
  if(s.result) return s;
  for(const p of PLAYERS){
    const since=s.disconnected[p];
    if(since!==null&&now-since>DISCONNECT_GRACE_MS)
      return {...s,result:{winner:other(p),reason:"disconnect"}};
  }
  const anyDisconnected=PLAYERS.some(p=>s.disconnected[p]!==null);
  if(!anyDisconnected&&now>s.turnDeadline)
    return {...s,result:{winner:other(s.turn),reason:"timeout"}};
  return s;
}
