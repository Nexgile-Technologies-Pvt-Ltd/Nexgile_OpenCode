/**
 * Scan policy (#66). An organization sets it in managed-catalog.json:
 * `{ "security": { "allowOverride": false } }` stops users from installing a
 * plugin or skill with critical findings, even with "Install anyway".
 */

import { CONFIG_DIR } from '../config/paths.ts';
import { readManagedCatalogSettings } from '../catalog/registry.ts';
import type { ScanPolicy } from './types.ts';

export function readScanPolicy(configDir: string = CONFIG_DIR): ScanPolicy {
  const managed = readManagedCatalogSettings(configDir);
  return { allowOverride: managed?.security?.allowOverride ?? true };
}
