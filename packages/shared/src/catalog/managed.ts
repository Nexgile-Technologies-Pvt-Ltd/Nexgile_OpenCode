/**
 * Managed catalog settings (#63, #64, #66): what an organization enforces with
 * managed-catalog.json. Read from the file named by NEXGILE_MANAGED_CATALOG,
 * then a system folder, then the config folder.
 *
 * {
 *   "registries": [{ "id": "acme", "name": "Acme", "url": "https://…/registry.json" }],
 *   "includeBuiltin": true,
 *   "allowCustomRegistries": false,
 *   "marketplaces": [{ "name": "Acme plugins", "url": "acme/claude-plugins" }],
 *   "allowCustomMarketplaces": false,
 *   "includeCuratedMarketplaces": true,
 *   "blockedMarketplaces": ["someone/untrusted-plugins"],
 *   "security": { "allowOverride": false }
 * }
 */

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { CONFIG_DIR } from '../config/paths.ts';
import type { CatalogRegistryConfig, ManagedCatalogSettings, ManagedMarketplaceConfig } from './types.ts';

export const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Environment variable naming a managed catalog file */
export const MANAGED_CATALOG_ENV = 'NEXGILE_MANAGED_CATALOG';
export const MANAGED_CATALOG_FILE = 'managed-catalog.json';

export function isRegistryConfig(value: unknown): value is CatalogRegistryConfig {
  const v = value as CatalogRegistryConfig;
  return !!v && typeof v.id === 'string' && ID_PATTERN.test(v.id) && typeof v.url === 'string' && !!v.url.trim();
}

function asMarketplace(value: unknown): ManagedMarketplaceConfig | null {
  if (typeof value === 'string' && value.trim()) return { url: value.trim() };
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const url = typeof v.url === 'string' ? v.url.trim() : typeof v.source === 'string' ? v.source.trim() : '';
  if (!url) return null;
  const text = (key: string) => typeof v[key] === 'string' && (v[key] as string).trim() ? (v[key] as string).trim() : undefined;
  return { url, id: text('id'), name: text('name'), ref: text('ref') };
}

/** System-wide places an organization can put managed-catalog.json */
function systemManagedPaths(): string[] {
  if (process.platform === 'darwin') return ['/Library/Application Support/Nexgile/' + MANAGED_CATALOG_FILE];
  if (process.platform === 'win32') return [join(process.env.ProgramData ?? 'C:\\ProgramData', 'Nexgile', MANAGED_CATALOG_FILE)];
  return ['/etc/nexgile/' + MANAGED_CATALOG_FILE];
}

/** Read managed catalog settings: NEXGILE_MANAGED_CATALOG, then the system folder, then the config folder */
export function readManagedCatalogSettings(configDir: string = CONFIG_DIR): ManagedCatalogSettings | null {
  const candidates = [
    process.env[MANAGED_CATALOG_ENV],
    ...systemManagedPaths(),
    join(configDir, MANAGED_CATALOG_FILE),
  ].filter((p): p is string => !!p);
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    try {
      const raw = JSON.parse(readFileSync(path, 'utf-8')) as Record<string, unknown>;
      const bool = (key: string) => typeof raw[key] === 'boolean' ? raw[key] as boolean : undefined;
      return {
        path,
        registries: Array.isArray(raw.registries)
          ? (raw.registries as unknown[]).filter(isRegistryConfig).map(r => ({ ...r, enabled: true }))
          : [],
        includeBuiltin: bool('includeBuiltin'),
        allowCustomRegistries: bool('allowCustomRegistries'),
        security: raw.security && typeof raw.security === 'object' && typeof (raw.security as Record<string, unknown>).allowOverride === 'boolean'
          ? { allowOverride: (raw.security as Record<string, unknown>).allowOverride as boolean }
          : undefined,
        marketplaces: Array.isArray(raw.marketplaces)
          ? (raw.marketplaces as unknown[]).map(asMarketplace).filter((m): m is ManagedMarketplaceConfig => !!m)
          : undefined,
        allowCustomMarketplaces: bool('allowCustomMarketplaces'),
        includeCuratedMarketplaces: bool('includeCuratedMarketplaces'),
        blockedMarketplaces: Array.isArray(raw.blockedMarketplaces)
          ? (raw.blockedMarketplaces as unknown[]).filter((b): b is string => typeof b === 'string' && !!b.trim()).map(b => b.trim())
          : undefined,
        includeLiveRegistries: bool('includeLiveRegistries'),
        blockedMcpServers: Array.isArray(raw.blockedMcpServers)
          ? (raw.blockedMcpServers as unknown[]).filter((b): b is string => typeof b === 'string' && !!b.trim()).map(b => b.trim())
          : undefined,
      };
    } catch {
      continue;
    }
  }
  return null;
}
