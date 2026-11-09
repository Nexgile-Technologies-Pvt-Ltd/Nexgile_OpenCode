/**
 * Catalog types (#63): a directory of plugins, MCP servers and API connectors
 * gathered from registries. The app ships a curated registry that works
 * offline; organizations add their own registry (a URL or a JSON file), and
 * an admin can manage registries with a managed file.
 *
 * Registry file format (JSON):
 * {
 *   "name": "Acme internal",
 *   "entries": [
 *     { "id": "release-helper", "kind": "plugin", "name": "Release Helper",
 *       "description": "…", "install": { "type": "git", "url": "https://github.com/acme/plugins.git", "path": "release-helper" } },
 *     { "id": "acme-mcp", "kind": "mcp", "name": "Acme MCP", "description": "…",
 *       "mcp": { "type": "http", "url": "https://mcp.acme.com/mcp", "authType": "oauth" } },
 *     { "id": "acme-api", "kind": "api", "name": "Acme API", "description": "…",
 *       "api": { "baseUrl": "https://api.acme.com", "authType": "bearer" } }
 *   ]
 * }
 * `plugins`, `mcpServers` and `apis` arrays (kind implied) are accepted too.
 */

import type { PluginMcpServerEntry } from '../plugins/types.ts';
import type { ApiSourceConfig } from '../sources/types.ts';
import type { SecurityScanReport } from '../security-scan/types.ts';

export type CatalogEntryKind = 'plugin' | 'mcp' | 'api';

/** Where a catalog plugin is installed from */
export type CatalogPluginInstall =
  | { type: 'git'; url: string; ref?: string; path?: string }
  | { type: 'local'; path: string }
  /** A plugin folder inside an added marketplace's repository (#64): `plugin` is its marketplace entry name */
  | { type: 'marketplace'; marketplace: string; plugin: string; path: string };

interface CatalogEntryBase {
  /** Unique within its registry: lowercase letters, digits and hyphens */
  id: string;
  kind: CatalogEntryKind;
  name: string;
  description: string;
  publisher?: string;
  homepage?: string;
  /** Emoji or image URL */
  icon?: string;
  /** Search tags and categories */
  tags?: string[];
  version?: string;
}

export interface PluginCatalogEntry extends CatalogEntryBase {
  kind: 'plugin';
  install: CatalogPluginInstall;
  /** Name of the installed plugin (default: the entry id) */
  pluginName?: string;
}

export interface McpCatalogEntry extends CatalogEntryBase {
  kind: 'mcp';
  /** Same shape as an .mcp.json server entry */
  mcp: PluginMcpServerEntry;
  /** What the user has to do after adding it (sign in, set a key…) */
  setup?: string;
}

export interface ApiCatalogEntry extends CatalogEntryBase {
  kind: 'api';
  api: ApiSourceConfig;
  /** Source provider label (default: the entry id) */
  provider?: string;
  setup?: string;
}

export type CatalogEntry = PluginCatalogEntry | McpCatalogEntry | ApiCatalogEntry;

/** A parsed registry file */
export interface CatalogRegistryDocument {
  name?: string;
  description?: string;
  entries: CatalogEntry[];
}

/** A registry the user or an admin configured */
export interface CatalogRegistryConfig {
  id: string;
  name: string;
  /** https:// or http:// URL, file:// URL, or an absolute path to a JSON file */
  url: string;
  enabled?: boolean;
}

/** User catalog settings ({config}/catalog/settings.json) */
export interface CatalogSettings {
  registries: CatalogRegistryConfig[];
  /** Show the curated registry that ships with the app (default true) */
  includeBuiltin: boolean;
}

/**
 * Managed catalog settings, deployed by an organization (managed-catalog.json
 * in a system folder, the config folder, or the file named by
 * NEXGILE_MANAGED_CATALOG). Registries listed here cannot be removed in the app.
 */
export interface ManagedCatalogSettings {
  registries?: CatalogRegistryConfig[];
  /** false hides the curated registry */
  includeBuiltin?: boolean;
  /** false stops users from adding their own registries */
  allowCustomRegistries?: boolean;
  /** Security scan policy (#66): `allowOverride: false` forbids installing packages with critical findings */
  security?: { allowOverride?: boolean };
  /** Plugin marketplaces everyone gets (#64): always on, cannot be removed or turned off in the app */
  marketplaces?: ManagedMarketplaceConfig[];
  /** false stops users from adding their own marketplaces (#64) */
  allowCustomMarketplaces?: boolean;
  /** false hides the curated marketplaces that ship with the app (#64) */
  includeCuratedMarketplaces?: boolean;
  /** Forbidden marketplaces (#64): ids, `owner/repo`, Git URLs or folder paths */
  blockedMarketplaces?: string[];
  /** Where the managed settings were read from */
  path?: string;
}

