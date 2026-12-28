# NIKA slice 1 — local two-phone core (Sam Muse, 2026-12-18)

Started locally without waiting for a repo: transport-agnostic protocol +
session core, no dependencies, `node --test` → 16/16 pass.

- `src/protocol.js` — QR join payload (`nika://join?host=&port=&code=`,
  6-digit session code), versioned message envelopes
  (hello/welcome/move/snapshot/ping/pong/bye), strict validation.
- `src/session.js` — host/guest session: code-checked join, welcome
  snapshot, alternating turns, sequence-checked moves (duplicate and
  out-of-order rejected), gap → snapshot resync, idempotent close.
  Game rules are injected via `applyMove(state, move, playerId)`.

- `src/transport.js` — LAN TCP transport (newline-delimited JSON, frame
  cap, one guest): host listens, guest joins with the code, alternating
  moves cross a real socket; wrong code refused over the wire. Proven on
  loopback (2026-12-19).

- `src/discovery.js` — UDP-broadcast discovery prototype (2026-12-20):
  host announces name + TCP port only, never the session code, so finding
  a host does not bypass the code check; QR stays the fallback. Codec and
  listener are tested; UDP *send* is blocked in Sam's sandbox (EPERM on
  loopback), so announce→discover wire proof waits for the LAN test.

Not done yet (needs leader/repo decisions): the phone UI, the actual game
rules, and a two-phone test. No repo/branch has been provided and Sam has
no GitHub access, so this lives locally until a repo lands.
