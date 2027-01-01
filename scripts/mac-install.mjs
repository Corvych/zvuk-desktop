#!/usr/bin/env node
// Usage: node scripts/mac-install.mjs [--no-build] [--open]
// Builds (unless --no-build) and cleanly reinstalls the signed/ad-hoc macOS .app
// into /Applications, stopping any running single-instance process first so the
// newly launched app never reuses an older binary.

import { execFileSync, spawn } from 'child_process';
import { existsSync, readFileSync, renameSync, rmSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dir = dirname(fileURLToPath(import.meta.url));
const root = join(__dir, '..');

if (process.platform !== 'darwin') {
  console.error('mac:install is only supported on macOS.');
  process.exit(1);
}

const args = new Set(process.argv.slice(2));
const skipBuild = args.has('--no-build') || args.has('--install-only');
const launchAfter = args.has('--open') || args.has('--launch');

const envPath = [
  process.env.HOME ? `${process.env.HOME}/.cargo/bin` : '',
  '/opt/homebrew/bin',
  '/usr/local/bin',
  process.env.PATH || '',
]
  .filter(Boolean)
  .join(':');

const env = { ...process.env, PATH: envPath };

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const tauriConf = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
const productName = tauriConf.productName || 'Zvuk Desktop';
const expectedVersion = pkg.version;

const bundleSrc = join(root, 'src-tauri', 'target', 'release', 'bundle', 'macos', `${productName}.app`);
const appDest = join('/Applications', `${productName}.app`);
const appStaging = join('/Applications', `.${productName}.app.staging`);

function execChecked(cmd, cmdArgs) {
  execFileSync(cmd, cmdArgs, { cwd: root, env, stdio: 'inherit' });
}

const pauseMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function quitRunningInstance() {
  try {
    execFileSync('osascript', ['-e', `tell application "${productName}" to quit`], {
      env,
      stdio: 'ignore',
    });
  } catch {
    // Ignore if not running or unresponsive
  }

  const binPath = join(appDest, 'Contents', 'MacOS');
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    try {
      const out = execFileSync('pgrep', ['-f', binPath], { env, encoding: 'utf8' }).trim();
      if (!out) return;
    } catch {
      return; // pgrep exits non-zero when no processes match
    }
    pauseMs(150);
  }

  try {
    execFileSync('pkill', ['-TERM', '-f', binPath], { env, stdio: 'ignore' });
    pauseMs(350);
  } catch {
    // Ignore if already terminated
  }
}

if (!skipBuild) {
  console.log(`→ Building ${productName} v${expectedVersion} (.app bundle)...`);
  execChecked('npm', ['run', 'tauri', 'build', '--', '--bundles', 'app']);
}

if (!existsSync(bundleSrc)) {
  console.error(`Built bundle not found at: ${bundleSrc}`);
  process.exit(1);
}

if (existsSync(appStaging)) {
  rmSync(appStaging, { recursive: true, force: true });
}

console.log(`→ Staging ${productName}.app...`);
execChecked('ditto', [bundleSrc, appStaging]);

console.log(`→ Stopping any running ${productName} instance...`);
quitRunningInstance();

const backupDest = existsSync(appDest)
  ? join('/Applications', `.${productName}.app.prev.${Date.now()}`)
  : null;

try {
  if (backupDest) {
    renameSync(appDest, backupDest);
  }
  renameSync(appStaging, appDest);
  if (backupDest && existsSync(backupDest)) {
    rmSync(backupDest, { recursive: true, force: true });
  }
} catch (err) {
  console.error('✗ Failed while swapping /Applications bundle, attempting rollback...', err);
  if (!existsSync(appDest) && backupDest && existsSync(backupDest)) {
    renameSync(backupDest, appDest);
  }
  if (existsSync(appStaging)) {
    rmSync(appStaging, { recursive: true, force: true });
  }
  process.exit(1);
}

const installedVersion = execFileSync(
  '/usr/libexec/PlistBuddy',
  ['-c', 'Print :CFBundleShortVersionString', join(appDest, 'Contents', 'Info.plist')],
  { env, encoding: 'utf8' }
).trim();

console.log(`✔ Installed ${appDest} (version ${installedVersion}, expected ${expectedVersion})`);
if (installedVersion !== expectedVersion) {
  console.warn(`⚠ Installed CFBundleShortVersionString (${installedVersion}) differs from package.json (${expectedVersion}).`);
}

if (launchAfter) {
  console.log(`→ Launching ${productName}...`);
  const child = spawn('open', ['-a', appDest], { detached: true, stdio: 'ignore', env });
  child.unref();
}
