/**
 * Create global hooks / Create folder hooks (MSH-17, Settings → Hooks): the
 * hooks.json a user gets when they have none, as in the Coding Agent.
 *
 * A commented example rather than an empty skeleton. Nothing it writes runs
 * without one more deliberate act: the global starter is entirely commented
 * out (global hooks have no approval step, so uncommenting is the consent),
 * and the project starter's one live hook runs only once the user approves the
 * folder's hooks (MSH-15). An existing file is never touched.
 *
 * Commands are `node -e` rather than `echo`, which is a shell builtin on
 * Windows and would fail as a command.
 */

import { existsSync, mkdirSync, writeFileSync } from '../utils/guarded-fs.ts';
import { dirname, isAbsolute } from 'node:path';
import { getGlobalHooksJsonPath, getProjectHooksJsonPath } from './hooks-file.ts';
import { createProjectFile, makeProjectFolder } from '../agent/core/project-files.ts';

export type HooksJsonFileScope = 'global' | 'project';

const HEADER = `{
\t// Hooks run your own commands at points in a task. Comments and trailing
\t// commas are allowed here. Settings → Hooks lists what this file declares.
\t"version": 1,

\t"hooks": [`;

const FOOTER = `\t]
}
`;

const GLOBAL_BODY = `
\t\t// Nothing below runs until you uncomment it. Remove the leading "// " and
\t\t// save: the next task picks the change up.

\t\t// Announce that hooks are working, once per task.
\t\t//
\t\t// {
\t\t// \t"id": "hello",
\t\t// \t"event": "TaskStart",
\t\t// \t"description": "Proves hooks are running. Safe to delete.",
\t\t// \t"command": "node",
\t\t// \t"args": ["-e", "console.log('Nexgile hooks are active.')"]
\t\t// },

\t\t// A guard. Exit 2 means deny, and whatever the hook prints to stderr is
\t\t// handed to the agent as the reason. Only global hooks may declare
\t\t// "security", which also makes them fail closed if the hook itself breaks.
\t\t//
\t\t// {
\t\t// \t"id": "protect-secrets",
\t\t// \t"event": "PreToolUse",
\t\t// \t"enforcement": "security",
\t\t// \t"matcher": { "paths": ["**/.env*", "**/*.pem"] },
\t\t// \t"command": "node",
\t\t// \t"args": ["-e", "console.error('Credentials are edited by hand.'); process.exit(2)"]
\t\t// }
`;

const PROJECT_BODY = `
\t\t{
\t\t\t// Runs once at the start of every task in THIS folder, once you approve
\t\t\t// the folder's hooks (Settings → Hooks → Review).
\t\t\t"id": "hello",
\t\t\t"event": "TaskStart",
\t\t\t"description": "Proves this folder's hooks are running. Safe to delete.",
\t\t\t"command": "node",
\t\t\t"args": ["-e", "console.log('Project hooks are active.')"]
\t\t}

\t\t// Stop the agent finishing on a red build. Its output goes back to the
\t\t// agent to fix. "failureMode": "block" makes this a gate rather than a
\t\t// warning: a test runner exits 1 on failure, not 2.
\t\t//
\t\t// ,{
\t\t// \t"id": "final-validation",
\t\t// \t"event": "BeforeTaskComplete",
\t\t// \t"description": "Runs the test suite before a task may complete.",
\t\t// \t"command": "bun",
\t\t// \t"args": ["test"],
\t\t// \t"failureMode": "block",
\t\t// \t"timeoutMs": 120000
\t\t// }

\t\t// Format each file the agent edits, as it edits it. "{{filePath}}" is
\t\t// replaced by that file's absolute path when it is a whole argument.
\t\t//
\t\t// ,{
\t\t// \t"id": "format-on-write",
\t\t// \t"event": "PostFileSave",
\t\t// \t"matcher": { "paths": ["**/*.ts", "**/*.tsx"] },
\t\t// \t"command": "bunx",
\t\t// \t"args": ["prettier", "--write", "{{filePath}}"]
\t\t// }

\t\t// Give the agent a follow-up instruction. An agent hook runs nothing: its
\t\t// prompt is added to the conversation after the write.
\t\t//
\t\t// ,{
\t\t// \t"id": "docs-follow-up",
\t\t// \t"event": "PostFileSave",
\t\t// \t"type": "agent",
\t\t// \t"matcher": { "paths": ["src/api/**"] },
\t\t// \t"prompt": "If {{filePath}} changed a public API, update docs/API.md to match."
\t\t// }
`;

/** The starter hooks.json of a scope. */
export function starterHooksJson(scope: HooksJsonFileScope): string {
  return HEADER + (scope === 'global' ? GLOBAL_BODY : PROJECT_BODY) + FOOTER;
}

/** Where a scope's hooks.json lives. */
export function hooksJsonPathFor(scope: HooksJsonFileScope, projectRoot: string): string {
  return scope === 'global' ? getGlobalHooksJsonPath() : getProjectHooksJsonPath(projectRoot);
}

/**
 * The path of a scope's hooks.json, writing the starter when there is none.
 * An existing file is never touched: this is "take me there", not a reset.
 */
export function ensureHooksJsonFile(scope: HooksJsonFileScope, projectRoot: string): { path: string; created: boolean } {
  if (scope === 'project' && !isAbsolute(projectRoot)) {
    throw new Error(`Refusing to create project hooks for a folder that is not an absolute path: ${projectRoot || '(empty)'}`);
  }
  const path = hooksJsonPathFor(scope, projectRoot);
  if (existsSync(path)) return { path, created: false };
  if (scope === 'global') {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, starterHooksJson(scope), { encoding: 'utf-8', flag: 'wx' });
  } else {
    makeProjectFolder(dirname(path));
    createProjectFile(path, starterHooksJson(scope));
  }
  return { path, created: true };
}
