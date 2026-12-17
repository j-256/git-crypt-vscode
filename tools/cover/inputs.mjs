import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const SOURCE_PATHS = [
  'src', 'test/fixture.ts', 'tools/cover', 'scripts/check-docs-cover.mjs',
  'esbuild.js', 'esbuild-arguments.js', 'tsconfig.json',
];
const BUILD_TOOLS = ['esbuild', 'tsx', 'pngjs'];

export function packageInputs(manifest, lock) {
  const { devDependencies, scripts, overrides, version, ...extension } = manifest;
  const packages = Object.entries(lock.packages).filter(([path, entry]) =>
    path && (!entry.dev || BUILD_TOOLS.includes(path.replace(/^node_modules\//, ''))));
  return { extension, build: scripts.build, capture: scripts['capture:cover'], packages };
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' });
}

function readInputs(ref) {
  const read = path => JSON.parse(git('show', `${ref}:${path}`));
  return packageInputs(read('package.json'), read('package-lock.json'));
}

export function inputsChanged(base, head = 'HEAD') {
  if (!base || /^0+$/.test(base)) return true;
  // A force-updated branch can leave the previous tip outside the fetched history
  if (spawnSync('git', ['cat-file', '-e', `${base}^{commit}`]).status !== 0) {
    console.warn('Cover comparison base is unavailable, rendering conservatively');
    return true;
  }
  const paths = git('diff', '--name-only', base, head, '--', ...SOURCE_PATHS);
  return Boolean(paths) || !isDeepStrictEqual(readInputs(base), readInputs(head));
}

export function shouldCapture({ GITHUB_EVENT_NAME, GITHUB_REF, COVER_BASE }) {
  if (GITHUB_EVENT_NAME === 'workflow_dispatch') return true;
  if (GITHUB_REF.startsWith('refs/tags/')) return false;
  return inputsChanged(COVER_BASE);
}

if (import.meta.main) {
  const capture = shouldCapture(process.env);
  console.log(capture ? 'Rendering project cover' : 'Skipping project cover render');
  appendFileSync(process.env.GITHUB_OUTPUT, `capture=${capture}\n`);
}
