# Blindhour

An open-world street racing game that runs in the browser.

Port Solace is the safest city on earth. Warden, the system that runs it, sees every street, light and license plate. Once a night, at 3:00, it re-indexes itself, and for sixty minutes the city can't see. Racers call it the Blindhour. Three years ago your sister drove into it and didn't come out.

## What's in it

- A city of five districts: old-town alleys, docks, a coast road, a mountain pass and a glass downtown
- A six-chapter story with voiced calls and cutscenes, five rival bosses and one car that has never been beaten
- Sixty events of twelve types, from drag strips to touge duels
- Police with five heat levels, roadblocks, spike strips and breakers you can drop on them
- Night Rep you only keep if you make it back to a garage
- A Codex, a mechanic on the radio and a guided start, so you don't need to have played a racing game before

## Play

Use Chrome on a desktop, laptop, phone or tablet. The screen must be wider than it is tall. Chrome can install the game as an app, and it works offline once loaded.

| Action | Keyboard | Controller (Xbox names) |
| --- | --- | --- |
| Gas, brake and reverse | W S or up and down | RT, LT |
| Steer | A D or left and right | Left stick or D-pad |
| Drift | Space | A |
| Nitro | Shift | X or RB |
| Enter a garage, start an event | E or Enter | Y |
| Back on road | R | D-pad down |
| Map, Codex | M, H | View, D-pad up |
| Camera, look back | C, B | LB, right stick click |
| Pause | Esc or P | Menu |

Touch screens get on-screen controls. Keys and buttons can be remapped in Settings.

## Develop

Needs Node 26 and pnpm 10.

```sh
pnpm install
pnpm dev       # local server
pnpm check     # typecheck, lint, unit tests
pnpm e2e       # browser tests, run locally
pnpm build     # static site in dist/
```

The code is TypeScript, Three.js (WebGPU) and Preact, built with Vite and deployed as a static site. Start with [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), then [docs/DESIGN.md](docs/DESIGN.md). The backstory is in [docs/LORE.md](docs/LORE.md), which contains spoilers.

Voice lines are generated from the script with `tools/voice/generate.py`.

## License

MIT. See [LICENSE](LICENSE), and [CREDITS.md](CREDITS.md) for third-party work.
