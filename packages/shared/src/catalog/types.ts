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
  | { type: 'local'; path: string };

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
