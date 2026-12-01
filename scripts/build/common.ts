/**
 * Common build utilities shared across all platforms
 */

import { $ } from 'bun';
import { execFileSync, execSync } from 'child_process';
import {
  existsSync,
  mkdirSync,
  rmSync,
  copyFileSync,
  cpSync,
  lstatSync,
  readdirSync,
  readFileSync,
} from 'fs';
import { join, dirname } from 'path';
import { createHash } from 'crypto';

export type Platform = 'darwin' | 'win32' | 'linux';
export type Arch = 'x64' | 'arm64';

export interface BuildConfig {
  platform: Platform;
  arch: Arch;
  rootDir: string;
  electronDir: string;
  /** Extra electron-builder arguments (code signing settings from scripts/release/signing.ts). */
  builderArgs?: string[];
  /** Unused by the desktop build. Publishing is scripts/release/publish.ts. */
  upload?: boolean;
  uploadLatest?: boolean;
  uploadScript?: boolean;
}

/**
 * Bun version to bundle with the app.
 * Update this when upgrading Bun. Check latest at: https://github.com/oven-sh/bun/releases
 * This should match or be close to the version used in CI (setup-bun action).
 * 1.3.10 is the first release with a Windows ARM64 build (issue #88).
 */
export const BUN_VERSION = 'bun-v1.3.10';

/**
 * uv version to bundle with the app.
 * Update this when upgrading uv. Check latest at: https://github.com/astral-sh/uv/releases
 */
export const UV_VERSION = '0.10.6';

/**
 * Get platform key for resources/bin folder naming.
 */
export function getPlatformKey(platform: Platform, arch: Arch): string {
  return `${platform}-${arch}`;
}

/**
 * Get the Bun download filename for a platform/arch combination
 */
export function getBunDownloadName(platform: Platform, arch: Arch): string {
  const archMap: Record<Arch, string> = {
    x64: 'x64',
    arm64: 'aarch64',
  };

  const platformMap: Record<Platform, string> = {
    darwin: 'darwin',
    win32: 'windows',
    linux: 'linux',
  };

  const bunArch = archMap[arch];
  const bunPlatform = platformMap[platform];

  // Windows and Linux x64 use baseline build for broader CPU compatibility (no AVX2 requirement)
  if ((platform === 'win32' || platform === 'linux') && arch === 'x64') {
    return `bun-${bunPlatform}-x64-baseline`;
  }

  return `bun-${bunPlatform}-${bunArch}`;
}

/**
 * Get uv release artifact filename for a platform/arch combination.
 */
export function getUvDownloadName(platform: Platform, arch: Arch): string {
  if (platform === 'darwin' && arch === 'arm64') return 'uv-aarch64-apple-darwin.tar.gz';
  if (platform === 'darwin' && arch === 'x64') return 'uv-x86_64-apple-darwin.tar.gz';
  if (platform === 'linux' && arch === 'arm64') return 'uv-aarch64-unknown-linux-gnu.tar.gz';
  if (platform === 'linux' && arch === 'x64') return 'uv-x86_64-unknown-linux-gnu.tar.gz';
  if (platform === 'win32' && arch === 'arm64') return 'uv-aarch64-pc-windows-msvc.zip';
  if (platform === 'win32' && arch === 'x64') return 'uv-x86_64-pc-windows-msvc.zip';

  throw new Error(`Unsupported uv target: ${platform}-${arch}`);
}

/**
 * Verify SHA256 checksum of a file
 */
export async function verifySha256(filePath: string, expectedHash: string): Promise<boolean> {
  const file = Bun.file(filePath);
  const buffer = await file.arrayBuffer();
  const hash = createHash('sha256').update(Buffer.from(buffer)).digest('hex');
  return hash.toLowerCase() === expectedHash.toLowerCase();
}

/**
 * curl's arguments for one download of the build. `--retry` alone retries only timeouts and answers
 * such as 429 and 5xx; GitHub's release downloads also answer 618 for a moment (the Bun checksum
 * list on the arm64 runner, in two runs of linux-packages.yml on 2026-12-01), so every error is
 * retried, five times at most.
 */
