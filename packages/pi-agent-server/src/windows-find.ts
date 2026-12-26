/**
 * Pi's `find` tool on Windows.
 *
 * For a pattern with a folder in it, Pi 1.1.0 rewrites every `/` to `[/\\]` before it hands the
 * pattern to fd ("fd matches full paths using native separators on Windows"). That turns `**`
 * into two plain wildcards, so `**\/*`, `src/**\/*.js` and every other recursive pattern matched
 * nothing: Code Architect's first look at a project got "No files found matching pattern".
 * fd matches `/` against Windows paths as written, so on Windows a search goes to fd here,
 * unchanged, with the flags Pi uses, and leaves out `.git` and `node_modules` as Pi asks of a
 * host's search (its own fd call lists `.git`: 55 of a small repository's 68 results for `*`, and
 * enough in a large one to fill the 1000-result cap before the source files). A call before fd is
 * on this machine (Pi downloads it on first use) stays with Pi's own tool.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import {
  createFindToolDefinition,
  getAgentDir,
  type FindOperations,
} from '@earendil-works/pi-coding-agent';

/** fd, where Pi's tool manager keeps it (`<agent dir>/bin`) or on PATH; null when neither has it */
export function locateFd(
  exists: (path: string) => boolean = existsSync,
  env: NodeJS.ProcessEnv = process.env,
  agentDir: string = getAgentDir(),
  platform: NodeJS.Platform = process.platform,
): string | null {
  // Debian and Ubuntu name it fdfind
  const names = platform === 'win32' ? ['fd.exe'] : ['fd', 'fdfind'];
  const own = join(agentDir, 'bin', names[0]!);
  if (exists(own)) return own;
  for (const folder of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    const name = folder && names.find(candidate => exists(join(folder, candidate)));
    if (name) return join(folder, name);
  }
  return null;
}

function insideGitRepo(searchPath: string, exists: (path: string) => boolean): boolean {
  for (let current = searchPath; ; current = dirname(current)) {
    if (exists(join(current, '.git'))) return true;
    if (dirname(current) === current) return false;
  }
}

/** fd's arguments for one search: Pi's, with the pattern's `/` left as it is */
export function fdArgs(
  pattern: string,
  searchPath: string,
  options: { ignore: string[]; limit: number; insideGitRepo: boolean },
): string[] {
  const args = ['--glob', '--color=never', '--hidden'];
  if (!options.insideGitRepo) args.push('--no-require-git');
  args.push('--max-results', String(options.limit));
  // Pi passes `**/node_modules/**` and `**/.git/**`: fd excludes a folder by its name
  for (const glob of options.ignore) args.push('--exclude', glob.replace(/^\*\*\//, '').replace(/\/\*\*$/, ''));
  let effective = pattern;
  if (pattern.includes('/')) {
    args.push('--full-path');
    if (!pattern.startsWith('/') && !pattern.startsWith('**/') && pattern !== '**') effective = `**/${pattern}`;
  }
  args.push('--', effective, searchPath);
  return args;
}

/** The find tool's search, run with fd (absolute paths; Pi makes them relative) */
export function fdFindOperations(fdPath: string, exists: (path: string) => boolean = existsSync): FindOperations {
  return {
    exists: path => exists(path),
    glob: (pattern, searchPath, { ignore, limit }) => new Promise<string[]>((resolve, reject) => {
      const child = spawn(fdPath, fdArgs(pattern, searchPath, { ignore, limit, insideGitRepo: insideGitRepo(searchPath, exists) }), {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', chunk => { stdout += chunk.toString(); });
      child.stderr.on('data', chunk => { stderr += chunk.toString(); });
      child.on('error', error => reject(new Error(`Failed to run fd: ${error.message}`)));
      child.on('close', code => {
        const lines = stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        if (code !== 0 && lines.length === 0) reject(new Error(stderr.trim() || `fd exited with code ${code}`));
        else resolve(lines);
      });
    }),
  };
}

type FindTool = ReturnType<typeof createFindToolDefinition>;

/** Pi's find tool, its searches run by fd here on Windows (patterns as written, no .git) */
export function createFindTool(cwd: string, platform: NodeJS.Platform = process.platform): FindTool {
  const pi = createFindToolDefinition(cwd);
  if (platform !== 'win32') return pi;
  return {
    ...pi,
    execute: (toolCallId, params, signal, onUpdate, ctx) => {
      const fdPath = locateFd();
      const tool = fdPath ? createFindToolDefinition(cwd, { operations: fdFindOperations(fdPath) }) : pi;
      return tool.execute(toolCallId, params, signal, onUpdate, ctx);
    },
  };
}
