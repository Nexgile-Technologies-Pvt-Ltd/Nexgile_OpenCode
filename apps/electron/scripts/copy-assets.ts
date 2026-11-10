/**
 * Cross-platform asset copy script.
 *
 * Copies the resources/ directory to dist/resources/.
 * All bundled assets (docs, themes, permissions, tool-icons) now live in resources/
 * which electron-builder handles natively via directories.buildResources.
 *
 * At Electron startup, setBundledAssetsRoot(__dirname) is called, and then
 * getBundledAssetsDir('docs') resolves to <__dirname>/resources/docs/, etc.
 *
 * Run: bun scripts/copy-assets.ts
 */

import { cpSync, copyFileSync, mkdirSync } from 'fs';
import { join } from 'path';

// Copy all resources (icons, themes, docs, permissions, tool-icons, etc.)
cpSync('resources', 'dist/resources', { recursive: true });

console.log('✓ Copied resources/ → dist/resources/');

// Copy PowerShell parser script (for Windows command validation in Explore mode)
// Source: packages/shared/src/agent/powershell-parser.ps1
// Destination: dist/resources/powershell-parser.ps1
const psParserSrc = join('..', '..', 'packages', 'shared', 'src', 'agent', 'powershell-parser.ps1');
const psParserDest = join('dist', 'resources', 'powershell-parser.ps1');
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
  const axeDir = join('dist', 'resources', 'axe-core');
  mkdirSync(axeDir, { recursive: true });
  copyFileSync(axeScript, join(axeDir, 'axe.min.js'));
  copyFileSync(join(axeScript, '..', 'LICENSE'), join(axeDir, 'LICENSE'));
  console.log('✓ Copied axe-core → dist/resources/axe-core/');
} catch (err) {
  console.log(`⚠ axe-core copy failed: check-accessibility will look for the installed package (${err instanceof Error ? err.message : String(err)})`);
}
