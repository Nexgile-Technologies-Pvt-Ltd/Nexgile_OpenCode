/**
 * The MCP marketplace (MCP-01, #166): MCP servers from the live registries
 * (official MCP Registry, Smithery) merged with the MCP servers of the
 * curated registry and the user's and organization's registries (#63).
 *
 * The first page starts with the matching servers of those registries (they
 * are small and loaded whole), followed by a page of each live registry;
 * Load more continues the live registries only. Entries an organization
 * hides (managed catalog `blockedMcpServers`, managed settings
 * `allowedMcpServers`) never appear.
 */

import { matchesSearchQuery, normalizeSearchText, searchItems } from '../search/text.ts';
import { CONFIG_DIR } from '../config/paths.ts';
import { getManagedSettings } from '../managed-settings/loader.ts';
import { categorizeMcpEntry, matchesMcpCategory } from './categories.ts';
import { catalogSourceSlugs, catalogKey } from './install.ts';
import {
  LIVE_REGISTRY_NAMES,
  inferMcpRuntime,
  invalidateLiveRegistryCache,
  isMcpEntryBlocked,
  searchLiveRegistries,
} from './live.ts';
import { getCatalogSettingsView, loadCatalogRegistries } from './registry.ts';
import type {
  CatalogListingEntry,
  McpCatalogEntry,
  McpInstallSummary,
  McpMarketplacePage,
  McpMarketplaceQuery,
  McpMarketplaceSourceStatus,
} from './types.ts';

function matchesQuery(entry: McpCatalogEntry, query: string): boolean {
  return matchesSearchQuery(query, entry.name, entry.id, entry.description, entry.publisher, entry.sourceName, ...(entry.tags ?? []));
}

/** One page of the marketplace for a workspace (installed state from its sources) */
export async function searchMcpMarketplace(
  workspaceRoot: string | null,
  options: McpMarketplaceQuery & {
    configDir?: string;
    /** Marketplace installs of an entry (MCP-02), for its Installed / Update available state */
    installsOf?: (registryId: string, entry: McpCatalogEntry) => McpInstallSummary[];
  } = {},
): Promise<McpMarketplacePage> {
  const configDir = options.configDir ?? CONFIG_DIR;
  const query = normalizeSearchText(options.query ?? '');
  const view = getCatalogSettingsView(configDir);
  if (options.refresh && !options.cursor) invalidateLiveRegistryCache();
  const installed = workspaceRoot ? catalogSourceSlugs(workspaceRoot) : new Map<string, string>();
  const toListing = (registryId: string, registryName: string, entry: McpCatalogEntry): CatalogListingEntry => {
    const slug = installed.get(catalogKey(registryId, entry.id));
    const mcpInstalls = options.installsOf?.(registryId, entry) ?? [];
    return {
      entry,
      registryId,
      registryName,
      installed: !!slug || mcpInstalls.length > 0,
      ...(slug ? { installedAs: slug } : {}),
      ...(mcpInstalls.length ? { mcpInstalls, ...(mcpInstalls.some(i => i.updateAvailable) ? { updateAvailable: true } : {}) } : {}),
    };
  };

  const entries: CatalogListingEntry[] = [];
  const sources: McpMarketplaceSourceStatus[] = [];

  if (!options.cursor) {
    const blocked = view.managed?.blockedMcpServers ?? [];
    const policy = getManagedSettings();
    const registries = await loadCatalogRegistries({ refresh: options.refresh, configDir });
    for (const registry of registries) {
      if (registry.status.kind === 'marketplace' || registry.status.kind === 'live' || !registry.status.enabled) continue;
      const mcp = registry.entries.filter((e): e is McpCatalogEntry => e.kind === 'mcp');
      // A file with no entry that can be read is as good as one that did not load
      const error = registry.status.error ?? (registry.entries.length === 0 ? registry.status.skipped?.reasons.join('; ') : undefined);
      if (mcp.length === 0 && !error) continue;
      sources.push({
        id: registry.status.id,
        name: registry.status.name,
        kind: registry.status.builtin ? 'curated' : 'registry',
        state: error && !registry.status.fromCache && registry.entries.length === 0 ? 'error' : 'ok',
        ...(error ? { error } : {}),
        ...(registry.status.fromCache ? { fromCache: true } : {}),
      });
      for (const entry of mcp) {
        const withCategories: McpCatalogEntry = {
          ...entry,
          categories: entry.categories ?? categorizeMcpEntry(entry),
          runtime: entry.runtime ?? inferMcpRuntime(entry.mcp),
        };
        if (!matchesQuery(withCategories, query)) continue;
        if (options.category && !matchesMcpCategory(withCategories, options.category)) continue;
        if (isMcpEntryBlocked(withCategories, blocked, policy)) continue;
        entries.push(toListing(registry.status.id, registry.status.name, withCategories));
      }
    }
  }

  const live = await searchLiveRegistries({
    query,
    category: options.category,
    cursor: options.cursor,
    refresh: options.refresh,
    configDir,
    view,
  });
  for (const { registryId, entry } of live.entries) {
    entries.push(toListing(registryId, LIVE_REGISTRY_NAMES[registryId], entry));
  }
  return {
    entries: searchItems(entries, query, ({ entry }) => [entry.name, entry.id, entry.description, entry.publisher, entry.kind === 'mcp' ? entry.sourceName : undefined, ...(entry.tags ?? [])]),
    sources: [...live.sources, ...sources],
    status: live.status,
    ...(live.nextCursor ? { nextCursor: live.nextCursor } : {}),
  };
}
