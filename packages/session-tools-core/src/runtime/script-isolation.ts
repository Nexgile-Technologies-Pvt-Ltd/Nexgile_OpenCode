import { spawnSync } from 'node:child_process';
import { posix, resolve } from 'node:path';
import { programsOnPath } from '../program-on-path.ts';

/**
 * The sandbox `script_sandbox` puts around a script on the person's own computer: writes only in the session's folder,
 * and no network. One program does both, so nothing needs the rights of an administrator.
 */
export interface ScriptIsolationPlan {
  status: 'enforced' | 'unavailable';
  backend: 'sandbox-exec' | 'bwrap' | 'firejail' | 'none';
  command: string;
  args: string[];
}

const usable = new Map<string, boolean>();

/** Whether the backend starts here: it can be installed and still be refused (a sandbox around this one, a kernel setting). */
function startsHere(binary: string, args: string[]): boolean {
  let known = usable.get(binary);
  if (known === undefined) {
    known = programsOnPath(binary).length > 0 && spawnSync(binary, args, { stdio: 'ignore' }).status === 0;
    usable.set(binary, known);
  }
  return known;
}

function escapeSandboxPath(path: string): string {
  return path.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function buildDarwinSandboxProfile(sessionDir: string): string {
  // A macOS profile: macOS path rules whatever the host it is built on
  const escapedRoot = escapeSandboxPath(posix.resolve(sessionDir));
  return [
    '(version 1)',
    '(deny default)',
    '(allow process*)',
    '(allow sysctl-read)',
    '(allow file-read*)',
    '(deny file-write*)',
    `(allow file-write* (subpath "${escapedRoot}"))`,
    '(deny network*)',
  ].join(' ');
}

/**
 * Bubblewrap's arguments: everything readable, only `sessionRoot` writable, no network and none of the machine's other
 * processes. `/proc` can be mounted only with a process namespace of its own.
 */
export function bubblewrapArgs(sessionRoot: string): string[] {
  return [
    '--die-with-parent',
    '--unshare-net',
    '--unshare-pid',
    '--ro-bind', '/', '/',
    '--bind', sessionRoot, sessionRoot,
    '--proc', '/proc',
    '--dev', '/dev',
    '--',
  ];
}

/**
 * Wrap a script so that it writes only in the session's folder and reaches no network.
 *
 * - macOS: one sandbox-exec profile (nested ones fail)
 * - Linux: bubblewrap (preferred) or firejail
 * - others: unavailable, and script_sandbox refuses the script
 */
export function applyScriptIsolation(command: string, args: string[], sessionDir: string): ScriptIsolationPlan {
  const sessionRoot = resolve(sessionDir);

  if (process.platform === 'darwin' && startsHere('sandbox-exec', ['-p', '(version 1) (allow default)', '/usr/bin/true'])) {
    return {
      status: 'enforced',
      backend: 'sandbox-exec',
      command: 'sandbox-exec',
      args: ['-p', buildDarwinSandboxProfile(sessionRoot), command, ...args],
    };
  }

  if (process.platform === 'linux') {
    if (startsHere('bwrap', [...bubblewrapArgs('/tmp'), 'true'])) {
      return { status: 'enforced', backend: 'bwrap', command: 'bwrap', args: [...bubblewrapArgs(sessionRoot), command, ...args] };
    }
    if (startsHere('firejail', ['--quiet', '--net=none', '--', 'true'])) {
      return {
        status: 'enforced',
        backend: 'firejail',
        command: 'firejail',
        args: ['--quiet', '--net=none', `--private=${sessionRoot}`, `--whitelist=${sessionRoot}`, '--', command, ...args],
      };
    }
  }

  return { status: 'unavailable', backend: 'none', command, args };
}
