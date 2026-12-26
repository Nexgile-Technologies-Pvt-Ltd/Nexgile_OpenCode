import { createFindToolDefinition } from '@earendil-works/pi-coding-agent';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { locateFd } from '../windows-find.ts';
import { matchesGlob } from '../../../shared/src/utils/glob-match.ts';

/**
 * Pi's find tool, searching with the app's own ripgrep where fd cannot do it: on Windows, whose separators fd's
 * full-path glob does not match, and on a machine without fd. Pi would download fd from GitHub there, which a closed
 * network refuses ("fd is not available and could not be downloaded").
 */
export function createPortableFindTool(cwd: string, ripgrepPath?: string, fd: string | null = locateFd()) {
  if (!ripgrepPath || (process.platform !== 'win32' && fd)) return createFindToolDefinition(cwd);
  const definition = createFindToolDefinition(cwd);
  return {
    ...definition,
    execute: (...call: Parameters<typeof definition.execute>) => {
      const activeSignal = call[2];
      const tool = createFindToolDefinition(cwd, { operations: {
        exists: existsSync,
        glob: (pattern, root, options) => new Promise<string[]>((resolve, reject) => {
          const args = ['--files', '--hidden', '--color=never'];
          let insideGitRepo = false;
          for (let directory = root; ; directory = dirname(directory)) {
            if (existsSync(join(directory, '.git'))) { insideGitRepo = true; break; }
            if (dirname(directory) === directory) break;
          }
          if (!insideGitRepo) args.push('--no-require-git');
          // Inclusion globs override .gitignore in rg; filter candidates after enumeration.
          for (const ignored of options.ignore) args.push('--glob', `!${ignored}`);
          const child = spawn(ripgrepPath, args, { cwd: root, windowsHide: true, signal: activeSignal });
          const lines = createInterface({ input: child.stdout });
          const found: string[] = [];
          let stderr = '';
          let limited = false;
          child.stderr.on('data', chunk => { stderr += chunk.toString(); });
          lines.on('line', line => {
            const path = line.replaceAll('\\', '/');
            // Preserve fd's smart-case matching: lowercase patterns ignore case.
            if (!limited && matchesGlob(path, pattern, { nocase: !/[A-Z]/.test(pattern) })) {
              found.push(path);
              if (found.length >= options.limit) { limited = true; child.kill(); }
            }
          });
          child.on('error', reject);
          child.on('close', code => {
            lines.close();
            if (activeSignal?.aborted) reject(new Error('Operation aborted'));
            else if (!limited && code !== 0 && code !== 1) reject(new Error(stderr.trim() || `rg exited with code ${code}`));
            else resolve(found.sort());
          });
        }),
      } });
      return tool.execute(...call);
    },
  };
}
