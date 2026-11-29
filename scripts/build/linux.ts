/**
 * Linux-specific build logic (issue #5; packages for every distribution: issue #88)
 *
 * One run builds every Linux format for one architecture (x64 or arm64):
 *
 *   Nexgile-Code-<arch>.AppImage  any distribution, installs per user (install-app.sh)
 *   Nexgile-Code-<arch>.deb       Ubuntu, Debian, Linux Mint (+ AppArmor profile)
 *   Nexgile-Code-<arch>.rpm       Fedora, RHEL, openSUSE
 *   Nexgile-Code-<arch>.pacman    Arch Linux
 *
 * plus the electron-updater feed (latest-linux.yml for x64, latest-linux-arm64.yml
 * for arm64) listing all four. An installed app updates in the format it was
 * installed with (electron-builder writes resources/package-type into deb/rpm/pacman).
 *
 * The .rpm needs rpmbuild and the .pacman needs bsdtar on the build machine
 * (apt install rpm libarchive-tools). arm64 packages can be built on an x64
 * machine: the arm64 Electron, Agent SDK binary, node-pty, Bun and uv are downloaded.
 *
 * With NEXGILE_LINUX_GPG_PRIVATE_KEY set, the .rpm is signed (rpm --addsign) and
 * the feed is updated with the signed file's checksum (scripts/release/linux-signing.ts).
 */

import { $ } from 'bun';
import { spawnSync } from 'child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'fs';
import { join } from 'path';
import { verifyPackagedArtifactKit, type Arch, type BuildConfig } from './common';
import { linuxFeedFileName } from '../release/feed';

/** Folder name under /opt (and AppArmor profile name) of the Linux packages: no spaces. */
export const LINUX_INSTALL_NAME = 'nexgile-code';

/** Package formats built for Linux, in the order they are listed in docs. */
export const LINUX_PACKAGE_FORMATS = ['AppImage', 'deb', 'rpm', 'pacman'] as const;
export type LinuxPackageFormat = (typeof LINUX_PACKAGE_FORMATS)[number];

/** File name of one Linux package, e.g. Nexgile-Code-arm64.deb. */
export function linuxArtifactName(arch: Arch, format: LinuxPackageFormat): string {
  return `Nexgile-Code-${arch}.${format}`;
}

/** electron-builder's unpacked app folder for an architecture. */
export function linuxUnpackedDir(arch: Arch): string {
  return arch === 'x64' ? 'linux-unpacked' : `linux-${arch}-unpacked`;
}

/** Tools electron-builder needs on this machine for the formats, with the apt package that has them. */
export function missingLinuxBuildTools(has: (tool: string) => boolean = commandExists): string[] {
  const missing: string[] = [];
  if (!has('rpmbuild')) missing.push('rpmbuild (apt install rpm / dnf install rpm-build), needed for the .rpm');
  if (!has('bsdtar')) missing.push('bsdtar (apt install libarchive-tools / dnf install bsdtar), needed for the .pacman');
  // fpm packs the .pacman with `tar --zstd`, which runs zstd
  if (!has('zstd')) missing.push('zstd (apt install zstd / dnf install zstd), needed for the .pacman');
  return missing;
}

function commandExists(tool: string): boolean {
  return spawnSync('sh', ['-c', `command -v ${tool}`], { stdio: 'ignore' }).status === 0;
}

/**
 * Verify SDK native binary is bundled in the packaged Linux app.
 * Since SDK 0.2.113 the SDK ships a per-platform native binary instead of cli.js.
 */
export function verifyPackagedSDK(unpackedPath: string, _arch: Arch): void {
  const appPath = join(unpackedPath, 'resources', 'app');
  const binaryPath = join(
    appPath,
    'node_modules', '@anthropic-ai', 'claude-agent-sdk-binary', 'claude',
  );

  if (!existsSync(binaryPath)) {
    throw new Error(`CRITICAL: SDK native binary not bundled! Expected at: ${binaryPath}`);
  }

  const stats = statSync(binaryPath);
  if (stats.size < 50_000_000) {
    throw new Error(`CRITICAL: SDK native binary too small (${stats.size} bytes, expected ~210 MB)`);
  }

  console.log(`  SDK bundled: claude binary is ${(stats.size / 1024 / 1024).toFixed(1)} MB`);
}

/** ELF machine field of a file (62 = x86-64, 183 = AArch64), or null when it is not ELF. */
export function elfMachine(path: string): number | null {
  const head = readFileSync(path).subarray(0, 20);
  if (head.subarray(0, 4).toString('latin1') !== '\x7fELF') return null;
  return head.readUInt16LE(18);
}

const ELF_MACHINE: Record<Arch, number> = { x64: 62, arm64: 183 };

/**
 * Check that the native programs in the packaged app are built for the target
 * architecture (a cross-arch build must not ship the build machine's binaries).
 */