export function curlDownloadArgs(url: string, outPath: string, retryDelaySeconds = 3): string[] {
  return ['-fsSL', '--retry', '5', '--retry-delay', String(retryDelaySeconds), '--retry-all-errors', '-o', outPath, url];
}

/**
 * Download and verify Bun binary
 * Uses curl for downloads (more reliable in CI than fetch + Bun.write)
 */
export async function downloadBun(config: BuildConfig): Promise<void> {
  const { platform, arch, electronDir } = config;
  const bunDownload = getBunDownloadName(platform, arch);
  const vendorDir = join(electronDir, 'vendor', 'bun');

  console.log(`Downloading Bun ${BUN_VERSION} for ${platform}-${arch}...`);

  // Create vendor directory
  mkdirSync(vendorDir, { recursive: true });

  // Create temp directory
  const tempDir = join(electronDir, '.bun-download-temp');
  mkdirSync(tempDir, { recursive: true });

  try {
    const zipUrl = `https://github.com/oven-sh/bun/releases/download/${BUN_VERSION}/${bunDownload}.zip`;
    const checksumUrl = `https://github.com/oven-sh/bun/releases/download/${BUN_VERSION}/SHASUMS256.txt`;

    // Download files using curl (more reliable in CI than fetch + Bun.write)
    const zipPath = join(tempDir, `${bunDownload}.zip`);
    const checksumPath = join(tempDir, 'SHASUMS256.txt');

    console.log(`  Downloading ${zipUrl}...`);
    await $`curl ${curlDownloadArgs(zipUrl, zipPath)}`;
    console.log('  Download complete');

    console.log('  Downloading checksums...');
    await $`curl ${curlDownloadArgs(checksumUrl, checksumPath)}`;

    // Verify checksum
    console.log('  Verifying checksum...');
    const checksumContent = await Bun.file(checksumPath).text();
    const expectedHash = checksumContent
      .split('\n')
      .find((line) => line.includes(`${bunDownload}.zip`))
      ?.split(' ')[0];

    if (!expectedHash) {
      throw new Error(`Checksum not found for ${bunDownload}.zip`);
    }

    const isValid = await verifySha256(zipPath, expectedHash);
    if (!isValid) {
      throw new Error('Checksum verification failed!');
    }
    console.log('  Checksum verified ✓');

    // Extract
    console.log('  Extracting...');
    await $`unzip -o ${zipPath} -d ${tempDir}`.quiet();

    // Copy binary
    const bunBinary = platform === 'win32' ? 'bun.exe' : 'bun';
    const sourcePath = join(tempDir, bunDownload, bunBinary);
    const destPath = join(vendorDir, bunBinary);

    copyFileSync(sourcePath, destPath);

    // Make executable on Unix
    if (platform !== 'win32') {
      await $`chmod +x ${destPath}`.quiet();
    }

    console.log(`  Bun installed to ${destPath} ✓`);
  } finally {
    // Cleanup temp directory
    rmSync(tempDir, { recursive: true, force: true });
  }
}

/**
 * Find the first matching file recursively under a directory.
 */
function findFileRecursive(root: string, fileName: string): string | null {
  const entries = readdirSync(root, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = join(root, entry.name);
    if (entry.isFile() && entry.name === fileName) {
      return fullPath;
    }
    if (entry.isDirectory()) {
      const nested = findFileRecursive(fullPath, fileName);
      if (nested) return nested;
    }
  }
  return null;
}

/**
 * Download and verify uv binary, then install it to resources/bin/<platform-arch>/uv(.exe).
 */
