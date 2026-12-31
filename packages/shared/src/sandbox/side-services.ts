/** Which database of the workspace's servers a command works with (MCH-6, docs/cloud/databases-in-a-workspace.md). */
import { isAbsolute, join, relative, resolve, sep } from 'path';
import { sideDatabaseName } from '@nexgile/protocol/side-services';

/**
 * A command in the folder of a thread (`<config>/worktrees/<name>`), or below it, works with that thread's own database; every other one with the main
 * database, from which those of the threads are made.
 */
export function databaseOf(cwd: string, configDir: string): string {
  const [name] = relative(join(resolve(configDir), 'worktrees'), resolve(cwd)).split(sep);
  return sideDatabaseName(!name || name === '..' || isAbsolute(name) ? null : name);
}
