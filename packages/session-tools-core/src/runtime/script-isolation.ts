import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { posix, resolve } from 'node:path';
import { programsOnPath } from '../program-on-path.ts';

/**
 * The sandboxes that this machine has for a script, when no host put its own around it. One program does everything, so nothing
 * needs the rights of an administrator.
 *
 * - `isolateAgentScript`: for a script that an agent wrote (`script_sandbox`, `transform_data`). Nobody is asked before it runs, so
 *   it has nothing that an agent would have to ask for: it reads the files that it was given and the programs of the system, writes
 *   in the session's data folder, and reaches no network and no other program.
 * - `applyScriptIsolation`: for a script of the person's own, the check of a task (`automations/run-check.ts`). It reads what the
 *   person reads, because it looks at their files.
 */
export interface ScriptIsolationPlan {
  status: 'enforced' | 'unavailable';
  backend: 'sandbox-exec' | 'bwrap' | 'firejail' | 'none';
  command: string;
  args: string[];
}

/** What of this computer a script of an agent has. Real paths: a sandbox goes by where something lies, not by the links that lead there. */
export interface AgentScriptPlaces {
  /** The only folder in which it writes, and the one in which it runs. */
  writable: string;
  /** Files that it may read: itself, and what it was given. */
  readable: readonly string[];
  /** What its program needs outside of the folders of the system (`local-program.ts`). */
  program: readonly string[];
}

const usable = new Map<string, boolean>();

/** Whether the backend starts here: it can be installed and still be refused (a sandbox around this one, a kernel setting). */
function startsHere(binary: string, args: string[], name = binary): boolean {
  let known = usable.get(name);
  if (known === undefined) {
    known = programsOnPath(binary).length > 0 && spawnSync(binary, args, { stdio: 'ignore' }).status === 0;
    usable.set(name, known);
  }
  return known;
}

