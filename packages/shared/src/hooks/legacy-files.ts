/**
 * OpenCode's older hook files (E7-1): one `<id>.json` per hook in
 * `.nexgile/hooks/` (project) and `<config dir>/hooks/` (global). Since MSH-20
 * they are only read by the one-time migration into hooks.json (migration.ts);
 * nothing runs them.
 */

import { existsSync, readdirSync, statSync } from '../utils/guarded-fs.ts';
import { basename, join } from 'node:path';
import { getGlobalHooksDir, getProjectHooksDir } from '../nexgile-project/paths.ts';
import { isValidHookId, parseHookDefinition } from './schema.ts';
import type { HookFileScope, HookLoadIssue, HooksLoadResult, LoadedHook } from './types.ts';
import { readProjectText } from '../agent/core/project-files.ts';

/** The folder older hook files of a scope live in. */
export function getHooksDir(scope: HookFileScope, projectRoot: string): string {
  return scope === 'global' ? getGlobalHooksDir() : getProjectHooksDir(projectRoot);
}

/** Read and validate one older hook file. */
export function readHookFile(filePath: string, id: string, scope: HookFileScope): { hook?: LoadedHook; issue?: HookLoadIssue } {
  let text: string;
  try {
    text = readProjectText(filePath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { issue: { id, scope, filePath, messages: [`Could not read the file: ${message}`] } };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { issue: { id, scope, filePath, messages: [`Not valid JSON: ${message}`] } };
  }
  if (!isValidHookId(id)) {
    return { issue: { id, scope, filePath, messages: [`"${id}.json" is not a valid hook file name (use letters, digits, ".", "_" and "-")`] } };
  }
  const parsed = parseHookDefinition(raw, id);
  if (!parsed.ok) {
    return { issue: { id, scope, filePath, ...(parsed.name ? { name: parsed.name } : {}), messages: parsed.messages } };
  }
  return { hook: { id, scope, filePath, hook: parsed.hook } };
}

/** The `*.json` files of a hooks folder (sorted; none when it does not exist). */
export function listHookFileNames(dir: string): string[] {
  try {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
    return readdirSync(dir)
      .filter(name => name.endsWith('.json') && !name.startsWith('.'))
      .filter(name => {
        try {
          return statSync(join(dir, name)).isFile();
        } catch {
          return false;
        }
      })
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

/**
 * Load every `*.json` file of an older hooks folder. Files that do not
 * validate are reported in `issues`; the others load.
 */
export function loadHooksFromDir(dir: string, scope: HookFileScope): HooksLoadResult {
  const result: HooksLoadResult = { hooks: [], issues: [] };
  for (const name of listHookFileNames(dir)) {
    const { hook, issue } = readHookFile(join(dir, name), basename(name, '.json'), scope);
    if (hook) result.hooks.push(hook);
    if (issue) result.issues.push(issue);
  }
  return result;
}