export async function downloadUv(config: BuildConfig): Promise<void> {
  const { platform, arch, electronDir } = config;
  const uvDownload = getUvDownloadName(platform, arch);
  const uvBinaryName = platform === 'win32' ? 'uv.exe' : 'uv';
  const platformKey = getPlatformKey(platform, arch);

  const targetDir = join(electronDir, 'resources', 'bin', platformKey);
  const targetPath = join(targetDir, uvBinaryName);

  // Skip when already provisioned
  if (existsSync(targetPath)) {
    console.log(`uv already present at ${targetPath}`);
    return;
  }

  console.log(`Downloading uv ${UV_VERSION} for ${platformKey}...`);

  mkdirSync(targetDir, { recursive: true });
  const tempDir = join(electronDir, '.uv-download-temp');
  rmSync(tempDir, { recursive: true, force: true });
  mkdirSync(tempDir, { recursive: true });

  try {
    const assetUrl = `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${uvDownload}`;
    const checksumUrl = `${assetUrl}.sha256`;

    const assetPath = join(tempDir, uvDownload);
    const checksumPath = join(tempDir, `${uvDownload}.sha256`);
    const extractDir = join(tempDir, 'extract');

    console.log(`  Downloading ${assetUrl}...`);
    await $`curl ${curlDownloadArgs(assetUrl, assetPath)}`;

    console.log('  Downloading checksum...');
    await $`curl ${curlDownloadArgs(checksumUrl, checksumPath)}`;

    console.log('  Verifying checksum...');
    const checksumContent = await Bun.file(checksumPath).text();
    const hashMatch = checksumContent.match(/[a-fA-F0-9]{64}/);
    if (!hashMatch) {
      throw new Error(`Unable to parse checksum from ${checksumPath}`);
    }

    const isValid = await verifySha256(assetPath, hashMatch[0]);
    if (!isValid) {
      throw new Error('uv checksum verification failed');
    }
    console.log('  Checksum verified ✓');

    mkdirSync(extractDir, { recursive: true });

    if (uvDownload.endsWith('.zip')) {
      // Use PowerShell on Windows for consistent extraction support.
      await $`powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -LiteralPath '${assetPath}' -DestinationPath '${extractDir}' -Force"`;
    } else {
      await $`tar -xzf ${assetPath} -C ${extractDir}`;
    }

    const extractedUv = findFileRecursive(extractDir, uvBinaryName);
    if (!extractedUv) {
      throw new Error(`Unable to locate ${uvBinaryName} in extracted archive`);
    }

    copyFileSync(extractedUv, targetPath);
    if (platform !== 'win32') {
      await $`chmod +x ${targetPath}`.quiet();
    }

    console.log(`  uv installed to ${targetPath} ✓`);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

/**
 * Clean previous build artifacts
 */
export function cleanBuildArtifacts(config: BuildConfig): void {
  const { electronDir } = config;

  console.log('Cleaning previous builds...');

  const foldersToClean = [
    join(electronDir, 'vendor'),
    join(electronDir, 'node_modules', '@anthropic-ai'),
    join(electronDir, 'packages'),
    join(electronDir, 'release'),
  ];

  for (const folder of foldersToClean) {
    if (existsSync(folder)) {
      rmSync(folder, { recursive: true, force: true });
    }
  }
}

/**
 * Install dependencies
 * On Windows, uses hoisted linker to avoid .bun symlink directory
 */
export async function installDependencies(config: BuildConfig): Promise<void> {
  const { rootDir, platform } = config;

  if (platform === 'win32') {
    // Use hoisted linker on Windows - Bun's default isolated mode creates
    // node_modules/.bun/ with symlinks that esbuild can't traverse on Windows
    // ("Access is denied" errors with junction points)
    // Hoisted mode creates flat npm-style node_modules without .bun
    console.log('Installing dependencies (Windows hoisted mode)...');
    await $`cd ${rootDir} && bun install --linker=hoisted`.quiet();
  } else {
    console.log('Installing dependencies...');
    await $`cd ${rootDir} && bun install`.quiet();
  }
}

/**
 * Per-platform optional-dep package name for the native `claude` binary.
 * Since SDK 0.2.113 the SDK ships only `sdk.mjs` + types; the native CLI
 * lives in a per-arch sibling package (`@anthropic-ai/claude-agent-sdk-{platform}-{arch}`).
 */
function platformBinaryPkg(config: BuildConfig): string {
  const { platform, arch } = config;
  if (platform === 'darwin') return `claude-agent-sdk-darwin-${arch}`;
  if (platform === 'win32') return `claude-agent-sdk-win32-${arch}`;
  if (platform === 'linux') return `claude-agent-sdk-linux-${arch}`;
  throw new Error(`Unsupported platform for SDK binary lookup: ${platform}`);
}

/** Download one npm package (`npm pack`) and unpack it to `dest` (cross-arch builds). */
function fetchNpmPackage(rootDir: string, name: string, version: string, dest: string): void {
  console.log(`${name} not installed (cross-arch build), fetching ${name}@${version} from npm...`);
  const temp = join(rootDir, '.build', `npm-pack-${name.replace(/[@/]/g, '_')}`);
  rmSync(temp, { recursive: true, force: true });
  mkdirSync(temp, { recursive: true });
  try {
    const tarball = execSync(`npm pack ${name}@${version} --silent`, { cwd: temp, encoding: 'utf-8' }).trim().split('\n').pop()!;
    execSync(`tar -xzf "${tarball}"`, { cwd: temp, stdio: 'inherit' });
    mkdirSync(dest, { recursive: true });
    cpSync(join(temp, 'package'), dest, { recursive: true });
  } catch (error) {
    throw new Error(`Could not fetch ${name}@${version} from npm: ${(error as Error).message}`);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function nativeBinaryName(config: BuildConfig): string {
  return config.platform === 'win32' ? 'claude.exe' : 'claude';
}

/**
 * Copy SDK from root node_modules:
 *   1. The thin core (`claude-agent-sdk`) — universal sdk.mjs + types.
 *   2. The matching arch's binary package, staged at the stable alias
 *      `claude-agent-sdk-binary/` so electron-builder.yml stays arch-agnostic
 *      and the runtime resolver finds the binary regardless of host arch.
 */
export function copySDK(config: BuildConfig): void {
  const { rootDir, electronDir } = config;
  const sdkScope = join(electronDir, 'node_modules', '@anthropic-ai');

  const sdkSource = join(rootDir, 'node_modules', '@anthropic-ai', 'claude-agent-sdk');
  const sdkDest = join(sdkScope, 'claude-agent-sdk');

  if (!existsSync(sdkSource)) {
    throw new Error(`SDK core not found at ${sdkSource}. Run 'bun install' first.`);
  }

  console.log('Copying SDK core...');
  mkdirSync(sdkScope, { recursive: true });
  if (existsSync(sdkDest)) {
    rmSync(sdkDest, { recursive: true, force: true });
  }
  cpSync(sdkSource, sdkDest, { recursive: true, dereference: true });

  const pkg = platformBinaryPkg(config);
  const binSource = join(rootDir, 'node_modules', '@anthropic-ai', pkg);
  if (!existsSync(binSource)) {
    // Cross-arch build (e.g. x64 on an arm64 host): bun install only fetched the host's binary.
    const rootPkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf-8')) as { dependencies: Record<string, string> };
    fetchNpmPackage(rootDir, `@anthropic-ai/${pkg}`, rootPkg.dependencies['@anthropic-ai/claude-agent-sdk']!, binSource);
  }

  const aliasDest = join(sdkScope, 'claude-agent-sdk-binary');
  console.log(`Staging SDK native binary (${pkg}) as claude-agent-sdk-binary alias...`);
  if (existsSync(aliasDest)) {
    rmSync(aliasDest, { recursive: true, force: true });
  }
  cpSync(binSource, aliasDest, { recursive: true, dereference: true });
}

/**
 * Verify the native binary was copied correctly (real file, expected size).
 * Since SDK 0.2.113 the binary is ~210 MB; anything under 50 MB is suspect.
 */
export function verifySDKCopy(config: BuildConfig): void {
  const { electronDir } = config;
  const binaryPath = join(
    electronDir,
    'node_modules', '@anthropic-ai', 'claude-agent-sdk-binary',
    nativeBinaryName(config),
  );

  if (!existsSync(binaryPath)) {
    throw new Error(`SDK verification failed: native binary not found at ${binaryPath}`);
  }

  const stats = lstatSync(binaryPath);
  if (stats.isSymbolicLink()) {
    throw new Error('SDK verification failed: native binary is a symlink (should be real file)');
  }

  const size = stats.size;
  if (size < 50_000_000) {
    throw new Error(`SDK verification failed: native binary too small (${size} bytes, expected ~210 MB)`);
  }

  console.log(`  SDK copy verified: native binary is ${(size / 1024 / 1024).toFixed(1)} MB`);
}

/**
 * Copy @vscode/ripgrep into the staged node_modules. Replaces the previous
 * `vendor/ripgrep/<platform>/rg` shipped by the SDK before 0.2.113.
 */
export function copyRipgrep(config: BuildConfig, hostArch: string = process.arch): void {
  const { rootDir, electronDir } = config;
  const rgSource = join(rootDir, 'node_modules', '@vscode', 'ripgrep');
  const binaryName = config.platform === 'win32' ? 'rg.exe' : 'rg';
  const rgBinary = join(rgSource, 'bin', binaryName);

  if (!existsSync(rgSource) || !existsSync(rgBinary)) {
    throw new Error(
      `@vscode/ripgrep not installed or postinstall did not run. ` +
      `Run 'bun install' and 'bun pm trust @vscode/ripgrep'.`,
    );
  }

  const rgScope = join(electronDir, 'node_modules', '@vscode');
  const rgDest = join(rgScope, 'ripgrep');
  console.log('Copying @vscode/ripgrep...');
  mkdirSync(rgScope, { recursive: true });
  if (existsSync(rgDest)) {
    rmSync(rgDest, { recursive: true, force: true });
  }
  cpSync(rgSource, rgDest, { recursive: true, dereference: true });

  if (config.arch !== hostArch) {
    // Cross-arch build: bun install fetched ripgrep for this machine, not the target.
    downloadRipgrepPrebuilt(config, join(rgDest, 'bin'));
  }
}

/** ripgrep version @vscode/ripgrep's postinstall downloads (lib/postinstall.js VERSION). */
export function ripgrepPrebuiltVersion(rootDir: string): string {
  const postinstall = join(rootDir, 'node_modules', '@vscode', 'ripgrep', 'lib', 'postinstall.js');
  const match = existsSync(postinstall) ? /const VERSION = '([^']+)'/.exec(readFileSync(postinstall, 'utf-8')) : null;
  return match?.[1] ?? 'v15.0.1';
}

/** microsoft/ripgrep-prebuilt asset for a target (same choice as @vscode/ripgrep's postinstall). */
export function ripgrepPrebuiltAsset(platform: Platform, arch: Arch, version: string): string {
  const target =
    platform === 'darwin' ? (arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin')
    : platform === 'win32' ? (arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc')
    : (arch === 'arm64' ? 'aarch64-unknown-linux-musl' : 'x86_64-unknown-linux-musl');
  return `ripgrep-${version}-${target}.${platform === 'win32' ? 'zip' : 'tar.gz'}`;
}

function downloadRipgrepPrebuilt(config: BuildConfig, binDir: string): void {
  const version = ripgrepPrebuiltVersion(config.rootDir);
  const asset = ripgrepPrebuiltAsset(config.platform, config.arch, version);
  const url = `https://github.com/microsoft/ripgrep-prebuilt/releases/download/${version}/${asset}`;
  console.log(`  Cross-arch build: downloading ${asset}...`);
  const temp = join(config.rootDir, '.build', 'ripgrep-download');
  rmSync(temp, { recursive: true, force: true });
  mkdirSync(temp, { recursive: true });
  try {
    const archive = join(temp, asset);
    execFileSync('curl', curlDownloadArgs(url, archive), { stdio: 'inherit' });
    if (asset.endsWith('.zip')) {
      execSync(`powershell -NoProfile -Command "Expand-Archive -LiteralPath '${archive}' -DestinationPath '${temp}' -Force"`, { stdio: 'inherit' });
    } else {
      execSync(`tar -xzf "${archive}" -C "${temp}"`, { stdio: 'inherit' });
    }
    const binaryName = config.platform === 'win32' ? 'rg.exe' : 'rg';
    const extracted = findFileRecursive(temp, binaryName);
    if (!extracted) throw new Error(`${binaryName} not found in ${asset}`);
    rmSync(binDir, { recursive: true, force: true });
    mkdirSync(binDir, { recursive: true });
    copyFileSync(extracted, join(binDir, binaryName));
    if (config.platform !== 'win32') execSync(`chmod +x "${join(binDir, binaryName)}"`);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/**
 * Copy node-pty (session terminals): the loader package plus the target's
 * prebuilt binaries package (@lydell/node-pty-<platform>-<arch>). A cross-arch
 * build fetches the binaries package from npm. electron-builder.yml ships
 * apps/electron/node_modules/@lydell as an extraResource.
 */
export function copyNodePty(config: BuildConfig): void {
  const { rootDir, electronDir, platform, arch } = config;
  const scopeSource = join(rootDir, 'node_modules', '@lydell');
  const loader = join(scopeSource, 'node-pty');
  if (!existsSync(loader)) {
    throw new Error(`@lydell/node-pty not installed at ${loader}. Run 'bun install' first.`);
  }
  const binPkg = `node-pty-${platform}-${arch}`;
  const dest = join(electronDir, 'node_modules', '@lydell');
  console.log(`Copying @lydell/node-pty + ${binPkg}...`);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  cpSync(loader, join(dest, 'node-pty'), { recursive: true, dereference: true });

  const binSource = join(scopeSource, binPkg);
  if (existsSync(binSource)) {
    cpSync(binSource, join(dest, binPkg), { recursive: true, dereference: true });
  } else {
    const appPkg = JSON.parse(readFileSync(join(electronDir, 'package.json'), 'utf-8')) as { dependencies: Record<string, string> };
    fetchNpmPackage(rootDir, `@lydell/${binPkg}`, appPkg.dependencies['@lydell/node-pty']!, join(dest, binPkg));
  }
  if (!existsSync(join(dest, binPkg, 'prebuilds'))) {
    throw new Error(`node-pty prebuilt binaries missing at ${join(dest, binPkg, 'prebuilds')}`);
  }
}

/**
 * Copy the TypeScript/JavaScript language server (#28) and the TypeScript it falls back to when
 * a folder has none: typescript-language-server (one bundled file) and typescript's package.json
 * and lib/. They run on the app's own runtime (Electron as Node). electron-builder.yml ships
 * them from apps/electron/node_modules as extraResources.
 */
export function copyLanguageServers(config: BuildConfig): void {
  const { rootDir, electronDir } = config;
  const dest = join(electronDir, 'node_modules');
  for (const [name, parts] of [
    ['typescript-language-server', ['package.json', 'LICENSE', 'lib']],
    ['typescript', ['package.json', 'LICENSE.txt', 'ThirdPartyNoticeText.txt', 'lib']],
  ] as const) {
    const source = join(rootDir, 'node_modules', name);
    if (!existsSync(join(source, 'package.json'))) {
      throw new Error(`${name} not installed at ${source}. Run 'bun install' first.`);
    }
    const target = join(dest, name);
    console.log(`Copying ${name}...`);
    rmSync(target, { recursive: true, force: true });
    mkdirSync(target, { recursive: true });
    for (const part of parts) {
      if (existsSync(join(source, part))) cpSync(join(source, part), join(target, part), { recursive: true, dereference: true });
    }
  }
}

/**
 * Copy network interceptor source files (Anthropic — runs under Bun via --preload)
 */
export function copyInterceptor(config: BuildConfig): void {
  const { rootDir, electronDir } = config;

  const sharedSrcDir = join('packages', 'shared', 'src');
  const sourceDir = join(rootDir, sharedSrcDir);
  const destDir = join(electronDir, sharedSrcDir);

  const interceptorSource = join(sourceDir, 'unified-network-interceptor.ts');
  if (!existsSync(interceptorSource)) {
    throw new Error(`Interceptor not found at ${interceptorSource}`);
  }

  console.log('Copying interceptor...');
  mkdirSync(destDir, { recursive: true });
  copyFileSync(interceptorSource, join(destDir, 'unified-network-interceptor.ts'));

  // Also copy shared infrastructure (imported by unified-network-interceptor.ts at runtime)
  const commonSource = join(sourceDir, 'interceptor-common.ts');
  if (existsSync(commonSource)) {
    copyFileSync(commonSource, join(destDir, 'interceptor-common.ts'));
  }

  // Copy request utilities (imported by unified-network-interceptor.ts)
  const requestUtilsSource = join(sourceDir, 'interceptor-request-utils.ts');
  if (existsSync(requestUtilsSource)) {
    copyFileSync(requestUtilsSource, join(destDir, 'interceptor-request-utils.ts'));
  }

  // Copy feature flags (imported by unified-network-interceptor.ts for fast mode / source templates)
  const featureFlagsSource = join(sourceDir, 'feature-flags.ts');
  if (existsSync(featureFlagsSource)) {
    copyFileSync(featureFlagsSource, join(destDir, 'feature-flags.ts'));
  }
}

/**
 * Verify the unified interceptor CJS bundle exists (runs under Node.js via --require)
 * Built by `bun run build:interceptor` into apps/electron/dist/
 */
export function copyInterceptorBundle(config: BuildConfig): void {
  const { electronDir } = config;

  const source = join(electronDir, 'dist', 'interceptor.cjs');
  if (!existsSync(source)) {
    console.warn('Warning: Interceptor bundle not found at', source, '— tool metadata will be unavailable for Pi sessions');
    return;
  }

  // Already in dist/ which is included in the packaged app — just verify it exists
  console.log('Interceptor bundle verified at:', source);
}

/**
 * Map our Platform type to koffi's directory naming convention.
 * koffi uses: darwin_arm64, darwin_x64, linux_x64, win32_x64, etc.
 */
function koffiPlatformDir(platform: Platform, arch: Arch): string {
  return `${platform}_${arch}`;
}

/**
 * Copy Pi Agent Server to packaged app resources.
 *
 * The bun build uses --external koffi so the bare import resolves through
 * node_modules at runtime. We copy the koffi npm package next to index.js
 * with only the target platform's native binary (~4MB instead of ~80MB).
 */
export function copyPiAgentServer(config: BuildConfig): void {
  const { rootDir, electronDir, platform, arch } = config;

  const piSourceDir = join(rootDir, 'packages', 'pi-agent-server', 'dist');
  const piDestDir = join(electronDir, 'resources', 'pi-agent-server');

  if (!existsSync(join(piSourceDir, 'index.js'))) {
    console.warn(`Warning: Pi agent server not found at ${piSourceDir}/index.js. Pi SDK sessions will not work.`);
    return;
  }

  console.log('Copying Pi Agent Server...');
  mkdirSync(piDestDir, { recursive: true });

  // 1. Copy index.js
  copyFileSync(join(piSourceDir, 'index.js'), join(piDestDir, 'index.js'));

  // 2. Copy koffi npm package (external import, resolved via node_modules at runtime)
  const koffiSource = join(rootDir, 'node_modules', 'koffi');

  if (!existsSync(koffiSource)) {
    console.warn('  Warning: koffi not found in node_modules. Pi SDK sessions may not work.');
    return;
  }

  const koffiDest = join(piDestDir, 'node_modules', 'koffi');
  mkdirSync(koffiDest, { recursive: true });

  // Copy koffi JS files
  for (const entry of ['package.json', 'index.js', 'indirect.js', 'index.d.ts', 'lib']) {
    const src = join(koffiSource, entry);
    if (existsSync(src)) {
      cpSync(src, join(koffiDest, entry), { recursive: true });
    }
  }

  // Copy only the target platform's native binary
  const targetDir = koffiPlatformDir(platform, arch);
  const nativeSrc = join(koffiSource, 'build', 'koffi', targetDir);
  const nativeDest = join(koffiDest, 'build', 'koffi', targetDir);

  if (existsSync(nativeSrc)) {
    mkdirSync(nativeDest, { recursive: true });
    cpSync(nativeSrc, nativeDest, { recursive: true });
    const size = lstatSync(join(nativeSrc, readdirSync(nativeSrc)[0])).size;
    console.log(`  Copied index.js + koffi/${targetDir} (${(size / 1024 / 1024).toFixed(1)}MB)`);
  } else {
    console.warn(`  Warning: koffi native binary not found for ${targetDir}`);
    cpSync(join(koffiSource, 'build'), join(koffiDest, 'build'), { recursive: true });
    console.log('  Copied index.js + koffi (all platforms as fallback)');
  }
}

/**
 * Build the Pi agent server subprocess.
 * Shared across all platforms to avoid drift.
 */
export function buildSubprocessServers(config: BuildConfig): void {
  const { rootDir } = config;

  const piDir = join(rootDir, 'packages', 'pi-agent-server');
  const piOut = join(piDir, 'dist', 'index.js');

  console.log('Building Pi agent server...');

  // Pi agent server uses --target=bun --format=esm because its Pi SDK deps are ESM-only.
  // --target=node --format=cjs leaves ESM deps as external require() calls that fail at runtime.
  // koffi is marked external because it's a native N-API module — bun can't inline .node binaries
  // and inlining its JS breaks the native binary resolution paths.
  // Optional: skip if package directory is missing (e.g., not synced to OSS).
  if (existsSync(join(piDir, 'src'))) {
    mkdirSync(join(piDir, 'dist'), { recursive: true });
    execSync(
      `bun build ${join(piDir, 'src', 'index.ts')} --outdir ${join(piDir, 'dist')} --target bun --format esm --external koffi`,
      { cwd: rootDir, stdio: 'inherit', shell: true }
    );
    if (!existsSync(piOut)) {
      throw new Error(`Pi agent server output not found at ${piOut}`);
    }
  } else {
    console.warn('Warning: Pi agent server package not found. Pi SDK sessions will not work.');
  }
}

/**
 * Verify the Pi agent server is present in packaged resources.
 */
export function verifySubprocessServersExist(config: BuildConfig): void {
  const { electronDir } = config;

  const piPath = join(electronDir, 'resources', 'pi-agent-server', 'index.js');

  if (!existsSync(piPath)) {
    console.warn(`Warning: Pi agent server not found at ${piPath}. Pi SDK sessions will not work.`);
  }
}

/**
 * Build the Electron app (main, preload, renderer)
 */
export async function buildElectronApp(config: BuildConfig): Promise<void> {
  const { rootDir } = config;

  console.log('Building Electron app...');
  await $`cd ${rootDir} && bun run electron:build`;
}

/**
 * Load environment variables from .env file
 */
export async function loadEnvFile(config: BuildConfig): Promise<void> {
  const envPath = join(config.rootDir, '.env');

  if (existsSync(envPath)) {
    const content = await Bun.file(envPath).text();
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        const [key, ...valueParts] = trimmed.split('=');
        if (key && valueParts.length > 0) {
          const value = valueParts.join('=').replace(/^["']|["']$/g, '');
          process.env[key] = value;
        }
      }
    }
  }
}

/**
 * The problems of an artifact kit folder as it ships (ART-09, ART-66): every file its manifest.json lists
 * is there with the manifest's sha256, the React app modules (`app/*.mjs`) included. Empty when complete.
 */
export function artifactKitProblems(kitDir: string): string[] {
  const manifestPath = join(kitDir, 'manifest.json');
  if (!existsSync(manifestPath)) return [`no artifact kit at ${kitDir}`];
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { files: Array<{ file: string; sha256: string }> };
  const problems: string[] = [];
  for (const entry of manifest.files) {
    const path = join(kitDir, ...entry.file.split('/'));
    if (!existsSync(path)) {
      problems.push(`kit:${entry.file} is missing`);
      continue;
    }
    const sha = createHash('sha256').update(readFileSync(path)).digest('hex');
    if (sha !== entry.sha256) problems.push(`kit:${entry.file} has sha256 ${sha}, the manifest says ${entry.sha256}`);
  }
  if (!manifest.files.some(entry => entry.file.startsWith('app/'))) problems.push('the manifest lists no app modules (kit:app/react.mjs ...)');
  return problems;
}

/**
 * Checks the artifact kit inside a packaged app: `appPath` is the packaged app's `app` folder
 * (`<unpacked>/resources/app`, or `Contents/Resources/app` in a macOS .app). Throws when a file is
 * missing or changed, so a build without the kit's libraries never ships.
 */
export function verifyPackagedArtifactKit(appPath: string): void {
  const kitDir = join(appPath, 'dist', 'resources', 'artifact-kit');
  const problems = artifactKitProblems(kitDir);
  if (problems.length) {
    throw new Error(`CRITICAL: the packaged artifact kit is incomplete (${kitDir}):\n  ${problems.join('\n  ')}`);
  }
  console.log(`  Artifact kit bundled: every manifest file, React app modules included`);
  // ART-67: the app artifact compiler runs from these two files beside main.cjs on every platform
  for (const file of ['app-build-worker.mjs', 'esbuild.wasm']) {
    if (!existsSync(join(appPath, 'dist', file))) {
      throw new Error(`CRITICAL: the app compiler's ${file} is missing from the packaged app (${join(appPath, 'dist')})`);
    }
  }
  console.log(`  App compiler bundled: app-build-worker.mjs and esbuild.wasm`);
}
