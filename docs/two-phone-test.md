# NIKA two-phone test runbook (prepared 2026-12-31, Sam)

Status: **preparation only.** No real two-phone, LAN, or UDP test has been
run from Sam's sandbox (UDP send was EPERM-blocked there). The static UI in
`ui/index.html` is a same-device demo; it performs no networking.

## Run the demo UI (one device)
From the repo root: `python3 -m http.server 8000`, open
`http://<host>:8000/ui/` on a phone browser on the same network, or
`http://localhost:8000/ui/` locally. The amber banner must read
"Demo mode: same device, both players. No network connection."

## Preconditions for the real two-phone test (once transport is wired)
- [ ] Two physical phones (record model + OS version for each).
- [ ] Same Wi-Fi/LAN, no AP/client isolation; record SSID band (2.4/5 GHz).
- [ ] Both on the same build/commit; record the commit hash.
- [ ] Host shows a QR + 6-digit code; guest can join by QR and by code.
- [ ] A third device or screen recording to capture both screens + timing.

## Test script (record pass/fail + evidence for each)
1. **Create/join happy path** — host creates, guest joins by code; both
   reach Lobby; names/roles correct on both phones.
2. **Join errors** — wrong code, expired code, empty/overlong name,
   second guest while full: stable error shown, no crash, can retry.
3. **Ready/start** — game starts only after both ready; starter is as
   agreed (random first game), host red / guest yellow on both screens.
4. **Moves** — alternate drops in all 7 columns; gravity correct; full
   column rejected; out-of-turn tap rejected; boards identical on both
   phones after every move (compare screenshot/hash).
5. **Win/draw** — horizontal, vertical, both diagonals, 5-in-a-row
   (all winning cells highlighted), last-cell win beats draw, full-board
   draw. Result screen + score identical on both phones.
6. **Resign** — resign needs the confirm step; cancel keeps playing;
   confirm ends game, opponent credited, score increments once.
7. **Rematch** — propose/accept: fresh board, starter alternates, score
   kept. Propose/decline: stays on Result, can propose again.
8. **Disconnect <120 s** — airplane-mode the guest mid-game, restore
   within grace: reconnect resumes identical board/turn, no lost move.
9. **Disconnect >120 s** — stay offline past grace: host wins by
   disconnect_timeout (or closes with no result per design); late
   reconnect does not resurrect the finished game.
10. **Duplicate/stale messages** — replay a move (same moveId) and an old
    stateVersion: deduped/rejected, board unchanged (MoveGate).
11. **Snapshot resync** — force a state gap/hash mismatch: guest requests
    snapshot and converges to host state (stateVersion + hash verify).
12. **Ping/unstable** — throttle/block traffic: unstable indicator after
    ~6 s without pong (2 s ping), moves blocked while disconnected.
13. **Resume token** — kill and relaunch guest app mid-game: resume with
    token works; wrong/expired token rejected; only hash stored host-side.
14. **Persistence** — kill both apps after a finished game: score/history
    state as designed on relaunch (currently NOT implemented — record gap).
15. **UDP discovery** — host announced on LAN without exposing the join
    code; guest discovers it; QR/manual code still works as fallback.
16. **Leave/abandon** — leave from Lobby and from Game: peer informed,
    no stuck session, can create/join a new game immediately.
17. **Soak** — 10 consecutive rematches + 1 full draw game: no desync,
    score arithmetic correct, no memory/battery anomaly noted.

## Acceptance mapping
Steps 1–3 cover join/lobby criteria; 4–7 gameplay/result/rematch;
8–13 disconnect/resume/protocol robustness; 14 persistence;
15 discovery; 16–17 lifecycle/soak. Any step that cannot run because a
feature is unwired is recorded as **blocked**, never as passed.

## Evidence to return
Commit hash, device/OS pair, per-step pass/fail/blocked, screenshots or
recordings of both phones for steps 4, 5, 8, 9, and the exact error text
for every failure. Do not claim two-phone/UDP success from the demo UI.
