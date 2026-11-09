/**
 * Catalog Module (#63)
 *
 * A directory of plugins, MCP servers and API connectors from registries:
 * the curated registry that ships with the app (works offline), registries
 * users add (URL or JSON file) and registries an organization manages.
 *
 * - Registries and settings: registry.ts
 * - Install and listing: install.ts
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
} from './install.ts';
export * from '../marketplaces/index.ts';
