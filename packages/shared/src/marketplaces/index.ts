/**
 * Plugin marketplaces (#64, CW-29): Git repositories in the Claude Code
 * marketplace format whose plugins show in the catalog.
 *
 * - marketplace.json parsing: manifest.ts
 * - Adding, refreshing, removing, curated marketplaces and policy: storage.ts
 * - Catalog registries: catalog.ts
 * - Installing and updating plugins that live in a marketplace: install.ts
 */

export {
  MARKETPLACE_MANIFEST_FILE,
  findMarketplaceManifest,
  parseMarketplaceManifest,
  readMarketplaceManifest,
  type MarketplaceManifest,
  type MarketplacePlugin,
  type MarketplacePluginSource,
} from './manifest.ts';
export {
  CURATED_MARKETPLACES,
  addMarketplace,
  describeMarketplaceSource,
  findMarketplace,
  listMarketplaces,
  marketplaceCloneDir,
  marketplaceSourceKey,
  parseMarketplaceInput,
  refreshMarketplaces,
  removeMarketplace,
  resolveMarketplaces,
  setMarketplaceEnabled,
  syncMarketplace,
  toMarketplaceId,
  type ResolvedMarketplace,
} from './storage.ts';
export {
  MARKETPLACE_REGISTRY_PREFIX,
  loadMarketplaceRegistries,
  marketplaceCatalogEntries,
  marketplaceIdOfRegistry,
  marketplaceRegistryId,
} from './catalog.ts';
export {
  checkMarketplacePlugin,
  installMarketplacePlugin,
  locateMarketplacePlugin,
  type MarketplaceInstallOptions,
} from './install.ts';
