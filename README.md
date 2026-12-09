# Nika

**An offline-first platform for local multiplayer games.**

Nika aims to make playing together over a nearby connection simple, accessible, and independent of a permanent internet connection. It is a standalone product, separate from Kian Framework and QuickPanel.

## The problem

Local multiplayer can be unnecessarily difficult: players may need to configure network settings, understand incompatible connection methods, or rely on online accounts and remote servers even when everyone is nearby. Nika aims to reduce that friction through one coherent place to discover, launch, and join supported games.

## Product direction

- **Game discovery:** browse supported games and understand player counts, modes, and requirements.
- **Local sessions:** create, discover, join, and manage sessions on a nearby network or other supported direct connection.
- **Connection experience:** make compatible devices discoverable and explain connection status and troubleshooting clearly.
- **Player identity:** lightweight local profiles and session presence without requiring a centralized social network.
- **Game library:** install, launch, update, and organize supported games through a consistent interface.
- **Session lifecycle:** manage hosting, readiness, joining, leaving, reconnecting, and orderly shutdown.
- **Game integration:** provide documented integration points for independent game developers.

The game catalog, target operating systems, networking transports, and integration model will be selected through prototypes and compatibility testing. Nika does not promise that arbitrary existing games can automatically become multiplayer.

## Principles

1. Local-first: nearby play should not require remote infrastructure when it can work locally.
2. Low friction: joining a session should be understandable to non-technical players.
3. Privacy-conscious: collect and transmit no unnecessary player data.
4. Reliable networking: communicate discovery, connectivity, latency, and failures honestly.
5. Open ecosystem: document integration points for third-party games.
6. Honest offline behavior: distinguish fully offline features from downloads, updates, or optional online services.

## Current status

**Concept and planning.** This repository records product direction and will evolve into architecture, prototypes, implementation, and contributor documentation. Planned capabilities are not claims of shipped functionality.

## Initial roadmap

1. Define target platforms, player experience, and initial game categories.
2. Prototype local discovery and secure session establishment.
3. Define a game integration contract and a minimal reference game.
4. Build session and library experiences.
5. Validate reliability across real devices and network conditions.
6. Expand the supported game catalog and platform coverage.

## Contributing

Early contributions can help with networking research, UX, accessibility, platform feasibility, game integration design, testing strategy, and documentation. Open an issue before proposing large architectural changes.

## License

See [LICENSE](LICENSE) for applicable terms.
