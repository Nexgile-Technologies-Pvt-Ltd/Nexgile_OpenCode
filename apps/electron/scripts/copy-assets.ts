/**
 * Cross-platform asset copy script.
 *
 * Copies apps/electron/resources/ (desktop packaging: icons, tray, bin wrappers, release notes, ...)
 * and packages/agent-resources/resources/ (what the agent reads: docs, themes, permissions, skills,
 * the artifact kit, document tools, ...; FND-05) into dist/resources/, so the packaged layout is
 * dist/resources/<folder> as before the move. A name in both folders stops the build.
 *
 * At Electron startup, setBundledAssetsRoot(__dirname) is called, and then
 * getBundledAssetsDir('docs') resolves to <__dirname>/resources/docs/, etc.
 *
 * Run: bun scripts/copy-assets.ts
 * The program for the terminal takes the same files into a folder of its own: `--resources-only --out=<folder>` (apps/terminal/scripts/build.ts).
 */

import { copyFileSync, mkdirSync } from 'fs';
import { join, resolve } from 'path';
import { collectDesktopLicences, reportCollect, writeCopiedFilesMeta } from '../../../scripts/licenses/collect.ts';
import { AGENT_RESOURCES_DIR, copyResources } from '../../../scripts/build/resource-copy.ts';

// Package files copied as they are into dist/resources (axe-core, Mermaid): recorded in
// dist/meta/copied-assets.json so THIRD_PARTY_LICENSES.txt lists their packages (DSK-14)
const copiedPackageFiles: string[] = [];
const RESOURCES = process.argv.find((arg) => arg.startsWith('--out='))?.slice('--out='.length) || join('dist', 'resources');

