/**
 * The `agentIgnoreFiles` setting: which ignore files the agent honours (like
 * Kiro's `agentIgnoreFiles`). Stored in the app's config.json:
 *
 *   "agentIgnoreFiles": [".nexgileignore", ".gitignore"],   // project-root files, in order
 *   "agentIgnoreGlobalFile": true                            // also honour <config dir>/nexgileignore
 *
 * - `agentIgnoreFiles` lists file names (or paths relative to the project root,
 *   e.g. `.git/info/exclude`) read from the project root. Default: `[".nexgileignore"]`.
 *   An empty list means no project ignore file is honoured.
 * - `agentIgnoreGlobalFile` turns the global ignore file (`~/.nexgile-opencode/nexgileignore`,
 *   or `$NEXGILE_CONFIG_DIR/nexgileignore`) on or off. Default: on.
 *
 * Files listed later take precedence over earlier ones, and every project file
 * over the global file ("last match wins" across the combined patterns).
 */

export const DEFAULT_AGENT_IGNORE_FILES: readonly string[] = ['.nexgileignore'];

export interface AgentIgnoreSettings {
  /** Project-root-relative ignore file names, in precedence order (lowest first). */
  files: string[];
  /** Honour the global ignore file. */
  globalFile: boolean;
}

/**
 * Validate one ignore file name: a relative path inside the project root
 * (no `..`, not absolute), forward slashes. Returns the cleaned name or null.
 */
export function normalizeAgentIgnoreFileName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');
  if (!name || name.length > 200) return null;
  if (name.startsWith('/') || name.startsWith('~') || /^[A-Za-z]:/.test(name)) return null;
  if (name.split('/').some((segment) => segment === '..' || segment === '' || segment === '.')) return null;
  return name;
}

/** Normalize stored values: defaults for missing ones, invalid and duplicate names dropped. */
export function normalizeAgentIgnoreSettings(raw: { files?: unknown; globalFile?: unknown } | null | undefined): AgentIgnoreSettings {
  const files: string[] = [];
  if (Array.isArray(raw?.files)) {
    for (const entry of raw.files) {
      const name = normalizeAgentIgnoreFileName(entry);
      if (name && !files.includes(name)) files.push(name);
    }
  } else {
    files.push(...DEFAULT_AGENT_IGNORE_FILES);
  }
  return { files, globalFile: raw?.globalFile !== false };
}

/** What the Settings page shows and edits (RPC `agentIgnore:getSettings`). */
export interface AgentIgnoreSettingsView extends AgentIgnoreSettings {
  /** Absolute path of the global ignore file. */
  globalFilePath: string;
  /** Its content ('' when it does not exist yet). */
  globalFileContent: string;
  /** Whether the global ignore file exists. */
  globalFileExists: boolean;
}
