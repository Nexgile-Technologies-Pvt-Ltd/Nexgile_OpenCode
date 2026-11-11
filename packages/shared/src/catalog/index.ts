/**
 * Catalog Module (#63)
 *
 * A directory of plugins, MCP servers and API connectors from registries:
 * the curated registry that ships with the app (works offline), registries
 * users add (URL or JSON file) and registries an organization manages.
 *
 * - Registries and settings: registry.ts
 * - Install and listing: install.ts
 * - Live MCP registries (MCP Registry, Smithery) and the MCP marketplace (MCP-01): live.ts, marketplace.ts
 * - Plugin marketplaces from Git repositories (#64): ../marketplaces
 */

export * from './types.ts';
export { BUILTIN_REGISTRY_ID, BUILTIN_REGISTRY_NAME, getBuiltinRegistry } from './builtin.ts';
export {
  MANAGED_CATALOG_ENV,
  MANAGED_CATALOG_FILE,
  parseCatalogEntry,
  parseRegistryDocument,
  readCatalogSettings,
  writeCatalogSettings,
  readManagedCatalogSettings,
  getCatalogSettingsView,
  addCatalogRegistry,
  removeCatalogRegistry,
  setCatalogRegistryEnabled,
  normalizeRegistryUrl,
  fetchRegistryDocument,
  loadCatalogRegistries,
  findCatalogEntry,
  invalidateCatalogCache,
  type LoadedRegistry,
} from './registry.ts';
export {
  catalogKey,
  catalogEntryToSourceConfig,
  addCatalogConnector,
  installCatalogPlugin,
  installCatalogEntry,
  buildCatalogListing,
  catalogSourceSlugs,
} from './install.ts';
export {
  LIVE_REGISTRY_IDS,
  LIVE_REGISTRY_NAMES,
  LIVE_PAGE_SIZE,
  MCP_REGISTRY_ID,
  MCP_REGISTRY_URL_ENV,
  SMITHERY_API_KEY_ENV,
  SMITHERY_REGISTRY_ID,
  SMITHERY_REGISTRY_URL_ENV,
  LiveRegistryError,
  enabledLiveRegistries,
  fetchLiveEntry,
  findRecentLiveEntry,
  inferMcpRuntime,
  invalidateLiveRegistryCache,
  isLiveRegistryId,
  isMcpEntryBlocked,
  liveEntryId,
  liveRegistryUrl,
  normalizeOfficialServer,
  normalizeSmitheryServer,
  searchLiveRegistries,
} from './live.ts';
export { MCP_MARKETPLACE_CATEGORIES, categorizeMcpEntry, matchesMcpCategory } from './categories.ts';
export { searchMcpMarketplace } from './marketplace.ts';
export * from '../marketplaces/index.ts';
