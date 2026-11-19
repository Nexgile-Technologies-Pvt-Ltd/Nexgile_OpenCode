/**
 * Pages become html artifacts (ART-10, #243).
 *
 * Once per workspace, each `pages/{slug}/` folder is copied whole to
 * `artifacts/{slug}/` (page.json with its grants, leases, refresh schedule,
 * thumbnail and claude.ai pointer, index.html, data/, thumbnail.jpg) and given
 * an artifact record of type `html` whose version 1 is the page's index.html.
 * From then on every page path resolves into the artifact's folder
 * (`getWorkspacePagesPath`), so refresh scripts, the action bridge, thumbnails,
 * export and the page tools keep working on the same files.
 *
 * `pages/` is left in place, read-only, for one release. A marker file in it
 * (`.migrated-to-artifacts.json`) records what moved and what was skipped and
 * why, so the migration never runs twice. A page whose page.json is missing or
 * corrupt, or whose slug is not a valid artifact id, is skipped with its reason.
 */

import { cpSync, existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import type { PageConfig } from '@nexgile/core';
import type { ArtifactOwner, ArtifactProvenance } from '@nexgile/core/types';
import { importArtifactSync, sha256Of, ARTIFACTS_DIRECTORY_NAME, ARTIFACT_CONFIG_FILENAME } from '../artifacts/store.ts';
import { isArtifactId } from '../artifacts/validation.ts';
import { atomicWriteFileSync } from '../utils/files.ts';
import { debug } from '../utils/debug.ts';
import { validatePageConfig } from './validation.ts';

/** The folder pages lived in before ART-10 (kept read-only for one release). */
export const LEGACY_PAGES_DIRECTORY_NAME = 'pages';
/** Written into `pages/` once the migration ran. */
export const PAGES_MIGRATION_MARKER = '.migrated-to-artifacts.json';

export interface PagesMigrationResult {
  /** True when the marker was already there: nothing was done. */
  alreadyDone: boolean;
  migrated: string[];
  skipped: Array<{ slug: string; reason: string }>;
}

export function getLegacyPagesPath(workspaceRootPath: string): string {
  return join(workspaceRootPath, LEGACY_PAGES_DIRECTORY_NAME);
}

/** A page's description as an artifact's: its own, else one sentence naming it. */
export function pageArtifactDescription(page: Pick<PageConfig, 'name' | 'description'>): string {
  const own = page.description?.trim();
  return own ? own : `The "${page.name.trim()}" page.`;
}

/** The icon a page's artifact gets: a chart for a live page, a page otherwise. */
export function pageArtifactIcon(page: Pick<PageConfig, 'kind'>): string {
  return page.kind === 'live' ? 'chart' : 'page';
}

/** Where a page's artifact came from: unknown session, made by an agent in a chat (ART-10). */
export function pageArtifactProvenance(page: Pick<PageConfig, 'projectId'>): { provenance: ArtifactProvenance; owner: ArtifactOwner } {
  return {
    provenance: { sessionId: '', turnId: '', place: 'chat', createdBy: 'agent', ...(page.projectId ? { projectId: page.projectId } : {}) },
    owner: { kind: 'user' },
  };
}

/**
 * Writes the artifact record (version 1 = `content`) for a page whose files
 * are already in `artifacts/{slug}/`.
 */
export function importPageArtifactSync(
  workspaceRootPath: string,
  page: PageConfig,
  content: string,
  origin?: { provenance: ArtifactProvenance; owner: ArtifactOwner; changeNote?: string },
): void {
  const { provenance, owner } = origin ?? pageArtifactProvenance(page);
  importArtifactSync(workspaceRootPath, {
    id: page.slug,
    type: 'html',
    name: page.name,
    description: pageArtifactDescription(page),
    icon: pageArtifactIcon(page),
    content,
    createdAt: new Date(page.createdAt).toISOString(),
    updatedAt: new Date(page.updatedAt).toISOString(),
    provenance,
    owner,
    author: provenance.createdBy,
    changeNote: origin ? origin.changeNote : 'Moved from Pages',
  });
}

function readLegacyPage(folder: string): { page: PageConfig } | { reason: string } {
  const configPath = join(folder, 'page.json');
  if (!existsSync(configPath)) return { reason: 'page.json is missing' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(configPath, 'utf-8'));
  } catch (error) {
    return { reason: `page.json is not valid JSON (${error instanceof Error ? error.message : String(error)})` };
  }
  const validation = validatePageConfig(parsed);
  if (!validation.valid) {
    return { reason: `page.json is not a valid page: ${validation.errors.map((e) => `${e.path}: ${e.message}`).join(', ')}` };
  }
  return { page: parsed as PageConfig };
}

