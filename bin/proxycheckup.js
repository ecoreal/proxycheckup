#!/usr/bin/env node
// proxycheckup CLI. Static analysis only: this program never opens a socket,
// never spawns a shell and never reads anything outside the paths you give it.
import { parseArgs } from 'node:util';
import { collect, resolveConfigPaths } from '../src/collect.js';
import { runChecks, parseNodeVersion } from '../src/checks.js';
import { assemble, renderText, renderJson, exitCode, simulateHost, VERSION } from '../src/report.js';

const HELP = `proxycheckup v${VERSION} — one-command static health check for proxy configuration.
Zero network requests, zero dependencies.

Usage:
  proxycheckup [options]

Options:
  --help                  Show this help and exit.
  --version               Print the version and exit.
  --json                  Emit a stable, machine-readable JSON report.
  --host <hostname>       Simulate NO_PROXY matching for this hostname and explain the result.
  --node-version <x.y.z>  Evaluate Node's fetch proxy behavior as if running this version
                          (default: the running process.version).
  --config <path>         Inspect this directory (its .npmrc and .git/config) or an explicit
                          .npmrc file, instead of the current directory.

What is checked:
  - proxy env vars (HTTP_PROXY/HTTPS_PROXY/ALL_PROXY/NO_PROXY, any case): conflicting
    case variants, empty values, missing URL scheme, https:// misuse on the proxy
    endpoint, ALL_PROXY disagreements, SOCKS endpoints on HTTP(S)_PROXY
  - NO_PROXY syntax plus per-host suffix-match simulation via --host
  - .npmrc proxy / https-proxy / noproxy vs the environment
  - .git/config [http] proxy vs .npmrc and the environment
  - Node version: when built-in fetch honors proxy env vars (v22.21.0+ or v24+, nodejs/node#57165)

Exit codes:
  0  no fail-level findings
  1  at least one fail-level finding
  2  usage error (unknown option, missing value, invalid --node-version)

Examples:
  proxycheckup
  proxycheckup --json
  proxycheckup --host build.internal.example.com
  proxycheckup --node-version 20.19.0 --config ./fixtures/project
`;

function usageError(message) {
  process.stderr.write(`proxycheckup: ${message}\n`);
  process.exitCode = 2;
}

function main() {
  let args;
  try {
    // parseArgs returns { values, positionals }; the values object is the CLI view.
    args = parseArgs({
      options: {
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean' },
        json: { type: 'boolean' },
        host: { type: 'string' },
        'node-version': { type: 'string' },
        config: { type: 'string' },
      },
    }).values;
  } catch (err) {
    usageError(err instanceof Error ? err.message : String(err));
    return;
  }
  if (args.help) {
    process.stdout.write(HELP);
    return;
  }
  if (args.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  const nodeVersion = args['node-version'] ?? process.version;
  if (args['node-version'] !== undefined && parseNodeVersion(nodeVersion) === null) {
    usageError(`invalid --node-version value "${args['node-version']}" (expected e.g. 24.1.0 or v20.11.1)`);
    return;
  }
  if (args.host !== undefined && args.host.trim() === '') {
    usageError('--host requires a hostname, e.g. --host a.example.com');
    return;
  }
  const cwd = process.cwd();
  const data = collect({ env: process.env, cwd, files: resolveConfigPaths(args.config, cwd) });
  const { rows } = runChecks(data, { nodeVersion });
  const report = assemble({ data, rows, nodeVersion, host: simulateHost(args.host, data) });
  process.stdout.write(args.json ? renderJson(report) : renderText(report));
  process.exitCode = exitCode(report);
}

main();
