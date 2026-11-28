# Self-maintenance: no Bun pin, current packages, isolated tests

Date: 2026-11-28. Owner: integration.

## Why

`install.sh` required exactly Bun 1.4.2. On a host with a newer Bun, every `vian update` (also the ones with no new release) ran Bun's installer for 1.4.2 over `~/.bun/bin/bun`, downgrading the user's global Bun. Packages were pinned exactly and nothing updated them, and two e2e tests acted on the host: the daemon test ran `vian daemon stop` against the real `vian.service` (it stopped a live bot on 2026-11-28), and the source-installer test installed Bun 1.4.2 into the real `~/.bun`.

## Changes

- `install.sh`: `min_bun=1.4.2`. The first Bun at or above it from `PATH`, `$BUN_INSTALL` or `~/.bun` is used. Bun's installer runs (latest version) only when none is found. The release lookup and the "already installed" exit now come before any Bun work.
- `package.json`: `engines.bun` `>=1.4.2`; every dependency is a caret range on its newest version (ai 7.0.184, @ai-sdk/gateway 4.0.157, @ai-sdk/google 4.0.128, @ai-sdk/mcp 2.0.106, @ai-sdk/provider 4.0.39, grammy 1.48.0, zod 4.6.7, typescript 7.0.2, @types/bun 1.4.5). These were the npm `latest` tags on 2026-11-28, so there was no newer major to move to. `.tool-versions` removed.
- Tests: `bunfig.toml` preloads `tests/preload.ts`, which sets `VIAN_USER_SERVICE=off`. With it, `serviceRunning()` returns false and the default `systemctl` runner refuses to run. The installer tests run with a private `HOME`, `BUN_INSTALL` and `PATH`. New tests cover the minimum-Bun choice and `min_bun` = `engines.bun`.
- `vian service install` from an installed copy writes the `vian` wrapper as `ExecStart`, so the unit follows `bun-path`.
- `DEFAULT_CHATGPT_MODEL` in `@vian/provider-openai-chatgpt` is the single source of the default model.
- CI: Verify runs on Bun `latest` and `1.4.2`, weekly and on pushes to `main` and pull requests. Dependabot makes one grouped weekly bun update. `maintain.yml` merges it after Verify passes, then tags the next `v0.1.0-preview.N` and calls `release.yml`. A verified push to `main` is released the same way. Workflow-file updates (github-actions ecosystem) stay for a person to merge, because GITHUB_TOKEN cannot change workflows.

## Evidence

Run from a clean worktree on node01 with an isolated `HOME`/`BUN_INSTALL` and no user bus:
- Bun 1.4.5: `tsc --noEmit` clean, `bun test` 152 pass, 0 fail; `bun run build` and `dist/vian --help` ok; schema unchanged.
- Bun 1.4.2: `tsc --noEmit` clean, `bun test` 152 pass, 0 fail; `bun install --frozen-lockfile --production` with the new lockfile ok.
- `bun test tests/e2e` with the real environment: 12 pass, `vian.service` InvocationID unchanged, global Bun still 1.4.5.

## Not verified

GitHub Actions was not running jobs for this account on 2026-11-28 (billing; expected back on 2026-12-01), so `verify.yml`, `maintain.yml`, the `workflow_call` path of `release.yml` and Dependabot have not run yet. The first preview release from this commit has not been published.
