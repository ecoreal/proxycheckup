# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | ✔ |

Security fixes land on the latest minor and are released as a patch version.

## What kind of project this is

`proxycheckup` is a **static, offline analyzer**. By design it:

- never opens a socket or spawns a subprocess (`bin/proxycheckup.js`, header comment and code);
- reads only the two config paths you point it at (default `./.npmrc` and `./.git/config`) — never your home directory;
- parses for structure only and surfaces just the `proxy` / `https-proxy` / `noproxy` keys (`src/npmrc.js`); auth tokens and other `.npmrc` values are dropped and never echoed into the report or logs.

## Reporting a vulnerability

Please do **not** open a public issue for anything security-relevant.

1. Preferred: use GitHub's **private vulnerability reporting** on the repository (Security → Report a vulnerability).
2. If that is unavailable, write to the maintainer contact from `package.json`: `ecoreal@users.noreply.github.com`.

Include: the affected version (`proxycheckup --version`), the exact command line, and — if the issue involves specific input — a **minimal crafted config file** that triggers it, with any real hostnames, credentials or internal URLs removed.

### In scope

- The tool reading or reporting paths outside what `--config`/cwd authorize.
- Crafted `.npmrc` / `.git/config` input that causes the report to echo configuration values beyond the three proxy keys (e.g. leaking an auth token into `checks` messages or JSON output).
- Crafted config input that crashes the tool in a way that discloses data, or triggers code execution.
- Exit-code or severity behavior that misrepresents findings (a `fail` silently becoming a pass) in a way a CI gate would rely on.

### Out of scope

- Vulnerabilities in a user's actual proxy infrastructure — the tool analyzes configuration, it is not part of the traffic path.
- Report *content* pointing at an already-broken proxy setup; that is the tool's ordinary output.
- Issues in Node.js itself; report those upstream at [nodejs/node](https://github.com/nodejs/node/security).

Reports will be acknowledged as soon as practical, kept private until a fix is released, and credited in the release notes unless you ask otherwise.
