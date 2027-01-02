/**
 * Marketplaces in the catalog (#64): each marketplace that is on becomes a
 * catalog registry (`marketplace:{id}`), so its plugins show in the Directory
 * with the marketplace as their source and install through the catalog.
 */

import { join } from 'path';
import { CONFIG_DIR } from '../config/paths.ts';
import type { LoadedRegistry } from '../catalog/registry.ts';
import type { MarketplaceSource, PluginCatalogEntry } from '../catalog/types.ts';
import { readPluginManifest } from '../plugins/manifest.ts';
import { toPluginName } from '../plugins/paths.ts';
import type { MarketplaceManifest, MarketplacePlugin } from './manifest.ts';
import {
  describeMarketplaceSource,
  isMarketplaceActive,
  marketplaceStatus,
  readMarketplace,
  resolveMarketplaces,
  syncMarketplace,
  usableMarketplacePlugins,
} from './storage.ts';

export { marketplaceStateKey } from './storage.ts';

/** Catalog registry id of a marketplace */
export const MARKETPLACE_REGISTRY_PREFIX = 'marketplace:';

export function marketplaceRegistryId(marketplaceId: string): string {
  return `${MARKETPLACE_REGISTRY_PREFIX}${marketplaceId}`;
}

/** The marketplace id of a catalog registry id, or null for other registries */
export function marketplaceIdOfRegistry(registryId: string | undefined): string | null {
  return registryId?.startsWith(MARKETPLACE_REGISTRY_PREFIX) ? registryId.slice(MARKETPLACE_REGISTRY_PREFIX.length) : null;
}

function entryId(name: string, taken: Set<string>): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'plugin';
  let id = base;
  let n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  taken.add(id);
  return id;
}

/** Name a plugin folder installs as: its manifest name, else the marketplace entry name */
export function marketplacePluginName(folder: string, plugin: Pick<MarketplacePlugin, 'name'>): string {
  try {
    const { declaredName } = readPluginManifest(folder);
    if (declaredName) return declaredName;
  } catch {
    // Fall back to the entry name
  }
  return toPluginName(plugin.name);
}

/** Catalog entries for a marketplace's plugins (plugins whose folder is missing are left out) */
export function marketplaceCatalogEntries(marketplaceId: string, manifest: MarketplaceManifest, root: string, source: MarketplaceSource['type']): PluginCatalogEntry[] {
  const taken = new Set<string>();
  return usableMarketplacePlugins(manifest, root, source).plugins.map((plugin): PluginCatalogEntry => {
    const base = {
      id: entryId(plugin.name, taken),
      kind: 'plugin' as const,
      name: plugin.name,
      description: plugin.description ?? '',
      publisher: plugin.author ?? manifest.owner,
      homepage: plugin.homepage,
      tags: plugin.tags,
      version: plugin.version,
    };
    if (plugin.source.type === 'relative') {
      const folder = plugin.source.path ? join(root, plugin.source.path) : root;
      return {
        ...base,
        pluginName: marketplacePluginName(folder, plugin),
        install: { type: 'marketplace', marketplace: marketplaceId, plugin: plugin.name, path: plugin.source.path },
      };
    }
    return { ...base, install: { type: 'git', url: plugin.source.url, ref: plugin.source.ref, path: plugin.source.path } };
  });
}

/**
 * Catalog registries for the marketplaces that are on. A marketplace is
 * downloaded the first time it is needed; `refresh` pulls the latest commit.
 */
export async function loadMarketplaceRegistries(options: { refresh?: boolean; configDir?: string } = {}): Promise<LoadedRegistry[]> {
  const configDir = options.configDir ?? CONFIG_DIR;
  const active = resolveMarketplaces(configDir).marketplaces.filter(isMarketplaceActive);
  await Promise.all(active.map(m => syncMarketplace(m, { refresh: options.refresh, configDir })));
  return active.map((m): LoadedRegistry => {
    const status = marketplaceStatus(m, configDir);
    const { manifest, root } = readMarketplace(m, configDir);
    const entries = manifest ? marketplaceCatalogEntries(m.id, manifest, root, m.source.type) : [];
    const skipped = status.warnings ?? [];
    const problems = [
      status.error,
      skipped.length > 0 ? `${skipped.length} plugins skipped: ${skipped.slice(0, 3).join('; ')}` : undefined,
    ].filter(Boolean);
    return {
      status: {
        id: marketplaceRegistryId(m.id),
        name: status.name,
        url: describeMarketplaceSource(m.source),
        kind: 'marketplace',
        builtin: m.origin === 'curated',
        managed: m.locked,
        enabled: true,
        entryCount: entries.length,
        commit: status.commit,
        fetchedAt: status.updatedAt,
        ...(problems.length > 0 ? { error: problems.join(' · ') } : {}),
        ...(status.error && status.cloned ? { fromCache: true } : {}),
      },
      entries,
    };
  });
}
