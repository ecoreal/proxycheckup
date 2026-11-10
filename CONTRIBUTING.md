# Contributing to proxycheckup

Thanks for considering a contribution. This project is deliberately small: a static checker with zero dependencies. Keeping it that way is part of the contribution guidelines below.

## Prerequisites

- Node >= 18.17 (matches the `engines` field in `package.json`)
- Nothing else — there is no `npm install` step, because the project has no dependencies

## Commands

```sh
npm test          # runs `node --test` — fully offline
node bin/proxycheckup.js --help            # try the CLI from a checkout
node bin/proxycheckup.js --config ./some/project --host a.example.com
```

The CI workflow (`.github/workflows/ci.yml`) runs `npm test` on ubuntu/macos/windows × Node 18/20/22/24. A PR is green when all twelve combinations pass.

## Project layout

| Path | Role |
| --- | --- |
| `bin/proxycheckup.js` | CLI entry: argument parsing, wiring, help text |
| `src/collect.js` | Assembles the input snapshot; the only place that touches the filesystem |
| `src/envparse.js` | Env var family normalization and proxy URL scheme detection |
| `src/noproxy.js` | `NO_PROXY` grammar: parse entries, match hosts |
| `src/npmrc.js` | `.npmrc` parsing (only `proxy`/`https-proxy`/`noproxy` are surfaced) |
| `src/gitconfig.js` | `.git/config` parsing |
| `src/checks.js` | Rule engine: pure functions over the snapshot, produce findings |
| `src/report.js` | Text + JSON rendering, exit code, `--host` simulation |
| `test/*.test.js` | `node:test` suites built from synthetic fixtures |

## Design constraints

These are the properties that make the tool trustworthy; a change that weakens them will be declined:

1. **No network, ever.** No socket, no fetch, no subprocess. Everything is derived from the injected env object and the config files you point at.
2. **Zero dependencies.** Node standard library only. A new runtime dependency is a breaking change for the tool's safety story and needs a very good reason.
3. **Injected IO.** Parsing modules (`envparse`, `noproxy`, `npmrc`, `gitconfig`) are pure text→data functions. Only `collect.js` reads files, and tests inject temp paths, so the real user directory is never touched.
4. **Deterministic output.** Fixed check order, fixed family order, no timestamps or randomness — `--json` output must stay diff-friendly and CI-assertable.
5. **The report never echoes secrets.** Only proxy-related keys are surfaced; everything else in `.npmrc` (auth tokens, registry URLs) is parsed for structure and dropped.

## Adding a check

1. Implement it as a pure function in `src/checks.js` that takes the snapshot `data` and returns an array of rows shaped `{ id, severity, message, fix }` (`severity` is `pass`, `warn` or `fail`; `fix` may be `null`).
2. Register it in `CHECK_GROUPS` with its id(s), and add a pass message to `PASS_MESSAGES` — the checklist always shows every area, so a check that finds nothing must still emit a pass row.
3. Add the new id to the inventory test in `test/checks.test.js` ("check inventory is stable").
4. Add tests for the finding and for the all-pass case.
5. Update both `README.md` and `README.zh-CN.md` (the "What it checks" list) and `bin/proxycheckup.js`'s help text if the CLI surface changes.

## Tests

- One suite per source module under `test/`, using `node:test` and `node:assert/strict`.
- Fixtures are synthetic strings or `fs.mkdtemp` temp directories — never the real `HOME`.
- Tests run on Windows too: use `node:path` joins, avoid POSIX-only shell tricks, and keep file content CRLF-tolerant where the parser claims to be.

## Docs and wording

- Behavior changes update both READMEs; the two are translations of each other, not independent documents.
- Console examples in the READMEs must be real captured output. If a command changes its output, re-capture the example — do not hand-edit it.
- Keep the tone neutral: describe what the tool does, not how awesome it is.

## Submitting

1. Open an issue first for anything that changes the report shape, the exit codes, or adds a check — small fixes (typos, docs, test cases) can go straight to a PR.
2. Keep PRs focused; one check or one fix per PR.
3. `npm test` must pass before you push.