export function verifyPackagedArch(unpackedPath: string, arch: Arch): void {
  const app = join(unpackedPath, 'resources', 'app');
  const binaries = [
    join(unpackedPath, 'nexgile-code'),
    join(app, 'node_modules', '@anthropic-ai', 'claude-agent-sdk-binary', 'claude'),
    join(app, 'vendor', 'bun', 'bun'),
    join(app, 'resources', 'bin', `linux-${arch}`, 'uv'),
    join(app, 'node_modules', '@vscode', 'ripgrep', 'bin', 'rg'),
  ];
  const problems: string[] = [];
  for (const binary of binaries) {
    if (!existsSync(binary)) {
      problems.push(`${binary} is missing`);
      continue;
    }
    const machine = elfMachine(binary);
    if (machine !== ELF_MACHINE[arch]) problems.push(`${binary} is built for ELF machine ${machine}, not ${arch}`);
  }
  if (problems.length) throw new Error(`The packaged app is not a ${arch} app:\n  - ${problems.join('\n  - ')}`);
  console.log(`  Native programs are ${arch} builds`);
}

/**
 * Package the Linux app with electron-builder
 */
export async function packageLinux(config: BuildConfig): Promise<string> {
  const { arch, electronDir } = config;
  const releaseDir = join(electronDir, 'release');

  const missingTools = missingLinuxBuildTools();
  if (missingTools.length) {
    throw new Error(`Missing build tools for the Linux packages:\n  - ${missingTools.join('\n  - ')}`);
  }

  console.log('Packaging app with electron-builder...');

  // electron-builder names x64 packages "x86_64" (AppImage, rpm) or "amd64" (deb); name
  // every file with our arch so the feed, the installers and the docs all match
  // (Nexgile-Code-x64.AppImage, Nexgile-Code-arm64.deb, ...).
  //
  // The packages install to /opt/<productName>. "Nexgile Code" has a space, and
  // Chromium's setuid sandbox (used where unprivileged user namespaces are off:
  // hardened kernels, containers) cannot start from a path with a space: the zygote
  // fails with "LaunchProcess: failed to execvp: /opt/Nexgile". So Linux builds use
  // the file-system name nexgile-code (/opt/nexgile-code); the menu entry and window
  // keep the name "Nexgile Code" (linux.desktop.entry in electron-builder.yml).
  const builderArgs = [
    '--linux', `--${arch}`,
    `-c.linux.artifactName=Nexgile-Code-${arch}.\${ext}`,
    `-c.productName=${LINUX_INSTALL_NAME}`,
    ...(config.builderArgs ?? []),
  ];
  await $`cd ${electronDir} && npx electron-builder --config electron-builder.yml ${builderArgs}`;

  // Verify SDK is bundled in the unpacked app before checking artifacts
  const unpackedPath = join(releaseDir, linuxUnpackedDir(arch));
  if (!existsSync(unpackedPath)) {
    throw new Error(`${unpackedPath} not found after packaging`);
  }
  console.log('Verifying SDK in packaged app...');
  verifyPackagedSDK(unpackedPath, arch);
  verifyPackagedArtifactKit(join(unpackedPath, 'resources', 'app'));
  verifyPackagedArch(unpackedPath, arch);

  const missing = LINUX_PACKAGE_FORMATS.map(format => linuxArtifactName(arch, format)).filter(name => !existsSync(join(releaseDir, name)));
  if (missing.length) {
    console.error('Contents of release directory:');
    await $`ls -la ${releaseDir}`;
    throw new Error(`Expected packages not found: ${missing.join(', ')}`);
  }
  const feedName = linuxFeedFileName(arch);
  const feedPath = join(releaseDir, feedName);
  if (!existsSync(feedPath)) {
    throw new Error(`${feedName} was not generated (needed for auto-updates)`);
  }
  const feed = readFileSync(feedPath, 'utf-8');
  const unlisted = LINUX_PACKAGE_FORMATS.map(format => linuxArtifactName(arch, format)).filter(name => !feed.includes(`url: ${name}`));
  if (unlisted.length) {
    throw new Error(`${feedName} does not list ${unlisted.join(', ')}; installed packages could not update`);
  }

  const { signLinuxPackages } = await import('../release/linux-signing');
  const signed = await signLinuxPackages(releaseDir, arch, process.env);
  if (signed.length) {
    // The signature changes the file, so the feed's checksum must follow.
    writeFileSync(feedPath, await refreshFeedChecksums(feed, releaseDir, signed));
  }

  console.log(`\n=== Build Complete ===`);
  for (const format of LINUX_PACKAGE_FORMATS) {
    const path = join(releaseDir, linuxArtifactName(arch, format));
    console.log(`${format.padEnd(8)} ${path} (${(statSync(path).size / 1024 / 1024).toFixed(2)} MB)`);
  }
  console.log(`Feed     ${feedPath}`);

  return join(releaseDir, linuxArtifactName(arch, 'AppImage'));
}

/** Recompute size and sha512 of the given files in an electron-updater feed. */
export async function refreshFeedChecksums(feedText: string, dir: string, names: string[]): Promise<string> {
  const { parseFeed, stringifyFeed, hashFile } = await import('../release/feed');
  const feed = parseFeed(feedText, 'feed');
  for (const file of feed.files) {
    if (!names.includes(file.url)) continue;
    const path = join(dir, file.url);
    file.size = statSync(path).size;
    file.sha512 = await hashFile(path, 'sha512', 'base64');
  }
  if (feed.path && names.includes(feed.path)) {
    feed.sha512 = feed.files.find(f => f.url === feed.path)!.sha512;
  }
  return stringifyFeed(feed);
}
