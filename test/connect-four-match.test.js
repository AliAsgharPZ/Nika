import {test} from "node:test"; import assert from "node:assert";
import {initialMatch,matchMove,resign,proposeRematch,respondRematch,disconnect,reconnect,tick,DISCONNECT_GRACE_MS,TURN_MS} from "../src/connect-four-match.js";
function winState(){let s=initialMatch(0);const seq=[["host",0],["guest",1],["host",0],["guest",1],["host",0],["guest",1],["host",0]];
 for(const[p,c]of seq)s=matchMove(s,p,c,0);return s;}
test("rematch after win: loser starts",()=>{let s=winState();assert.equal(s.result.winner,"host");
 s=proposeRematch(s,"guest");s=respondRematch(s,"host",true,1000);
 assert.equal(s.turn,"guest");assert.equal(s.game.moveCount,0);assert.equal(s.result,null);});
test("rematch decline clears proposal",()=>{let s=proposeRematch(winState(),"host");
 s=respondRematch(s,"guest",false,0);assert.equal(s.rematchProposedBy,null);assert.ok(s.result);});
test("resign on opponent turn",()=>{let s=matchMove(initialMatch(0),"host",3,0);
 s=resign(s,"host");assert.deepEqual(s.result,{winner:"guest",reason:"resign"});
 assert.throws(()=>matchMove(s,"guest",0,0),/finished/);});
test("reconnect before 120s resumes with snapshot",()=>{let s=matchMove(initialMatch(0),"host",3,0);
 s=disconnect(s,"guest",1000);const r=reconnect(s,"guest",1000+DISCONNECT_GRACE_MS-1);
 assert.equal(r.snapshot.moveCount,1);assert.equal(r.state.result,null);});
test("reconnect after 120s forfeits; tick also forfeits",()=>{let s=disconnect(initialMatch(0),"guest",0);
 assert.equal(reconnect(s,"guest",DISCONNECT_GRACE_MS+1).state.result.reason,"disconnect");
 assert.equal(tick(s,DISCONNECT_GRACE_MS+1).result.winner,"host");});
test("turn timer expiry, reset on move, paused while disconnected",()=>{
 let s=initialMatch(0);assert.equal(tick(s,TURN_MS+1).result.reason,"timeout");
 s=matchMove(s,"host",0,TURN_MS-1);assert.equal(tick(s,TURN_MS+1).result,null);
 s=disconnect(s,"guest",TURN_MS);assert.equal(tick(s,TURN_MS+30000).result,null);});
