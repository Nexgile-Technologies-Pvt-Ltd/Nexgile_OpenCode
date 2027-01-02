/**
 * Session Tools Core - Source Helpers
 *
 * Utilities for loading and working with source configurations.
 * These are standalone functions that don't depend on the full
 * packages/shared infrastructure.
 */

import { existsSync, readFileSync, readdirSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import type { SourceConfig } from './types.ts';
import { isPlainName } from './runtime/path-security.ts';

/** Strip UTF-8 BOM that breaks JSON.parse */
function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
}

/**
 * Get the path to a source's directory. Throws for a slug that is a path: what lies somewhere else is no source, whatever it says of itself.
 */
export function getSourcePath(workspaceRootPath: string, sourceSlug: string): string {
  if (!isPlainName(sourceSlug)) throw new Error(`Invalid source: ${JSON.stringify(String(sourceSlug).slice(0, 80))}`);
  return join(workspaceRootPath, 'sources', sourceSlug);
}

/**
 * Get the path to a source's config.json
 */
export function getSourceConfigPath(workspaceRootPath: string, sourceSlug: string): string {
  return join(getSourcePath(workspaceRootPath, sourceSlug), 'config.json');
}

/**
 * Get the path to a source's guide.md
 */
export function getSourceGuidePath(workspaceRootPath: string, sourceSlug: string): string {
  return join(getSourcePath(workspaceRootPath, sourceSlug), 'guide.md');
}

/**
 * Check if a source directory exists
 */
export function sourceExists(workspaceRootPath: string, sourceSlug: string): boolean {
  return isPlainName(sourceSlug) && existsSync(getSourcePath(workspaceRootPath, sourceSlug));
}

/**
 * Check if a source config file exists
 */
export function sourceConfigExists(workspaceRootPath: string, sourceSlug: string): boolean {
  return isPlainName(sourceSlug) && existsSync(getSourceConfigPath(workspaceRootPath, sourceSlug));
}

/**
 * Load a source configuration from disk.
 * Returns null if the config doesn't exist or is invalid.
 */
export function loadSourceConfig(
  workspaceRootPath: string,
  sourceSlug: string
): SourceConfig | null {
  if (!sourceConfigExists(workspaceRootPath, sourceSlug)) return null;
  const configPath = getSourceConfigPath(workspaceRootPath, sourceSlug);

  try {
    const content = readFileSync(configPath, 'utf-8');
    const config = JSON.parse(stripBom(content)) as SourceConfig;
    return config;
  } catch {
    return null;
  }
}

/**
 * List all source slugs in a workspace
 */
export function listSourceSlugs(workspaceRootPath: string): string[] {
  const sourcesDir = join(workspaceRootPath, 'sources');

  if (!existsSync(sourcesDir)) {
    return [];
  }

  try {
    const entries = readdirSync(sourcesDir);
    return entries.filter((entry) => {
      const entryPath = join(sourcesDir, entry);
      return statSync(entryPath).isDirectory();
    });
  } catch {
    return [];
  }
}

/**
 * Get the path to a skill's directory
 */
export function getSkillPath(workspaceRootPath: string, skillSlug: string): string {
  return join(workspaceRootPath, 'skills', skillSlug);
}

/**
 * Get the path to a skill's SKILL.md file
 */
export function getSkillMdPath(workspaceRootPath: string, skillSlug: string): string {
  return join(getSkillPath(workspaceRootPath, skillSlug), 'SKILL.md');
}

/**
 * Check if a skill directory exists
 */
export function skillExists(workspaceRootPath: string, skillSlug: string): boolean {
  return existsSync(getSkillPath(workspaceRootPath, skillSlug));
}

/**
 * Check if a skill's SKILL.md file exists
 */
export function skillMdExists(workspaceRootPath: string, skillSlug: string): boolean {
  return existsSync(getSkillMdPath(workspaceRootPath, skillSlug));
}

/**
 * List all skill slugs in a workspace
 */
