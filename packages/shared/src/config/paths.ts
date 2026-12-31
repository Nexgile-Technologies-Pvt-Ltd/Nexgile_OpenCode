/**
 * Centralized path configuration for Nexgile Code.
 *
 * `CONFIG_DIR` is the one place that decides where the app keeps its state
 * (`~/.nexgile-opencode` by default). Every other module joins onto it; never
 * join `homedir()` with the folder name directly (OSS #1062).
 *
 * Supports multi-instance development via the NEXGILE_CONFIG_DIR environment
 * variable. When running from a numbered folder (e.g., craft-tui-agent-1), the
 * detect-instance.sh script sets NEXGILE_CONFIG_DIR to ~/.nexgile-opencode-1,
 * allowing multiple instances to run simultaneously with separate configurations.
 *
 * Default (non-numbered folders): ~/.nexgile-opencode/
 * Instance 1 (-1 suffix): ~/.nexgile-opencode-1/
 * Instance 2 (-2 suffix): ~/.nexgile-opencode-2/
 *
 * Three modules re-derive this from the environment on purpose because they must
 * stay import-free: `interceptor-common.ts` (preloaded into the Pi subprocess)
 * and session-tools-core `handlers/config-validate.ts` and `handlers/skill-validate.ts`
 * (no dependency on shared).
 *
 * Until 2026-11 the default was `~/.nexgile`, a folder the Nexgile Code editor
 * extension uses too; before the namespace split the app (inherited from
 * upstream Craft Agents) kept its state in `~/.craft-agent`.
 * `legacy-config-migration.ts` copies the newest of those here on first launch.
 */

import { homedir } from 'os';
import { join } from 'path';

export const DEFAULT_CONFIG_DIR_NAME = '.nexgile-opencode';

/**
 * The default config directory name until 2026-11 (a folder the Nexgile Code
 * extension uses too). Only the one-time migrations read it.
 */
export const PREVIOUS_CONFIG_DIR_NAME = '.nexgile';

/**
 * Resolve the config directory: a non-empty NEXGILE_CONFIG_DIR wins, otherwise
 * `<home>/.nexgile-opencode`. Pure; `CONFIG_DIR` is this evaluated once at load.
 */
export function resolveConfigDir(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  const override = env.NEXGILE_CONFIG_DIR?.trim();
  return override ? override : join(home, DEFAULT_CONFIG_DIR_NAME);
}

export const CONFIG_DIR = resolveConfigDir();

/** Folder in the config folder where the running engine says where it answers, with its token (server-core `bootstrap/engine-endpoint.ts`). */
export const ENGINE_DIR_NAME = '.nexgile-engine';
