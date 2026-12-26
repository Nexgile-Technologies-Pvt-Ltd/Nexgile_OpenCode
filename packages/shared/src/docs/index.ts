/**
 * Documentation Utilities
 *
 * Provides access to built-in documentation that Claude can reference
 * when performing configuration tasks (sources, agents, permissions, etc.).
 *
 * Docs are stored at ~/.nexgile-opencode/docs/ and synced from bundled assets.
 * Source content lives in packages/agent-resources/resources/docs/*.md for easier editing.
 */

import { dirname, join } from 'path';
import { existsSync, mkdirSync, writeFileSync, readdirSync, readFileSync, statSync } from 'fs';
import { getBundledAssetsDir } from '../utils/paths.ts';
import { debug } from '../utils/debug.ts';
import { CONFIG_DIR } from '../config/paths.ts';
import { parseDocUrl, DOCS_INDEX_PAGE } from './doc-links.ts';

const DOCS_DIR = join(CONFIG_DIR, 'docs');

// Track if docs have been initialized this session (prevents re-init on hot reload)
let docsInitialized = false;

// Resolve the bundled docs assets directory using the shared asset resolver.
// Handles all environments: dev (resources/docs), bundled (dist/resources/docs),
// and packaged Electron (setBundledAssetsRoot sets the base path at startup).
function getAssetsDir(): string {
  return getBundledAssetsDir('docs')
    // Fallback: development path (will fail gracefully if files don't exist)
    ?? join(process.cwd(), 'resources', 'docs');
}

/**
 * Load bundled docs from asset files.
 * Called once at module initialization.
 * Returns empty strings if files don't exist (graceful degradation).
 */
function loadBundledDocs(): Record<string, string> {
  return loadBundledDocsFrom(getAssetsDir());
}

/**
 * Read every bundled doc under `assetsDir`, keyed by its POSIX relative path.
 * Exported for tests.
 */
export function loadBundledDocsFrom(assetsDir: string): Record<string, string> {
  const docs: Record<string, string> = {};

  // Auto-discover all files in the bundled docs directory, one level of
  // subfolders included (artifact-types/, artifact-templates/). Keys are
  // POSIX-style relative paths ("artifact-types/doc.md") on every platform.
  // No hardcoded list — any file dropped into resources/docs/ is synced automatically.
  const walk = (dir: string, prefix: string, depth: number): void => {
    let entries: string[];
    try {
      entries = existsSync(dir) ? readdirSync(dir) : [];
    } catch {
      console.warn(`[docs] Could not read assets dir: ${dir}`);
      return;
    }
    for (const name of entries) {
      const filePath = join(dir, name);
      const key = prefix ? `${prefix}/${name}` : name;
      try {
        if (statSync(filePath).isDirectory()) {
          if (depth < BUNDLED_DOCS_MAX_DEPTH) walk(filePath, key, depth + 1);
          continue;
        }
        docs[key] = readFileSync(filePath, 'utf-8');
      } catch (error) {
        console.error(`[docs] Failed to load ${key}:`, error);
      }
    }
  };
  walk(assetsDir, '', 0);

  return docs;
}

/** Subfolder levels of resources/docs/ that are synced (1 = `artifact-types/doc.md`). */
const BUNDLED_DOCS_MAX_DEPTH = 1;

// Lazy-loaded bundled docs cache.
// IMPORTANT: Must NOT load at module initialization because setBundledAssetsRoot()
// hasn't been called yet. Loading eagerly causes empty docs on fresh install.
let _bundledDocs: Record<string, string> | null = null;

/**
 * Get bundled docs, loading them lazily on first access.
 * This ensures docs are loaded AFTER setBundledAssetsRoot() has been called.
 */
function getBundledDocs(): Record<string, string> {
  if (_bundledDocs === null) {
    _bundledDocs = loadBundledDocs();
  }
  return _bundledDocs;
}

/**
 * Get the docs directory path
 */
export function getDocsDir(): string {
  return DOCS_DIR;
}

/**
 * Get path to a specific doc file
 */
export function getDocPath(filename: string): string {
  return join(DOCS_DIR, filename);
}

// App root path reference for prompt/display text only.
// IMPORTANT: This is intentionally a human-readable, non-instance-aware path.
// Do NOT use APP_ROOT for real filesystem reads/writes.
// For runtime filesystem paths, use CONFIG_DIR from config/paths.ts.
export const APP_ROOT = '~/.nexgile-opencode';

/**
 * Documentation file references for use in error messages and tool descriptions.
 * Use these constants instead of hardcoding paths to keep references in sync.
 */