/**
 * Moves every page of the workspace into `artifacts/` once. Safe to call at
 * any time: with the marker present, or no `pages/` folder, it does nothing.
 */
export function migratePagesToArtifacts(
  workspaceRootPath: string,
  log: (message: string) => void = (message) => debug(`[pages-migration] ${message}`),
): PagesMigrationResult {
  const legacy = getLegacyPagesPath(workspaceRootPath);
  const marker = join(legacy, PAGES_MIGRATION_MARKER);
  if (!existsSync(legacy) || existsSync(marker)) return { alreadyDone: true, migrated: [], skipped: [] };

  const result: PagesMigrationResult = { alreadyDone: false, migrated: [], skipped: [] };
  const artifactsRoot = join(workspaceRootPath, ARTIFACTS_DIRECTORY_NAME);

  for (const entry of readdirSync(legacy, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const slug = entry.name;
    const skip = (reason: string) => {
      result.skipped.push({ slug, reason });
      log(`skipped page "${slug}": ${reason}`);
    };
    if (!isArtifactId(slug)) {
      skip('its folder name is not a valid artifact id');
      continue;
    }
    const read = readLegacyPage(join(legacy, slug));
    if ('reason' in read) {
      skip(read.reason);
      continue;
    }
    const page = read.page;
    if (page.slug !== slug) {
      skip(`page.json names slug "${page.slug}", not its folder`);
      continue;
    }
    const target = join(artifactsRoot, slug);
    if (existsSync(join(target, ARTIFACT_CONFIG_FILENAME))) {
      skip('an artifact with this id already exists');
      continue;
    }
    try {
      // The whole folder: page.json (grants, leases, refresh, thumbnail and claude.ai pointers),
      // index.html, data/ and thumbnail.jpg. Nothing in pages/ is changed.
      cpSync(join(legacy, slug), target, { recursive: true, force: true });
      const contentPath = join(target, 'index.html');
      const content = existsSync(contentPath) ? readFileSync(contentPath, 'utf-8') : '';
      if (page.contentDigest && page.contentDigest !== sha256Of(content)) {
        log(`page "${slug}": index.html does not match page.json's contentDigest; version 1 is index.html as it is`);
      }
      importPageArtifactSync(workspaceRootPath, page, content);
      result.migrated.push(slug);
      log(`moved page "${slug}" to artifacts/${slug}`);
    } catch (error) {
      skip(`it could not be copied (${error instanceof Error ? error.message : String(error)})`);
    }
  }

  atomicWriteFileSync(marker, JSON.stringify({ migratedAt: new Date().toISOString(), migrated: result.migrated, skipped: result.skipped }, null, 2));
  return result;
}

const migrated = new Set<string>();

/** Runs the migration for a workspace once per process (cheap after the first call). */
export function ensurePagesMigrated(workspaceRootPath: string): void {
  if (migrated.has(workspaceRootPath)) return;
  migrated.add(workspaceRootPath);
  try {
    migratePagesToArtifacts(workspaceRootPath);
  } catch (error) {
    debug('[pages-migration] failed:', error);
  }
}

/** Test seam: forget which workspaces were migrated in this process. */
export function __resetPagesMigrationMemo(): void {
  migrated.clear();
}