// Copy all resources. Each copied entry is replaced, not merged: a file removed from a source folder
// (e.g. an old release note) must not stay in an earlier build's dist/ and ship again. Other files
// under dist/resources (axe-core, …) stay.
try {
  copyResources(RESOURCES);
} catch (err) {
  console.error(`✗ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

console.log('✓ Copied apps/electron/resources/ and packages/agent-resources/resources/ → dist/resources/');

// Copy PowerShell parser script (for Windows command validation in Explore mode)
// Source: packages/shared/src/agent/powershell-parser.ps1
// Destination: dist/resources/powershell-parser.ps1
const psParserSrc = join('..', '..', 'packages', 'shared', 'src', 'agent', 'powershell-parser.ps1');
const psParserDest = join(RESOURCES, 'powershell-parser.ps1');
try {
  copyFileSync(psParserSrc, psParserDest);
  console.log('✓ Copied powershell-parser.ps1 → dist/resources/');
} catch (err) {
  // Only warn - PowerShell validation is optional on non-Windows platforms
  console.log('⚠ powershell-parser.ps1 copy skipped (not critical on non-Windows)');
}

// axe-core's page script for browser_tool's check-accessibility (BRW-14): bundled so the check works
// offline. Destination: dist/resources/axe-core/axe.min.js (with its licence)
try {
  const axeScript = require.resolve('axe-core/axe.min.js');
  const axeDir = join(RESOURCES, 'axe-core');
  mkdirSync(axeDir, { recursive: true });
  copyFileSync(axeScript, join(axeDir, 'axe.min.js'));
  copyFileSync(join(axeScript, '..', 'LICENSE'), join(axeDir, 'LICENSE'));
  copiedPackageFiles.push(axeScript);
  console.log('✓ Copied axe-core → dist/resources/axe-core/');
} catch (err) {
  console.log(`⚠ axe-core copy failed: check-accessibility will look for the installed package (${err instanceof Error ? err.message : String(err)})`);
}

// The Mermaid runtime that DB Architect and Code Architect copy beside the offline diagram pages
// they write (the Coding Agent's dist/vendor/mermaid.min.js; its path replaces
// {{NEXGILE_MERMAID_SCRIPT}} in their instructions). Destination: dist/resources/vendor/mermaid.min.js
try {
  const mermaidScript = require.resolve('mermaid/dist/mermaid.min.js');
  const vendorDir = join(RESOURCES, 'vendor');
  mkdirSync(vendorDir, { recursive: true });
  copyFileSync(mermaidScript, join(vendorDir, 'mermaid.min.js'));
  copyFileSync(join(mermaidScript, '..', '..', 'LICENSE'), join(vendorDir, 'mermaid.LICENSE'));
  copiedPackageFiles.push(mermaidScript);
  console.log('✓ Copied mermaid → dist/resources/vendor/');
} catch (err) {
  console.log(`⚠ mermaid copy failed: the architect modes will say the runtime is missing (${err instanceof Error ? err.message : String(err)})`);
}

// libheif (LGPL-3.0), HEIC decoding: its own file that a person can replace, never part of main.cjs (DSK-14, #441;
// scripts/build/libheif.ts). Destination: dist/resources/libheif/libheif-bundle.js (with its licence), which the
// main process's shim loads. A main.cjs that still contains it fails the build. `--resources-only` (the cloud runner
// image) skips it: the runner never loads main.cjs, and its installed libheif-js is already its own file.
if (!process.argv.includes('--resources-only')) {
  const { readFileSync, existsSync } = require('fs') as typeof import('fs');
  const { copyLibheif, libheifInputs, LIBHEIF_RESOURCE } = await import('../../../scripts/build/libheif.ts');
  const mainMeta = join('dist', 'meta', 'main.json');
  const bundled = existsSync(mainMeta) ? libheifInputs(JSON.parse(readFileSync(mainMeta, 'utf8'))) : [];
  if (bundled.length > 0) {
    console.error(`✗ libheif-js is bundled into main.cjs (${bundled.join(', ')}): the LGPL needs it as its own file. Build main.cjs with --alias:libheif-js/wasm-bundle=./src/main/shims/libheif-js.cjs (scripts/build/libheif.ts).`);
    process.exit(1);
  }
  try {
    copiedPackageFiles.push(copyLibheif(RESOURCES));
    console.log(`✓ Copied libheif → dist/resources/${LIBHEIF_RESOURCE}`);
  } catch (err) {
    console.error(`✗ libheif copy failed: HEIC images could not be decoded (${err instanceof Error ? err.message : String(err)})`);
    process.exit(1);
  }
}

// The artifact kit's files copied from installed dependencies (ART-09, #242): KaTeX and Mermaid, named in
// packages/agent-resources/resources/artifact-kit/manifest.json with `copiedFrom` (a path under node_modules) and the sha256 the
// copy must have. A mismatch fails the build: the kit: protocol would refuse the file at run time.
{
  const { createHash } = require('crypto') as typeof import('crypto');
  const { readFileSync } = require('fs') as typeof import('fs');
  const kitDir = join(RESOURCES, 'artifact-kit');
  const manifest = JSON.parse(readFileSync(join(AGENT_RESOURCES_DIR, 'artifact-kit', 'manifest.json'), 'utf8')) as {
    files: Array<{ file: string; copiedFrom?: string; sha256: string }>;
  };
  const copied = manifest.files.filter(entry => entry.copiedFrom);
  for (const entry of copied) {
    const from = require.resolve(entry.copiedFrom!);
    const bytes = readFileSync(from);
    const sha = createHash('sha256').update(bytes).digest('hex');
    if (sha !== entry.sha256) {
      console.error(`✗ artifact kit: ${entry.copiedFrom} has sha256 ${sha}, the manifest says ${entry.sha256} for ${entry.file}. Update the manifest with the dependency.`);
      process.exit(1);
    }
    const to = join(kitDir, ...entry.file.split('/'));
    mkdirSync(join(to, '..'), { recursive: true });
    copyFileSync(from, to);
  }
  console.log(`✓ Copied ${copied.length} artifact kit files (KaTeX, Mermaid) → dist/resources/artifact-kit/`);

  // The React libraries for app artifacts (ART-66, #308): built from the installed packages with esbuild
  // (scripts/artifact-kit-app.ts), one ES module each, checked against the manifest's sha256 like the
  // copied files. A mismatch fails the build: the kit: protocol would refuse the file at run time.
  const { writeAppModules, ARTIFACT_KIT_APP_ESBUILD } = await import('../../../scripts/artifact-kit-app.ts');
  const built = await writeAppModules(kitDir);
  for (const module of built) {
    const entry = manifest.files.find(item => item.file === module.file);
    if (!entry || entry.sha256 !== module.sha256) {
      console.error(`✗ artifact kit: ${module.file} built from ${module.library.package} ${module.library.version} with esbuild ${ARTIFACT_KIT_APP_ESBUILD} has sha256 ${module.sha256}, the manifest says ${entry?.sha256 ?? 'nothing'}. Run bun run artifacts:app-kit and commit the manifest with the dependency.`);
      process.exit(1);
    }
  }
  const kilobytes = built.reduce((sum, module) => sum + module.bytes.length, 0) / 1024;
  console.log(`✓ Built ${built.length} artifact kit app modules (React, ReactDOM, Lucide, Recharts, @nexgile/ui, @nexgile/artifact; ${kilobytes.toFixed(0)} KB) → dist/resources/artifact-kit/app/`);
}

// Licences and notices (DSK-14, #441): dist/licenses gets LICENSE, NOTICE, TRADEMARK.md, Electron's and
// Chromium's licences and THIRD_PARTY_LICENSES.txt, generated from this build's metafiles (dist/meta);
// electron-builder.yml ships the folder as resources/licenses. scripts/build.ts regenerates it with the
// licence policy after staging the extraResources packages, and check-notices.ts checks the packaged app.
// `--resources-only` (the cloud runner image, infra/Dockerfile.runner) skips it: that build has no Electron
// and no desktop metafiles, and the image carries its own notices and SBOM (infra/runner/README.md).
if (process.argv.includes('--resources-only')) {
  console.log('✓ Skipped the desktop licences (--resources-only)');
} else {
  const root = resolve('..', '..');
  writeCopiedFilesMeta(join('dist', 'meta', 'copied-assets.json'), root, copiedPackageFiles);
  const result = collectDesktopLicences({ root, entryDir: resolve('.'), outDir: resolve('dist', 'licenses'), target: `${process.platform}-${process.arch}` });
  if (reportCollect(result) !== 0) process.exit(1);
}