const quoted = (path: string): string => `"${path.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const subpaths = (paths: readonly string[]): string => paths.map(path => `(subpath ${quoted(path)})`).join(' ');

/** A macOS profile: macOS path rules whatever the host it is built on. */
export function buildDarwinSandboxProfile(sessionDir: string): string {
  return [
    '(version 1)',
    '(deny default)',
    '(allow process*)',
    '(allow sysctl-read)',
    '(allow file-read*)',
    '(deny file-write*)',
    `(allow file-write* ${subpaths([posix.resolve(sessionDir)])})`,
    '(deny network*)',
  ].join(' ');
}

const isBelow = (path: string, folder: string): boolean => path === folder || path.startsWith(folder === '/' ? '/' : `${folder}/`);

/** Where people, their disks and the programs that run keep their files on a Mac. */
const DARWIN_HIDDEN = ['/Users', '/Volumes', '/private/tmp', '/private/var/folders'];

/** The same for a script of an agent: no file of a person, but for those that it was given. The last rule that fits counts. */
export function agentDarwinProfile({ writable, readable, program }: AgentScriptPlaces, homes: readonly string[] = homesHere()): string {
  const hidden = [...new Set([...DARWIN_HIDDEN, ...homes])];
  const back = [...program, ...readable, writable].filter(path => hidden.some(folder => isBelow(path, folder)));
  // A program asks for each folder on the way to its files. That they are there is no secret, and what else is in them stays one
  const onTheWay = new Set<string>();
  for (const path of back) for (let at = posix.dirname(path); at !== '/' && at !== '.'; at = posix.dirname(at)) onTheWay.add(at);
  return [
    '(version 1)',
    '(deny default)',
    '(allow process*)',
    '(allow sysctl-read)',
    '(allow file-read*)',
    `(deny file-read* ${subpaths(hidden)})`,
    ...(onTheWay.size > 0 ? [`(allow file-read-metadata ${[...onTheWay].map(path => `(literal ${quoted(path)})`).join(' ')})`] : []),
    ...(back.length > 0 ? [`(allow file-read* ${subpaths(back)})`] : []),
    '(deny file-write*)',
    `(allow file-write* ${subpaths([writable])} (literal "/dev/null"))`,
    '(deny network*)',
  ].join(' ');
}

/**
 * Bubblewrap's arguments: everything readable, only `sessionRoot` writable, no network and none of the machine's other
 * processes. `/proc` can be mounted only with a process namespace of its own. Without `/run` it reaches no service of the
 * machine either, such as Docker's, which would do outside of the sandbox whatever it asks for.
 */
export function bubblewrapArgs(sessionRoot: string): string[] {
  return [
    '--die-with-parent',
    '--unshare-net',
    '--unshare-pid',
    '--ro-bind', '/', '/',
    '--tmpfs', '/run',
    ...RUN_KEPT.flatMap(path => ['--ro-bind-try', path, path]),
    '--bind', sessionRoot, sessionRoot,
    '--proc', '/proc',
    '--dev', '/dev',
    '--',
  ];
}

/** Of `/run`: the programs of NixOS, and the disks of the person. */
const RUN_KEPT = ['/run/current-system', '/run/wrappers', '/run/media', '/run/mount'];

/** The programs and libraries of a Linux, where everybody may read them, and the few files beside them that programs look at. Nothing of a person is there. */
const LINUX_SYSTEM = [
  '/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32', '/nix/store', '/gnu/store', '/snap', '/home/linuxbrew/.linuxbrew', '/run/current-system',
  '/etc/ld.so.cache', '/etc/ld.so.conf', '/etc/ld.so.conf.d', '/etc/alternatives', '/etc/localtime', '/etc/mime.types', '/etc/fonts', '/etc/ssl/openssl.cnf', '/etc/pki/tls/openssl.cnf', '/etc/crypto-policies',
];

/** The same for a script of an agent: nothing of this computer is there but the system's programs and what it was given. */
export function agentBubblewrapArgs({ writable, readable, program }: AgentScriptPlaces): string[] {
  const shown = (paths: readonly string[], how = '--ro-bind-try') => paths.flatMap(path => [how, path, path]);
  return [
    '--die-with-parent',
    '--new-session',
    '--unshare-net',
    '--unshare-pid',
    '--unshare-ipc',
    '--cap-drop', 'ALL',
    ...shown(LINUX_SYSTEM),
    '--proc', '/proc',
    '--dev', '/dev',
    ...shown(program),
    ...shown(readable, '--ro-bind'),
    '--bind', writable, writable,
    // No `/tmp` of its own: a file written there, or beside these, would be gone without a word
    '--remount-ro', '/',
    '--chdir', writable,
    '--',
  ];
}

const real = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

/** The home folder as the system knows it and as `HOME` says it. */
function homesHere(): string[] {
  let known = '';
  try {
    known = userInfo().homedir;
  } catch {
    // a user without an entry, as in a container
  }
  return [homedir(), known].filter(Boolean).map(real).filter(path => path !== '/');
}

const MAC_STARTS = ['-p', '(version 1) (allow default)', '/usr/bin/true'];

/**
 * Whether a script of an agent can be kept apart here. Where it cannot (Windows, a Linux without bubblewrap), `script_sandbox` refuses it, and `transform_data`
 * starts it as the command that it is: the person is asked as for one (`checkScriptCall` in `agent/core/pre-tool-use.ts`).
 */
export function canIsolateAgentScripts(): boolean {
  const nothing = { writable: process.platform === 'darwin' ? '/private/var/empty' : '/var', readable: [], program: [] };
  if (process.platform === 'darwin') return startsHere('sandbox-exec', ['-p', agentDarwinProfile(nothing), '/usr/bin/true'], 'sandbox-exec for agents');
  return process.platform === 'linux' && startsHere('bwrap', [...agentBubblewrapArgs(nothing), 'true'], 'bwrap for agents');
}

/** Wrap a script of an agent. Null: nothing here can do it. */
export function isolateAgentScript(command: string, args: readonly string[], places: AgentScriptPlaces): ScriptIsolationPlan | null {
  if (!canIsolateAgentScripts()) return null;
  return process.platform === 'darwin'
    ? { status: 'enforced', backend: 'sandbox-exec', command: 'sandbox-exec', args: ['-p', agentDarwinProfile(places), command, ...args] }
    : { status: 'enforced', backend: 'bwrap', command: 'bwrap', args: [...agentBubblewrapArgs(places), command, ...args] };
}

/**
 * Wrap a script of the person's own so that it writes only in the given folder and reaches no network.
 *
 * - macOS: one sandbox-exec profile (nested ones fail)
 * - Linux: bubblewrap (preferred) or firejail
 * - others: unavailable, and the script is not run
 */
export function applyScriptIsolation(command: string, args: string[], sessionDir: string): ScriptIsolationPlan {
  const sessionRoot = resolve(sessionDir);

  if (process.platform === 'darwin' && startsHere('sandbox-exec', MAC_STARTS)) {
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
