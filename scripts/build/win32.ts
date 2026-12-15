/**
 * Windows-specific build logic (Node.js only - no Bun dependencies)
 *
 * Note: This contains extensive workarounds for Windows Defender and file locking issues.
 * These are necessary for reliable CI builds on Windows.
 */

import { execSync } from 'child_process';
import { existsSync, rmSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { verifyPackagedArtifactKit, type BuildConfig } from './common';

/**
 * Verify SDK native binary is bundled in the packaged Windows app.
 * Since SDK 0.2.113 the SDK ships a per-platform native binary instead of cli.js.
 */
export function verifyPackagedSDK(unpackedPath: string): void {
  const appPath = join(unpackedPath, 'resources', 'app');
  const binaryPath = join(
    appPath,
    'node_modules', '@anthropic-ai', 'claude-agent-sdk-binary', 'claude.exe',
  );

  if (!existsSync(binaryPath)) {
    throw new Error(`CRITICAL: SDK native binary not bundled! Expected at: ${binaryPath}`);
  }

  const stats = statSync(binaryPath);
  if (stats.size < 50_000_000) {
    throw new Error(`CRITICAL: SDK native binary too small (${stats.size} bytes, expected ~210 MB)`);
  }

  console.log(`  SDK bundled: claude.exe is ${(stats.size / 1024 / 1024).toFixed(1)} MB`);
}

/**
 * Sleep helper (Node.js replacement for Bun.sleep)
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Run a shell command with proper Windows handling
 */
function run(command: string, cwd: string): void {
  console.log(`    > ${command}`);
  execSync(command, {
    cwd,
    stdio: 'inherit',
    shell: true,
  });
}

/**
 * Run a shell command silently, ignoring errors
 */
function runQuiet(command: string, cwd: string): void {
  try {
    execSync(command, {
      cwd,
      stdio: 'pipe',
      shell: true,
    });
  } catch {
    // Ignore errors
  }
}

/**
 * Kill processes that might lock files. A caller that runs this build from a Node process of its own sets
 * NEXGILE_BUILD_KEEP_NODE=1 (DSK-09's install walk, under Playwright): `taskkill /IM node.exe` ended that caller and
 * its other Node children, and only Electron's processes are ended then.
 */
async function killLockingProcesses(): Promise<void> {
  const processesToKill = process.env.NEXGILE_BUILD_KEEP_NODE === '1'
    ? ['electron', 'electron-builder']
    : ['node', 'npm', 'electron', 'electron-builder'];

  for (const procName of processesToKill) {
    runQuiet(`taskkill /F /IM ${procName}.exe 2>nul`, process.cwd());
  }

  // Give processes time to fully terminate
  await sleep(2000);
}

/**
 * Safely remove a directory with exponential backoff retry
 * Windows file locking can cause transient failures
 */
async function safeRmDir(dir: string, maxRetries = 5): Promise<void> {
  if (!existsSync(dir)) return;

  let lastError: Error | null = null;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      // Verify it's actually gone
      if (!existsSync(dir)) {
        return;
      }
    } catch (error) {
      lastError = error as Error;
    }

    // Exponential backoff: 500ms, 1s, 2s, 4s, 8s
    const delay = 500 * Math.pow(2, attempt);
    console.log(`    Directory still locked, retrying in ${delay}ms...`);
    await sleep(delay);
  }

  if (existsSync(dir)) {
    throw new Error(`Failed to remove ${dir} after ${maxRetries} attempts: ${lastError?.message}`);
  }
}

/**
 * Package the Windows app with electron-builder (with retry logic)
 */
export async function packageWindows(config: BuildConfig): Promise<string> {
  const { electronDir, arch } = config;
  // Signing settings come from scripts/release/signing.ts (config.builderArgs).
  const builderArgs = ['--win', `--${arch}`, ...(config.builderArgs ?? [])]
    .map(arg => (/[\s"]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg))
    .join(' ');

  console.log('Packaging app with electron-builder...');

  // Kill any lingering processes first
  await killLockingProcesses();

  const maxRetries = 3;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    console.log(`  electron-builder attempt ${attempt} of ${maxRetries}...`);

    // Clean release directory before each attempt
    const releaseDir = join(electronDir, 'release');
    if (existsSync(releaseDir)) {
      console.log('  Cleaning release directory...');
      await safeRmDir(releaseDir);
    }

    try {
      // Run electron-builder from electronDir using npx (npx traverses up to find it in root node_modules)
      run(`npx electron-builder --config electron-builder.yml ${builderArgs}`, electronDir);
      console.log(`  electron-builder succeeded on attempt ${attempt} ✓`);
      lastError = null;
      break;
    } catch (error) {
      lastError = error as Error;
      console.log(`  electron-builder failed on attempt ${attempt}`);

      if (attempt < maxRetries) {
        console.log('  Waiting 10 seconds before retry...');
        await killLockingProcesses();
        await sleep(10000);
      }
    }
  }

  if (lastError) {
    throw new Error(`electron-builder failed after ${maxRetries} attempts: ${lastError.message}`);
  }

  // Verify SDK is bundled in the unpacked app before checking artifacts
  const unpackedPath = join(electronDir, 'release', arch === 'x64' ? 'win-unpacked' : `win-${arch}-unpacked`);
  if (existsSync(unpackedPath)) {
    console.log('Verifying SDK in packaged app...');
    verifyPackagedSDK(unpackedPath);
    verifyPackagedArtifactKit(join(unpackedPath, 'resources', 'app'));
  } else {
    console.warn('  win-unpacked not found, skipping SDK verification');
  }

  // Find the built installer
  const releaseDir = join(electronDir, 'release');
  const files = readdirSync(releaseDir);
  const exeFile = files.find((f) => f === `Nexgile-Code-${arch}.exe`);

  if (!exeFile) {
    console.error('Contents of release directory:');
    console.error(files.join('\n'));
    throw new Error(`Installer Nexgile-Code-${arch}.exe not found in release directory`);
  }
  if (!files.includes('latest.yml')) {
    throw new Error('latest.yml was not generated (needed for auto-updates)');
  }

  const exePath = join(releaseDir, exeFile);

  // Get file size using Node.js fs
  const stats = statSync(exePath);
  const sizeMB = (stats.size / 1024 / 1024).toFixed(2);

  console.log(`\n=== Build Complete ===`);
  console.log(`Installer: ${exePath}`);
  console.log(`Size: ${sizeMB} MB`);

  return exePath;
}
