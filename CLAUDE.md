# Cardfall — notes for Claude

- Product spec: `SPEC.md`. Feature overview and how to run/build/deploy: `README.md`.
- The user writes in Turkish; answer in Turkish. App UI, code, docs and everything committed stay in English.
- **What we're waiting on from the user lives in `docs/needed-from-user.md`.** When the user asks (usually in
  Turkish) what is expected from them, answer item by item from that file: what, in which format, how to
  produce it. Keep it current: tick items the user delivered, add new asks, update the date.
- **Agreed future work and design notes live in `docs/plan.md`** (e.g. the planned two modes: Stand vs Handheld
  scanning, chosen at startup). Read it before starting new work; add notes the user asks you to keep.
- **Naming:** never use third-party hardware product names in the app, docs, code or commits. The ramp + phone
  holder the app is built for is a **drop stand**. The two scan modes (Settings → Scan mode) are **Card drop**
  (phone in the drop stand) and **Free scan** (tap a card on screen); the user chose these names.
- The repository is **public**: never commit secrets, personal data (names, e-mails, locations) or
  environment paths. Scan the staged diff before every commit.
- Workflow agreed with the user: commit finished work, push the working branch, then fast-forward `main`
  (Pages deploys from `main`). Verify the deploy run afterwards.
- **Versioning** (the user delegated it): bump `package.json` with `npm version <x.y.z> --no-git-tag-version` when
  it makes sense — until 1.0, **minor** for new features, **patch** for fixes/tuning — and add an entry to
  `CHANGELOG.md` in the same commit. 1.0 is the user's call (not before real-card tuning is done).
  The Release workflow then creates the tag + GitHub release on `main` by itself (this session cannot push tags
  or create releases); a unit test fails if the current version has no CHANGELOG section.
- **Mascot:** the app icon character is **Mox**, a sleepy winged cat-dragon. Character sheet and design rules:
  `assets/mox/`; icon sources: `assets/icon/`.
- Real-card tuning uses debug exports + `npm run replay -- <export.json>` (see README, "Replay tool").
- Tests: `npm test` (Vitest, `test/`) and `npm run test:e2e` (Playwright, `e2e/`: synthetic camera feeds built
  in `e2e/scene.ts`, Scryfall mocked in `e2e/helpers.ts`). CI runs both; a red e2e run blocks the Pages deploy.
  `@playwright/test` is pinned to the Chromium preinstalled in the dev container (1.63.0).
