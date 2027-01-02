/**
 * Whatever reads or writes in the folders of a project goes over `utils/guarded-fs.ts` or its sister for promises: a module that takes the functions of Node itself
 * would follow a link that somebody committed to the runner's own files. A new module in one of these folders joins by itself; one elsewhere that reads a project's
 * files belongs on the list. Only whether something is there may be asked of Node itself, by a module that then says in words that the file is not available
 * (`agent/core/project-files.ts`). The editor and the files of a chat go over `server-core/src/handlers/allowed-files.ts`, which judges each file that it opened.
 */
import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Glob } from 'bun';

const PACKAGES = join(import.meta.dir, '../../../..');
/** All of whose modules read what a project brings along. */
const FOLDERS = ['steering', 'specs', 'skills', 'modes', 'custom-agents', 'slash-commands', 'hooks', 'mcp-config', 'setup-import', 'design-system', 'ignore', 'prompts', 'tasks', 'review'].map((name) => `shared/src/${name}`);
const MODULES = [
  ...['agent/claude-context', 'agent/permissions-config', 'agent/llm-tool', 'agent/editor/files', 'agent/core/always-ask', 'agent/core/charset-guard', 'agent/core/file-change-preview', 'agent/core/pre-tool-use', 'artifacts/project-artifacts',
    'codebase-index/walker', 'config/validators', 'look-back/take', 'plugins/brings', 'plugins/content', 'plugins/hooks', 'plugins/loader', 'plugins/manifest', 'projects/library', 'utils/files'].map((name) => `shared/src/${name}.ts`),
  ...['all-work/repository', 'artifacts/tool-callbacks', 'handlers/rpc/artifacts', 'handlers/rpc/modes', 'handlers/rpc/quoted-code', 'handlers/rpc/sources', 'handlers/rpc/specs', 'handlers/rpc/threads-background', 'handlers/rpc/workspace',
    'services/code-graph/folders', 'services/code-index/repository-survey', 'services/text-search', 'sessions/session-manager/checkpoints', 'sessions/session-manager/data-pages', 'sessions/session-manager/output-check', 'sessions/session-manager/plan-execution',
    'sessions/session-manager/prompt-commands', 'sessions/session-manager/spec-checkpoint', 'specs/spec-task-runner', 'threads/contract-files', 'threads/coordinator', 'threads/review', 'threads/runner', 'threads/service', 'threads/stack-apart', 'threads/try-out',
    'threads/verify', 'threads/worktrees', 'work-items/spec-task-match'].map((name) => `server-core/src/${name}.ts`),
];
/** The organisation's own repositories of skills, in the app's folder: nothing of a project. */
const NOT = new Set(['shared/src/skills/org-skills.ts']);

/** The functions of Node, and not only its types. */
const TAKES_NODE = /^import (?!type\b|\{ (?:existsSync, )?statSync \} from)(?:(?!^import )[^;])*? from ['"](?:node:)?fs(?:\/promises)?['"]|\bawait import\(['"](?:node:)?fs(?:\/promises)?['"]\)/m;

it('the modules that read a project take the guarded file functions', () => {
  const modules = [...FOLDERS.flatMap((folder) => [...new Glob('**/*.ts').scanSync(join(PACKAGES, folder))].filter((name) => !/(?:^|[\\/])__|\.test\.ts$/.test(name)).map((name) => `${folder}/${name.replaceAll('\\', '/')}`)), ...MODULES];
  expect(modules.length).toBeGreaterThan(200);
  expect(modules.filter((name) => !NOT.has(name) && TAKES_NODE.test(readFileSync(join(PACKAGES, name), 'utf8')))).toEqual([]);
});
