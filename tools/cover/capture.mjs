import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import { downloadAndUnzipVSCode } from '@vscode/test-electron';
import { createFixture, destroyFixture } from '../../test/fixture.ts';
import { VIEWPORT, DENSITY, saveCover } from './image.mjs';
import { outputPath } from './browser.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = outputPath(root, 'Capture VS Code with the built extension and a disposable git-crypt repository.');
const VERSION = '1.137.0';
const SIDEBAR_WIDTH = 300;
const NARROW_WIDTH = 170;
const FRAME_INTERVAL_MS = 250;
const MAX_FRAMES = 10;

async function sizeExplorer(page, target) {
  const sidebar = page.locator('.part.sidebar');
  const width = Math.round((await sidebar.boundingBox()).width);
  if (width === target) return;

  const sash = await page.locator('.primary-sidebar-sash').boundingBox();
  const y = Math.round(sash.y + sash.height / 2);
  await page.mouse.move(width, y);
  await page.mouse.down();
  await page.mouse.move(target, y, { steps: 5 });
  await page.mouse.up();
  await page.mouse.move(700, 500);
}

async function captureStableCover(page, session) {
  // Start every render from the same narrow layout so VS Code aligns the badge consistently
  await sizeExplorer(page, NARROW_WIDTH);
  let previous;
  for (let attempt = 0; attempt < MAX_FRAMES; attempt++) {
    await sizeExplorer(page, SIDEBAR_WIDTH);
    await delay(FRAME_INTERVAL_MS);
    const { data } = await session.send('Page.captureScreenshot', {
      format: 'png', fromSurface: true, captureBeyondViewport: true,
      clip: { x: 0, y: 0, ...VIEWPORT, scale: 1 },
    });
    const png = Buffer.from(data, 'base64');
    const sidebar = await page.locator('.part.sidebar').boundingBox();
    if (Math.round(sidebar.width) === SIDEBAR_WIDTH && previous?.equals(png)) {
      return png;
    }
    previous = png;
  }
  throw new Error('VS Code did not produce consecutive identical cover frames');
}

const executablePath = await downloadAndUnzipVSCode({ version: VERSION, cachePath: join(root, 'tools/cover/.vscode-test') });
const fixture = createFixture();
const profile = await mkdtemp(join(tmpdir(), 'git-crypt-cover-profile-'));
let app;
try {
  const workspace = join(profile, 'git-crypt-demo.code-workspace');
  await writeFile(workspace, JSON.stringify({ folders: [{ name: 'git-crypt-demo', path: fixture.repoRoot }] }));
  const settings = join(profile, 'User');
  await mkdir(settings, { recursive: true });
  await writeFile(join(settings, 'settings.json'), JSON.stringify({
    'workbench.startupEditor': 'none', 'workbench.colorTheme': 'Default Dark Modern',
    'workbench.activityBar.location': 'hidden', 'workbench.statusBar.visible': true,
    'window.titleBarStyle': 'custom', 'window.zoomLevel': 1,
    'telemetry.telemetryLevel': 'off', 'update.mode': 'none', 'extensions.autoCheckUpdates': false,
    'extensions.autoUpdate': false, 'security.workspace.trust.enabled': false,
    'workbench.reduceMotion': 'on', 'editor.cursorBlinking': 'solid',
    'editor.overviewRulerLanes': 0, 'editor.hideCursorInOverviewRuler': true,
    'editor.scrollbar.vertical': 'hidden', 'editor.scrollbar.horizontal': 'hidden',
    'editor.minimap.enabled': false, 'chat.disableAIFeatures': true,
  }));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath, env, timeout: 60_000, args: [
    '--no-sandbox', '--disable-gpu', '--skip-welcome', '--skip-release-notes',
    `--user-data-dir=${profile}`, `--extensions-dir=${join(profile, 'extensions')}`,
    `--extensionDevelopmentPath=${root}`, workspace,
  ] });
  const page = await app.firstWindow();
  await page.setViewportSize(VIEWPORT);
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setDeviceMetricsOverride', {
    ...VIEWPORT, deviceScaleFactor: DENSITY, mobile: false,
  });
  const secret = page.locator('.part.sidebar').getByText('secret.txt', { exact: true });
  await secret.dblclick({ timeout: 60_000 });
  const secondary = page.locator('[id="workbench.parts.auxiliarybar"]');
  if (await secondary.isVisible()) await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+b' : 'Control+Alt+b');
  await secondary.waitFor({ state: 'hidden' });
  await page.locator('.view-lines').getByText('SECRET=hello', { exact: true }).waitFor();
  for (const selector of ['.part.sidebar .monaco-list-row', '.tab.active']) {
    const badge = page.locator(selector).filter({ hasText: 'secret.txt' }).locator('.monaco-decoration-badge');
    await badge.waitFor({ state: 'visible' });
    await page.waitForFunction(element => getComputedStyle(element, '::after').content.includes('\u{1F512}'),
      await badge.elementHandle(), { timeout: 30_000 });
  }
  await page.evaluate(() => document.fonts.ready);
  await page.keyboard.press('Escape');

  const png = await captureStableCover(page, session);
  const changed = await saveCover(output, png);
  console.log(changed ? `Captured ${output}` : 'Project cover pixels are unchanged');
} finally {
  if (app) await app.close();
  destroyFixture(fixture);
  await rm(profile, { recursive: true, force: true });
}
