/**
 * Marketplace manifest (#64): `.claude-plugin/marketplace.json`, the Claude
 * Code plugin marketplace format.
 *
 * {
 *   "name": "acme-plugins",
 *   "owner": { "name": "Acme" },
 *   "metadata": { "description": "…", "version": "1.0.0", "pluginRoot": "./plugins" },
 *   "plugins": [
 *     { "name": "formatter", "source": "./plugins/formatter", "description": "…" },
 *     { "name": "reviewer", "source": { "source": "github", "repo": "acme/reviewer" } },
 *     { "name": "linter", "source": { "source": "url", "url": "https://git.acme.com/linter.git", "ref": "v2" } },
 *     { "name": "docs", "source": { "source": "git-subdir", "url": "https://github.com/acme/mono.git", "path": "tools/docs" } }
 *   ]
 * }
 *
 * A relative source names a folder inside the marketplace repository; the
 * other sources name a separate Git repository. Entries the app cannot use are
 * skipped and reported, so one bad entry does not hide the rest.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { normalizeRepoSubpath, parseGitPluginUrl } from '../plugins/git.ts';
import { isFileInPackage } from '../security-scan/package-links.ts';

/** Where a marketplace repository keeps its manifest */
export const MARKETPLACE_MANIFEST_FILE = '.claude-plugin/marketplace.json';
const MAX_MANIFEST_BYTES = 5 * 1024 * 1024;

export type MarketplacePluginSource =
  /** A folder inside the marketplace ('' is the marketplace root) */
  | { type: 'relative'; path: string }
  /** A separate Git repository */
  | { type: 'git'; url: string; ref?: string; path?: string };

export interface MarketplacePlugin {
  /** Plugin name as the marketplace lists it */
  name: string;
  source: MarketplacePluginSource;
  description?: string;
  version?: string;
  author?: string;
  homepage?: string;
  tags?: string[];
  /** false: the entry is the whole manifest, the folder needs no plugin.json */
  strict: boolean;
  /** The raw entry, to build a plugin.json when the folder has none */
  raw: Record<string, unknown>;
}

export interface MarketplaceManifest {
  name: string;
  description?: string;
  owner?: string;
  version?: string;
  plugins: MarketplacePlugin[];
  /** Entries that were skipped, with the reason */
  warnings: string[];
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function strList(value: unknown): string[] {
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string' && !!v.trim()).map(v => v.trim());
}

function personName(value: unknown): string | undefined {
  if (typeof value === 'string') return str(value);
  if (value && typeof value === 'object') return str((value as Record<string, unknown>).name);
  return undefined;
}

function isUrlLike(text: string): boolean {
  return /^(https?|ssh|git|file):\/\//i.test(text) || /^[\w.-]+@[\w.-]+:/.test(text);
}

/** Parse one plugin entry's `source` */
function parseSource(raw: unknown, pluginRoot: string | undefined, name: string): MarketplacePluginSource {
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) throw new Error(`"${name}" has an empty source`);
    if (isUrlLike(text)) {
      const location = parseGitPluginUrl(text);
      return { type: 'git', url: location.url, ref: location.ref, path: location.path };
    }
    if (text.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(text)) {
      throw new Error(`"${name}": a relative source must be a folder inside the marketplace (./path)`);
    }
    // `pluginRoot` is prepended to bare names ("formatter" → "./plugins/formatter")
    const joined = pluginRoot && !/^\.\.?[\\/]/.test(text) && text !== '.' ? `${pluginRoot}/${text}` : text;
    let path: string | undefined;
    try {
      path = normalizeRepoSubpath(joined);
    } catch {
      throw new Error(`"${name}": the source folder must stay inside the marketplace`);
    }
    return { type: 'relative', path: path ?? '' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`"${name}" has no source`);
  const s = raw as Record<string, unknown>;
  const kind = str(s.source) ?? str(s.type);
  const ref = str(s.sha) ?? str(s.ref);
  const path = str(s.path);
  switch (kind) {
    case 'github': {
      const repo = str(s.repo);
      if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`"${name}": a github source needs "repo": "owner/repo"`);
      const location = parseGitPluginUrl(`https://github.com/${repo.replace(/\.git$/i, '')}`, { ref, path });
      return { type: 'git', url: location.url, ref: location.ref, path: location.path };
    }
    case 'url':
    case 'git':
    case 'git-subdir': {
      const url = str(s.url) ?? str(s.repo);
      if (!url) throw new Error(`"${name}": a ${kind} source needs a "url"`);
      if (kind === 'git-subdir' && !path) throw new Error(`"${name}": a git-subdir source needs a "path"`);
      const location = parseGitPluginUrl(url, { ref, path });
      return { type: 'git', url: location.url, ref: location.ref, path: location.path };
    }
    case undefined:
      throw new Error(`"${name}" has a source without a "source" type`);
    default:
      throw new Error(`"${name}": ${kind} sources are not supported (use a folder, github, url or git-subdir source)`);
  }
}

