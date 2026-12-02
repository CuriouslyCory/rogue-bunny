# Dust Bunny: Gone Rogue

A room-by-room three.js roguelite: a dust bunny grows by absorbing debris and fights HOMEBASE, a rogue smart-home AI, and its cleaning robots. Built with Vite + TypeScript, deployed as a static site (plus optional serverless API) on Vercel.

## Commands

- `pnpm dev`: Vite dev server (`/?debug&autostart&seed=x` for debug hooks)
- `pnpm build`: `tsc --noEmit && vite build` → `dist/`
- `pnpm test`: Vitest unit tests (`pnpm typecheck` for types only)
- `pnpm sim`: headless balance bot that prints Tier timings
- `pnpm cap:sync`: native web build (`dist-native/`) → `cap sync` into `ios/` and `android/`; `pnpm cap:check` checks the bundled models; `pnpm cap:ios:test` / `pnpm cap:android:test` run the E2E test build on a simulator or emulator (see "Native apps" in `docs/architecture.md`)

Read `docs/architecture.md` first. It covers the module map, game loop, events, extension points (Hazards, Pickups, Perks, screens, models) and debug hooks.

## Design

- `docs/design.md` is the accepted Gone Rogue design and the target for new work. The first build is the House only.
- `docs/legacy/design.md` and `docs/legacy/story.md` describe the inherited Dust Bunny engine. Read them to understand how the current code behaves; they are not the target.
- `CONTEXT.md` defines terms as the current code uses them. Where `docs/design.md` redefines a term, the design doc wins for new work.
- `docs/ideas.md` holds parked ideas outside the design. Implement them only when asked.

## Agent skills

### Issue tracker

Issues live in GitHub Issues for `CuriouslyCory/rogue-bunny`, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
