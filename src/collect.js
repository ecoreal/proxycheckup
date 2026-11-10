// Input collection with explicit-path-only IO. Nothing here looks at HOME,
// os.homedir() or the git binary; tests inject a temp cwd (or explicit files)
// so the real user directory is never touched.
import { dirname, join, resolve } from 'node:path';
import { statSync } from 'node:fs';
import { parseEnv } from './envparse.js';
import { loadNpmrc } from './npmrc.js';
import { loadGitconfig } from './gitconfig.js';

export function defaultConfigPaths(cwd) {
  return { npmrc: join(cwd, '.npmrc'), gitconfig: join(cwd, '.git', 'config') };
}

// --config accepts either a directory (…/project → its .npmrc and .git/config)
// or a direct .npmrc file path (→ that file plus the sibling .git/config).
// A non-existent path is treated as a directory so the report can say "not
// found" instead of guessing.
export function resolveConfigPaths(configArg, cwd) {
  if (configArg === undefined || configArg === null || configArg === '') return defaultConfigPaths(cwd);
  const abs = resolve(cwd, String(configArg));
  try {
    if (!statSync(abs).isDirectory()) {
      return { npmrc: abs, gitconfig: join(dirname(abs), '.git', 'config') };
    }
  } catch {
    // statSync failure (ENOENT etc.) → fall through to the directory form.
  }
  return { npmrc: join(abs, '.npmrc'), gitconfig: join(abs, '.git', 'config') };
}

export function collect({ env = process.env, cwd = process.cwd(), files = {} } = {}) {
  const paths = { ...defaultConfigPaths(cwd), ...files };
  return {
    env: parseEnv(env),
    envRaw: env, // kept for flags like NODE_USE_ENV_PROXY; never persisted or echoed
    npmrc: loadNpmrc(paths.npmrc),
    npmrcPath: paths.npmrc,
    gitconfig: loadGitconfig(paths.gitconfig),
    gitconfigPath: paths.gitconfig,
  };
}