/** Validate a parsed marketplace.json. Bad plugin entries are skipped and listed in `warnings`. */
export function parseMarketplaceManifest(raw: unknown): MarketplaceManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('marketplace.json is not a JSON object');
  const r = raw as Record<string, unknown>;
  const metadata = (r.metadata && typeof r.metadata === 'object' ? r.metadata : {}) as Record<string, unknown>;
  const name = str(r.name);
  if (!name) throw new Error('marketplace.json has no "name"');
  if (!Array.isArray(r.plugins)) throw new Error('marketplace.json has no "plugins" list');

  let pluginRoot: string | undefined;
  try {
    pluginRoot = normalizeRepoSubpath(str(metadata.pluginRoot) ?? str(r.pluginRoot));
  } catch {
    throw new Error('marketplace.json: "pluginRoot" must stay inside the marketplace');
  }

  const warnings: string[] = [];
  const plugins: MarketplacePlugin[] = [];
  const seen = new Set<string>();
  r.plugins.forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      warnings.push(`Plugin #${index + 1} is not an object`);
      return;
    }
    const p = item as Record<string, unknown>;
    const pluginName = str(p.name);
    if (!pluginName) {
      warnings.push(`Plugin #${index + 1} has no name`);
      return;
    }
    if (seen.has(pluginName)) {
      warnings.push(`"${pluginName}" is listed twice`);
      return;
    }
    let source: MarketplacePluginSource;
    try {
      source = parseSource(p.source, pluginRoot, pluginName);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      warnings.push(reason.startsWith(`"${pluginName}"`) ? reason : `"${pluginName}": ${reason}`);
      return;
    }
    seen.add(pluginName);
    const tags = Array.from(new Set([...strList(p.keywords), ...strList(p.tags), ...strList(p.category)]));
    plugins.push({
      name: pluginName,
      source,
      description: str(p.description),
      version: str(p.version),
      author: personName(p.author),
      homepage: str(p.homepage) ?? str(p.repository),
      tags: tags.length > 0 ? tags : undefined,
      strict: p.strict !== false,
      raw: p,
    });
  });

  return {
    name,
    description: str(metadata.description) ?? str(r.description),
    owner: personName(r.owner),
    version: str(metadata.version) ?? str(r.version),
    plugins,
    warnings,
  };
}

/** The manifest file of a marketplace folder, or null */
export function findMarketplaceManifest(root: string): string | null {
  const path = join(root, MARKETPLACE_MANIFEST_FILE);
  return isFileInPackage(root, MARKETPLACE_MANIFEST_FILE) ? path : null;
}

/** Read and validate a marketplace folder's manifest; throws a readable error */
export function readMarketplaceManifest(root: string): MarketplaceManifest {
  const path = findMarketplaceManifest(root);
  if (!path) throw new Error(`No ${MARKETPLACE_MANIFEST_FILE} found. A marketplace repository needs this file.`);
  const text = readFileSync(path, 'utf-8');
  if (text.length > MAX_MANIFEST_BYTES) throw new Error('marketplace.json is too large');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`marketplace.json is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  return parseMarketplaceManifest(raw);
}