export function listSkillSlugs(workspaceRootPath: string): string[] {
  const skillsDir = join(workspaceRootPath, 'skills');

  if (!existsSync(skillsDir)) {
    return [];
  }

  try {
    const entries = readdirSync(skillsDir);
    return entries.filter((entry) => {
      const entryPath = join(skillsDir, entry);
      return statSync(entryPath).isDirectory();
    });
  } catch {
    return [];
  }
}

// ============================================================
// Session State Helpers
// ============================================================

/**
 * A path as the session header stores it, made absolute: the app keeps paths under the home folder
 * as `~/…` (shared `toPortablePath`), so `~/AppData/…` has to become `<home>/AppData/…` before it is
 * used (skill_validate looked for `~\AppData\…\.nexgile\skills\…` and found nothing).
 */
export function expandStoredPath(path: unknown, home: string = homedir()): string | undefined {
  if (typeof path !== 'string' || !path) return undefined;
  if (path === '~') return home;
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(home, path.slice(2));
  return path;
}

/**
 * Read the session's workingDirectory from the persisted session.jsonl header (absolute: a
 * `~/…` path is expanded). Returns undefined if the session file doesn't exist, can't be parsed,
 * or has no workingDirectory set. Never throws.
 */
export function resolveSessionWorkingDirectory(
  workspacePath: string,
  sessionId: string
): string | undefined {
  try {
    const sessionFile = join(workspacePath, 'sessions', sessionId, 'session.jsonl');
    if (!existsSync(sessionFile)) return undefined;
    // Read first line only (header) — 8KB buffer is plenty
    const fd = openSync(sessionFile, 'r');
    try {
      const buffer = Buffer.alloc(8192);
      const bytesRead = readSync(fd, buffer, 0, 8192, 0);
      const firstLine = buffer.toString('utf-8', 0, bytesRead).split('\n')[0] ?? '';
      const header = JSON.parse(firstLine);
      return expandStoredPath(header.workingDirectory) || undefined;
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined; // Never fail — caller handles missing gracefully
  }
}

/**
 * Generate a unique request ID for auth requests
 */
export function generateRequestId(prefix: string = 'req'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// ============================================================
// Credential Mode Helpers
// ============================================================

import type { CredentialInputMode } from './types.ts';
export type { CredentialInputMode } from './types.ts';

/**
 * Detect the effective credential input mode based on source config and requested mode.
 *
 * Auto-upgrades to 'multi-header' when source has headerNames array, regardless of
 * what mode was explicitly requested. This ensures Datadog-like sources (with
 * headerNames: ["DD-API-KEY", "DD-APPLICATION-KEY"]) always use multi-header UI.
 *
 * @param source - Source configuration (may be null if source not found)
 * @param requestedMode - Mode explicitly requested in tool call
 * @param requestedHeaderNames - Header names explicitly provided in tool call
 * @returns Effective mode to use
 */
export function detectCredentialMode(
  source: { api?: { headerNames?: string[] }; mcp?: { headerNames?: string[] } } | null,
  requestedMode: CredentialInputMode,
  requestedHeaderNames?: string[]
): CredentialInputMode {
  // Use provided headerNames or fall back to source config (API or MCP)
  const effectiveHeaderNames = requestedHeaderNames || source?.api?.headerNames || source?.mcp?.headerNames;

  // If we have headerNames, always use multi-header mode
  if (effectiveHeaderNames && effectiveHeaderNames.length > 0) {
    return 'multi-header';
  }

  return requestedMode;
}

/**
 * Get effective header names from request args or source config.
 *
 * @param source - Source configuration
 * @param requestedHeaderNames - Header names explicitly provided in tool call
 * @returns Array of header names or undefined
 */
export function getEffectiveHeaderNames(
  source: { api?: { headerNames?: string[] }; mcp?: { headerNames?: string[] } } | null,
  requestedHeaderNames?: string[]
): string[] | undefined {
  return requestedHeaderNames || source?.api?.headerNames || source?.mcp?.headerNames;
}