/** Settings as the app shows them: user settings plus what an admin enforces */
export interface CatalogSettingsView {
  settings: CatalogSettings;
  managed: ManagedCatalogSettings | null;
  /** Effective value after managed settings */
  includeBuiltin: boolean;
  allowCustomRegistries: boolean;
}

export interface CatalogRegistryStatus {
  id: string;
  name: string;
  url?: string;
  /** 'marketplace': a plugin marketplace from a Git repository (#64); default: a registry file */
  kind?: 'registry' | 'marketplace';
  /** Marketplaces: the commit the local copy is at */
  commit?: string;
  /** The curated registry that ships with the app */
  builtin: boolean;
  /** Set by an organization: cannot be removed in the app */
  managed: boolean;
  enabled: boolean;
  entryCount: number;
  /** Last fetch error; entries then come from the cached copy if there is one */
  error?: string;
  fromCache?: boolean;
  fetchedAt?: number;
}

/** One catalog entry with its install state in a workspace */
export interface CatalogListingEntry {
  entry: CatalogEntry;
  registryId: string;
  registryName: string;
  installed: boolean;
  /** Installed plugin name or workspace source slug */
  installedAs?: string;
  /** Plugin entries: the last update check found a newer version */
  updateAvailable?: boolean;
}

export interface CatalogListing {
  entries: CatalogListingEntry[];
  registries: CatalogRegistryStatus[];
}

export interface CatalogInstallResult {
  success: boolean;
  kind?: CatalogEntryKind;
  /** Installed plugin name */
  pluginName?: string;
  /** Created workspace source slug (MCP and API entries) */
  sourceSlug?: string;
  error?: string;
  /** Plugin validation or scan findings */
  issues?: Array<{ severity: 'error' | 'warning'; file: string; message: string }>;
  /** Security scan of the plugin (#66) */
  scan?: SecurityScanReport;
  /** The scan found issues: nothing was installed until the user accepts them */
  needsReview?: boolean;
  /** Critical findings and the organization does not allow installing anyway */
  blockedByPolicy?: boolean;
}

// ============================================================
// Plugin marketplaces (#64, CW-29)
// ============================================================

/**
 * Where a marketplace comes from: a Git repository (GitHub `owner/repo`, any
 * clone URL or a local repository) or a local folder used in place. The
 * repository holds `.claude-plugin/marketplace.json` (the Claude Code format).
 */
export type MarketplaceSource =
  | { type: 'git'; url: string; ref?: string; path?: string }
  | { type: 'local'; path: string };

/** A marketplace listed by an organization in managed-catalog.json */
export interface ManagedMarketplaceConfig {
  id?: string;
  name?: string;
  /** `owner/repo`, a Git URL or a local path */
  url: string;
  ref?: string;
}

/** A marketplace the user added ({config}/catalog/marketplaces.json) */
export interface MarketplaceConfig {
  id: string;
  name: string;
  source: MarketplaceSource;
  enabled: boolean;
  addedAt: number;
}

export type MarketplaceOrigin = 'user' | 'curated' | 'managed';

export interface MarketplaceStatus {
  id: string;
  name: string;
  description?: string;
  /** Who publishes it (the `owner` in marketplace.json) */
  owner?: string;
  source: MarketplaceSource;
  /** `owner/repo`, the URL or the folder, for display */
  label: string;
  origin: MarketplaceOrigin;
  enabled: boolean;
  /** Managed by the organization: cannot be removed or turned off */
  locked: boolean;
  /**
   * Hidden by the organization's policy: 'policy' when it is forbidden,
   * 'custom' when users may not add their own marketplaces
   */
  blocked?: 'policy' | 'custom';
  /** The local copy exists */
  cloned: boolean;
  commit?: string;
  /** Last successful clone or refresh */
  updatedAt?: number;
  pluginCount: number;
  /** Last clone, refresh or read error */
  error?: string;
  /** Plugin entries that were skipped, with the reason */
  warnings?: string[];
}

export interface MarketplacesView {
  marketplaces: MarketplaceStatus[];
  /** Users may add their own marketplaces */
  allowCustom: boolean;
  /** managed-catalog.json path when an organization manages marketplaces */
  managedPath?: string;
  /** The marketplace the call added or changed */
  changedId?: string;
}
