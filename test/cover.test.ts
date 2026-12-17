import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PNG } from 'pngjs';
import { DENSITY, saveCover, validateCover } from '../tools/cover/image.mjs';
import { packageInputs, shouldCapture } from '../tools/cover/inputs.mjs';

const cover = readFileSync(new URL('../docs/screenshots/cover.png', import.meta.url));

test('cover CLI reserves stdout for the capture step output', () => {
  const script = join(import.meta.dirname, '../tools/cover/inputs.mjs');
  for (const [ref, capture] of [['refs/tags/v1', false], ['refs/heads/main', true]] as const) {
    const result = spawnSync(process.execPath, [script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_OUTPUT: undefined,
        GITHUB_EVENT_NAME: 'push',
        GITHUB_REF: ref,
        COVER_BASE: 'missing-cover-base',
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `capture=${capture}\n`);
    if (capture) assert.match(result.stderr, /base is unavailable/);
  }
});

test('rejects malformed covers before accepting badge pixels', () => {
  assert.throws(() => validateCover(cover.subarray(0, 50)));
  const wrongSize = Buffer.from(cover);
  wrongSize.writeUInt32BE(1, 16);
  assert.throws(() => validateCover(wrongSize), /width/);
});

test('rejects either missing lock independently in the rendered PNG', () => {
  const image = PNG.sync.read(cover);
  const original = Buffer.from(image.data);
  for (const [top, bottom, error] of [[189, 216, /Explorer/], [48, 77, /active tab/]] as const) {
    original.copy(image.data);
    const stride = image.width * DENSITY * 4;
    image.data.fill(0, top * stride, bottom * stride);
    assert.throws(() => validateCover(PNG.sync.write(image)), error);
  }
});

test('retains the existing PNG across encodings and saves even a single changed pixel', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'cover-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const output = join(dir, 'cover.png');
  await writeFile(output, cover);
  const image = PNG.sync.read(cover);
  const encoded = PNG.sync.write(image);
  assert.ok(!cover.equals(encoded));
  assert.equal(await saveCover(output, encoded), false);
  assert.ok(readFileSync(output).equals(cover));
  image.data[0] ^= 1;
  const changed = PNG.sync.write(image);
  assert.equal(await saveCover(output, changed), true);
  assert.ok(readFileSync(output).equals(changed));
});

test('skips packaging changes but tracks activation, runtime, and capture dependencies', () => {
  const manifest = { scripts: { build: 'build', 'capture:cover': 'capture' }, activationEvents: ['*'] };
  const packages = {
    'node_modules/@vscode/vsce': { dev: true, version: '1' },
    'node_modules/esbuild': { dev: true, version: '1' },
    'node_modules/runtime': { version: '1' },
  };
  const baseline = packageInputs(manifest, { packages });
  const updated = { ...packages, 'node_modules/@vscode/vsce': { dev: true, version: '2' } };
  assert.deepEqual(packageInputs({ ...manifest, version: '2', devDependencies: {} }, { packages: updated }), baseline);
  assert.notDeepEqual(packageInputs({ ...manifest, activationEvents: [] }, { packages }), baseline);
  for (const name of ['node_modules/esbuild', 'node_modules/runtime'] as const) {
    const changed = { ...packages, [name]: { ...packages[name], version: '2' } };
    assert.notDeepEqual(packageInputs(manifest, { packages: changed }), baseline);
  }
});

test('manual runs always render, tag pushes skip, and a new branch renders without a base', () => {
  const tag = { GITHUB_REF: 'refs/tags/v1', GITHUB_EVENT_NAME: 'push' };
  assert.equal(shouldCapture(tag), false);
  assert.equal(shouldCapture({ ...tag, GITHUB_EVENT_NAME: 'workflow_dispatch' }), true);
  assert.equal(shouldCapture({ ...tag, GITHUB_REF: 'refs/heads/main', COVER_BASE: '0'.repeat(40) }), true);
});
