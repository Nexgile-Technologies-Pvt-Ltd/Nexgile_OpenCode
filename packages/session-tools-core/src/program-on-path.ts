/**
 * Where a program lies that is called by its name. Windows looks for a name in the folder that the program is to work in
 * before it looks in PATH (libuv's `search_path`, `where.exe` and `cmd.exe` all do). So calling Git by its name, with an
 * opened folder to work in, would run a `git.exe` that lies in that folder, which may have come from anybody. On Windows
 * a program is therefore called by its whole path. Other systems look in PATH alone, and there the name stays.
 */
import { accessSync, constants, statSync } from 'node:fs';
import { posix, win32 } from 'node:path';

export interface PathLook {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  /** Whether a program lies there. */
  has?: (path: string) => boolean;
}

function isProgram(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    if (process.platform !== 'win32') accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** On Windows the name of a variable is the same in capitals and in small letters, but not in a copy of `process.env`. */
function variable(env: NodeJS.ProcessEnv, name: string): string {
  const key = Object.keys(env).find(one => one.toUpperCase() === name);
  return (key && env[key]) || (env === process.env ? '' : variable(process.env, name));
}

/** The folders of PATH. One that is relative would be a folder in whatever folder is open, so it is left out. */
function foldersOfPath({ platform = process.platform, env = process.env }: PathLook): string[] {
  const path = platform === 'win32' ? win32 : posix;
  return variable(env, 'PATH').split(path.delimiter).map(folder => folder.trim().replace(/^"(.*)"$/, '$1')).filter(folder => path.isAbsolute(folder));
}

/** Every file of that name in PATH, the first one first; on Windows also with each ending of a program. Takes the place of `where` and `which`. */
export function programsOnPath(name: string, look: PathLook = {}): string[] {
  const { platform = process.platform, env = process.env, has = isProgram } = look;
  const endings = platform === 'win32' && !win32.extname(name) ? ['', ...(variable(env, 'PATHEXT') || '.COM;.EXE;.BAT;.CMD').toLowerCase().split(';').filter(Boolean)] : [''];
  const path = platform === 'win32' ? win32 : posix;
  return foldersOfPath(look).flatMap(folder => endings.map(ending => path.join(folder, name + ending))).filter(has);
}

/** What to start for a program that is called by its name. */
export function programOnPath(name: string, look: PathLook = {}): string {
  const { platform = process.platform, env = process.env, has = isProgram } = look;
  if (platform !== 'win32') return name;
  for (const folder of foldersOfPath(look)) {
    // The two endings that Windows itself starts without a shell
    for (const ending of ['.com', '.exe']) {
      const path = win32.join(folder, name + ending);
      if (has(path)) return path;
    }
  }
  return nowhere(name, env);
}

/** A path at which nothing lies ends in the same "not found", and the name alone would be looked for in the folder. */
const nowhere = (name: string, env: NodeJS.ProcessEnv): string => win32.join(variable(env, 'SYSTEMROOT') || 'C:\\Windows', 'System32', 'not-installed', `${name}.exe`);

/** The same for a command that somebody wrote down, such as `npx` of an MCP server: it can be a script too, and a path stays as it is. */
export function commandOnPath(command: string, look: PathLook = {}): string {
  const { platform = process.platform, env = process.env } = look;
  if (platform !== 'win32' || /[\\/]/.test(command)) return command;
  // `npx` without an ending lies beside `npx.cmd`, for other shells
  return programsOnPath(command, look).find(path => win32.extname(path)) ?? nowhere(command, env);
}