export const DOC_REFS = {
  appRoot: APP_ROOT,
  index: `${APP_ROOT}/docs/index.md`,
  sources: `${APP_ROOT}/docs/sources.md`,
  sourceGuides: `${APP_ROOT}/docs/source-guides.md`,
  permissions: `${APP_ROOT}/docs/permissions.md`,
  skills: `${APP_ROOT}/docs/skills.md`,
  plugins: `${APP_ROOT}/docs/plugins.md`,
  themes: `${APP_ROOT}/docs/themes.md`,
  statuses: `${APP_ROOT}/docs/statuses.md`,
  labels: `${APP_ROOT}/docs/labels.md`,
  toolIcons: `${APP_ROOT}/docs/tool-icons.md`,
  automations: `${APP_ROOT}/docs/automations.md`,
  hooks: `${APP_ROOT}/docs/automations.md`,
  /** Hook files (`.nexgile/hooks/<id>.json`); `hooks` above is the automations guide (historical name). */
  hookFiles: `${APP_ROOT}/docs/hooks.md`,
  tasks: `${APP_ROOT}/docs/automations.md`,
  workflows: `${APP_ROOT}/docs/workflows.md`,
  projectRules: `${APP_ROOT}/docs/project-rules.md`,
  pages: `${APP_ROOT}/docs/pages.md`,
  artifacts: `${APP_ROOT}/docs/artifacts.md`,
  artifactTypes: `${APP_ROOT}/docs/artifact-types/`,
  artifactTemplates: `${APP_ROOT}/docs/artifact-templates/`,
  mermaid: `${APP_ROOT}/docs/mermaid.md`,
  dataTables: `${APP_ROOT}/docs/data-tables.md`,
  spreadsheets: `${APP_ROOT}/docs/spreadsheets.md`,
  htmlPreview: `${APP_ROOT}/docs/html-preview.md`,
  pdfPreview: `${APP_ROOT}/docs/pdf-preview.md`,
  imagePreview: `${APP_ROOT}/docs/image-preview.md`,
  markdownPreview: `${APP_ROOT}/docs/markdown-preview.md`,
  slidesAndDesigns: `${APP_ROOT}/docs/slides-and-designs.md`,
  officeAddins: `${APP_ROOT}/docs/office-addins.md`,
  designSystems: `${APP_ROOT}/docs/design-systems.md`,
  llmTool: `${APP_ROOT}/docs/llm-tool.md`,
  browserTools: `${APP_ROOT}/docs/browser-tools.md`,
  decisions: `${APP_ROOT}/docs/decisions.md`,
  craftCli: `${APP_ROOT}/docs/craft-cli.md`,
  installing: `${APP_ROOT}/docs/installing.md`,
  managedSettings: `${APP_ROOT}/docs/managed-settings.md`,
  docsDir: `${APP_ROOT}/docs/`,
} as const;

/** A bundled docs page on disk, ready to show in-app. */
export interface ResolvedDocPage {
  /** Absolute path of the page in ~/.nexgile-opencode/docs/ */
  filePath: string;
  /** Heading slug to scroll to, without `#` */
  anchor?: string;
}

/**
 * Resolve a Nexgile docs URL (see getDocUrl) to the bundled page on disk.
 * Returns null for other URLs and for pages that are not bundled, so callers
 * can fall back to opening the URL in the browser.
 */
export function resolveBundledDocUrl(url: string): ResolvedDocPage | null {
  const target = parseDocUrl(url);
  if (!target) return null;
  const filePath = getDocPath(target.file);
  if (!existsSync(filePath)) return null;
  return target.anchor ? { filePath, anchor: target.anchor } : { filePath };
}

/** The docs home page on disk (Help > Documentation). */
export function getDocsIndexPath(): string {
  return getDocPath(`${DOCS_INDEX_PAGE}.md`);
}

/**
 * Check if docs directory exists
 */
export function docsExist(): boolean {
  return existsSync(DOCS_DIR);
}

/**
 * List available doc files
 */
export function listDocs(): string[] {
  if (!existsSync(DOCS_DIR)) return [];
  return readdirSync(DOCS_DIR).filter(f => f.endsWith('.md'));
}

/**
 * Initialize docs directory with bundled documentation.
 * Always writes all docs on launch to ensure consistency across debug and release modes.
 */
export function initializeDocs(): void {
  // Skip if already initialized this session (prevents re-init on hot reload)
  if (docsInitialized) {
    return;
  }
  docsInitialized = true;

  if (!existsSync(DOCS_DIR)) {
    mkdirSync(DOCS_DIR, { recursive: true });
  }

  // Load bundled docs lazily (after setBundledAssetsRoot has been called)
  const bundledDocs = getBundledDocs();

  // Always write bundled docs to disk on launch.
  // This ensures consistent behavior between debug and release modes —
  // docs are always up-to-date with the running version.
  for (const [filename, content] of Object.entries(bundledDocs)) {
    const docPath = join(DOCS_DIR, ...filename.split('/'));
    mkdirSync(dirname(docPath), { recursive: true });
    writeFileSync(docPath, content, 'utf-8');
  }

  debug(`[docs] Synced ${Object.keys(bundledDocs).length} docs`);
}

// Export the lazy getter for external access
export { getBundledDocs };

// Re-export source guides utilities (parsing only - bundled guides removed)
export {
  parseSourceGuide,
  getSourceGuide,
  getSourceGuideForDomain,
  getSourceKnowledge,
  extractDomainFromSource,
  extractDomainFromUrl,
  type ParsedSourceGuide,
  type SourceGuideFrontmatter,
} from './source-guides.ts';

// Re-export doc links (for UI help popovers)
export {
  getDocUrl,
  getDocInfo,
  getDocsIndexUrl,
  getDocPageUrl,
  getDocTarget,
  parseDocUrl,
  DOCS,
  DOCS_INDEX_PAGE,
  GET_HELP_PAGE,
  INSTALLING_PAGE,
  type DocFeature,
  type DocInfo,
  type DocTarget,
} from './doc-links.ts';
