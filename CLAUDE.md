# Blindhour

Open-world street racing game for the browser. Three.js WebGPU (TSL), TypeScript, Preact, Vite, pnpm.

Read `docs/ARCHITECTURE.md` before touching code, `docs/DESIGN.md` before touching mechanics or story.

## How we work

- Delegate implementation to subagents on **Sonnet, high effort**. The main session plans, reviews and integrates. Give each agent a narrow brief and disjoint files, and have it report in under 200 words.
- Explore with `rg`, `ast-grep`, `jq`, `yq` and the TS language server before reading whole files.
- Use the installed game-dev skills (`game-loop`, `game-feel`, `game-visuals`, `physics-tuning`, `audio-design`, `web-game-playtest`, ...). Don't re-derive what they cover.
- Commit small, push often. Author every commit as `k-electron <7101641+k-electron@users.noreply.github.com>`. Never expose another email.

## Tests and CI

- Pragmatic tests only: behaviour that would hurt a player if it broke. No change detectors, snapshots of constants or tests of the framework.
- Heavy testing (e2e, playthroughs, screenshots) runs **locally**. GitHub CI only does typecheck, lint, unit and OSV. Render builds only on `main` when shipped files change.
- Node 26 (`.node-version`). In this container it lives in `/opt/node26/bin`; put it first on PATH.
- `pnpm check` before every push. `pnpm e2e` before a release.
- Headless Chrome here has software WebGPU only, and needs the launch args in `playwright.config.ts` or the device is lost. It proves correctness, never frame rate. Don't claim fps numbers from it.

## Product rules

- Chrome only, desktop and touch, installable PWA. Aspect ratio must stay above 1: otherwise pause and ask to widen the window (desktop) or rotate the phone.
- A player who has never seen a racing game must always know what to do next. Keep mechanics simple.
- No real car brands, logos, song names or characters from other games.
- Assets must be CC0/CC-BY/MIT or made here, and listed in `CREDITS.md`.

## Gotchas

- World axes and the steering sign are defined at the top of `src/contracts/world.ts`. Most driving bugs have been sign errors against it.
- `src/sim`, `src/world` and `src/content` must run in plain node: no three.js, DOM or `Math.random`.
