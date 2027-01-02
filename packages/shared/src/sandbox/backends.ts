/**
 * Sandbox backends (issue #11): how a command is wrapped on each platform.
 *
 * - Linux: bubblewrap. The host filesystem is read-only; the working directory,
 *   the session folder and a private /tmp are writable; credential folders are
 *   hidden; the command gets its own PID namespace and, unless the network is
 *   open, its own empty network namespace.
 * - macOS: sandbox-exec (Seatbelt) with the same file rules and network rules.
 * - Windows: WSL2. The command runs in the Linux VM under bubblewrap inside the
 *   default distro, with the Windows drive paths translated to /mnt/<drive>.
 *
 * Building a plan is pure (tested on every platform), except that a Seatbelt profile also names the
 * resolved path of each path that exists (seatbeltPaths). Detection runs probes.
 */

import { spawn } from 'child_process';
import { realpathSync } from 'fs';
import { posix } from 'path';
import { bunStartFlags } from '../utils/bun-start-flags.ts';
import { APPLE_FOLDERS_ENV, type AppleFolders } from './apple-folders.ts';
import { ownSystem } from './own-system.ts';
import { SANDBOX_CHAT_PORTS_ENV } from './chat-ports.ts';
import { SANDBOX_DATABASE_ENV, SANDBOX_DOCKER_PORTS_ENV, SANDBOX_PHONE_PORTS_ENV, SANDBOX_SERVICES_ENV } from './settings.ts';
import { SANDBOX_SYSTEMS_BRIDGE_ENV } from './systems.ts';
import { systemTreeArgs, type SystemTree } from './system-tree.ts';

export type SandboxBackendKind = 'bwrap' | 'sandbox-exec' | 'wsl';

export interface SandboxBackendInfo {
  kind: SandboxBackendKind | null;
  /** Why no backend is available (shown in Settings). */
  reason?: string;
  /** Network modes the backend can enforce. */
  supportsLimitedNetwork: boolean;
  /**
   * Whether the Claude Agent SDK can sandbox its Bash tool here. It brings its
   * own sandbox, which on Linux needs socat besides bubblewrap and a user
   * namespace inside bubblewrap's, and has no WSL2 mode on Windows. When false,
   * Claude sessions get no Bash tool while the sandbox is on, instead of running
   * commands outside it.
   */
  claudeSdk?: { supported: boolean; reason?: string };
  /** MCH-11: on a company's Mac those of `CLOSED_ON_OWN_MAC` that this macOS knows. */
  closedOnOwnMac?: readonly string[];
  /** On a Mac the temp and the cache folder that the system gives this user's programs (apple-folders.ts). */
  userFolders?: readonly string[];
}

/** How a limited-network command reaches the session's egress proxy. */
export type EgressRoute =
  | {
    kind: 'unix';
    socketPath: string;
    bridgeScript: string;
    runtime: string;
    runtimeEnv: Record<string, string>;
    /**
     * Variables the bridge's runtime must not read at its start (Node's `NODE_OPTIONS` and the like, RUN-16): a
     * `/bin/sh` step moves each one that is set to `NEXGILE_SANDBOX_KEEP_<NAME>` before it runs the runtime, and the
     * bridge puts them back for the command (`BRIDGE_KEEP_PREFIX`).
     */
    asideEnv?: readonly string[];
  }
  | { kind: 'tcp'; port: number };

/** What the bridge's set-aside variables are called while it starts (`EgressRoute.asideEnv`). */
export const BRIDGE_KEEP_PREFIX = 'NEXGILE_SANDBOX_KEEP_';

/**
 * The `sh -c` script that moves `names` aside (each one that is set, even to nothing) and then runs its arguments.
 * The names are the caller's own and checked here; a value is only ever expanded inside double quotes.
 */
export function bridgeAsideScript(names: readonly string[]): string {
  const steps = names.map(name => {
    if (!/^[A-Z_][A-Z0-9_]*$/.test(name)) throw new Error(`bridgeAsideScript: ${name} is not a variable name`);
    const kept = `${BRIDGE_KEEP_PREFIX}${name}`;
    return `if [ "\${${name}+set}" = set ]; then ${kept}="\$${name}"; export ${kept}; unset ${name}; fi`;
  });
  return [...steps, 'exec "$@"'].join('; ');
}

/** `isReadOnly`: also for a single file, such as another `/etc/passwd`. */
export interface SandboxMount {
  source: string;
  target: string;
  isReadOnly?: boolean;
}

export interface SandboxPlanInput {
  backend: SandboxBackendKind;
  /** The program to run inside, and its arguments. */
  file: string;
  args: string[];
  cwd: string;
  /** Writable paths (they must exist). */
  writable: string[];
  /** Extra read-only paths that would otherwise be hidden (e.g. the workspace inside the config folder). */
  readable: string[];
  /** Paths to hide: folders become empty, files read as empty. Only existing paths. */
  hidden: Array<{ path: string; isDirectory: boolean }>;
  /** Private temp folder for this session, mounted as /tmp. */
  tmpDir: string;
  network: 'blocked' | 'limited' | 'open';
  egress?: EgressRoute;
  /**
   * MCH-11: on a company's Mac. With `limited` network a command reaches the servers of the workspace at `localhost`, as it does in a container, but not these
   * ports. A Mac has one `localhost` for all its programs, so without this none is open: on a person's own Mac it has more than a workspace.
   * `rules`: what is closed besides (`SandboxBackendInfo.closedOnOwnMac`).
   */
  ownMac?: { closedPorts: readonly number[]; rules: readonly string[] };
  /** On a Mac: the folders of this session inside of the user's own ones, for Apple's programs. */
  appleFolders?: AppleFolders;
  /** Paths that must stay visible because the runtime or bridge lives there (Linux /tmp AppImage mounts). */
  runtimeDirs?: string[];
  /**
   * An interactive shell on its own PTY (RUN-07's cloud terminal): bubblewrap leaves out
   * `--new-session`, so the shell keeps the PTY as its controlling terminal and job control works.
   */
  interactive?: boolean;
  /**
   * RUN-17: the folder of this sandbox's inbound socket (a dev server's): bound at
   * {@link SANDBOX_INBOUND_DIR}, and the bridge told to listen there. Only with `limited` network
   * through the Unix-socket bridge; every other sandbox unsets the variable.
   */
  inbound?: { dir: string };
  /**
   * MCH-12: files that stand in place of the image's in the sandbox (`target` exists), and the file for the bridge
   * (`systems.ts`). Only with `limited` network through the Unix-socket bridge.
   */
  systems?: { overlays: { source: string; target: string }[]; bridge: string };
  /** SHW-6: folders that stand in place of others (`target` exists), writable: a person's own state for a program that keeps it in the home folder. */
  mounts?: readonly SandboxMount[];
  /** MCH-5: the folder with the open ports of the workspace's containers, for the bridge; with the same network only. */
  dockerPorts?: string;
  /** MCH-8: the same for the workspace's phones. */
  phonePorts?: string;
  /** The same for the servers of the chat (`chat-ports.ts`). */
  chatPorts?: string;
  /** MCH-6: the folder of the workspace's databases and the one that this command works with, for the bridge; with the same network only. */
  services?: { folder: string; database: string };
  /** MCH-5: the workspace's own system folders in place of the image's (`system-tree.ts`). */
  system?: SystemTree;
  /** Runs in the sandbox in front of everything else there: a limit that counts this sandbox alone (`SANDBOX_OWN_NPROC_ENV`). */
  limit?: readonly string[];
  /** Devices of the machine, as they are: the workspace's graphics card (MCH-10, `graphics.ts`), or the processor's virtualisation for a phone (MCH-8). */
  devices?: readonly string[];
}

export interface SandboxPlan {
  file: string;
  args: string[];
  /** Variables to add to the command's environment. */
  env: Record<string, string>;
}

/** Port the bridge listens on inside the Linux network namespace. */
export const SANDBOX_PROXY_PORT = 3128;
/** Where the private bridge folder appears inside the Linux sandbox. */
export const SANDBOX_BRIDGE_DIR = '/tmp/.nexgile-sandbox';
/** Where a dev server's own inbound socket folder appears inside its sandbox (RUN-17). */
export const SANDBOX_INBOUND_DIR = '/tmp/.nexgile-inbound';
/** The inbound socket's name in that folder. */
export const SANDBOX_INBOUND_SOCKET_NAME = 'in.sock';
/** Tells the bridge where to listen for inbound connections; set inside the sandbox only (RUN-17). */
export const SANDBOX_INBOUND_ENV = 'NEXGILE_SANDBOX_INBOUND_SOCKET';

const PROXY_VARS = [
  'HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy',
  'npm_config_proxy', 'npm_config_https_proxy', 'YARN_HTTP_PROXY', 'YARN_HTTPS_PROXY',
  'GLOBAL_AGENT_HTTP_PROXY', 'GLOBAL_AGENT_HTTPS_PROXY',
];

/**
 * Java reads none of the variables below, so Gradle, Maven and every Java program found no way out of a sandbox. These
 * options are read by each JVM at its start; the last one makes Maven's own HTTP client use them. What the command had
 * already is kept, and wins where it names the same option (the last one counts).
 */
export function javaProxyOptions(url: string, inherited = ''): string {
  const { hostname, port } = new URL(url);
  return [
    ...['http', 'https'].flatMap(scheme => [`-D${scheme}.proxyHost=${hostname}`, `-D${scheme}.proxyPort=${port}`]),
    '-Dhttp.nonProxyHosts=localhost|127.*|[::1]',
    '-Daether.transport.http.useSystemProperties=true',
    '-Daether.connector.http.useSystemProperties=true',
    inherited,
  ].filter(Boolean).join(' ');
}

/**
 * proxy.golang.org hands larger modules (and Go's own toolchains) out from storage.googleapis.com, a host that serves
 * anybody's files and so is not on the allow list. With `|`, unlike Go's default `,`, any error makes Go fetch the module
 * from its repository instead (github.com is on the list); sum.golang.org still checks what it got.
 */
export const GO_PROXY = 'https://proxy.golang.org|direct';

export function proxyEnv(url: string, inherited: Readonly<Record<string, string | undefined>> = process.env): Record<string, string> {
  const noProxy = 'localhost,127.0.0.1,::1';
  return {
    HTTP_PROXY: url, HTTPS_PROXY: url, http_proxy: url, https_proxy: url,
    ALL_PROXY: url, all_proxy: url,
    npm_config_proxy: url, npm_config_https_proxy: url, YARN_HTTP_PROXY: url, YARN_HTTPS_PROXY: url,
    GLOBAL_AGENT_HTTP_PROXY: url, GLOBAL_AGENT_HTTPS_PROXY: url,
    NO_PROXY: noProxy, no_proxy: noProxy,
    // Node 24+ fetch and https follow HTTP(S)_PROXY with this set
    NODE_USE_ENV_PROXY: '1',
    JAVA_TOOL_OPTIONS: javaProxyOptions(url, inherited.JAVA_TOOL_OPTIONS),
    GOPROXY: inherited.GOPROXY?.trim() || GO_PROXY,
    // Lets tools and the agent see that they are sandboxed
    NEXGILE_SANDBOX_NETWORK: 'limited',
  };
}

function depth(path: string): number {
  return path.split('/').filter(Boolean).length;
}

function under(path: string, root: string): boolean {
  return path === root || path.startsWith(root.endsWith('/') ? root : `${root}/`);
}

/** Where a path leads, without the links on the way; a path that is not there (yet) stays as it is. */
function realOf(path: string, resolvePath: (path: string) => string = realpathSync.native): string {
  try {
    return resolvePath(path);
  } catch {
    return path;
  }
}

/**
 * The mounts that hide folders and bring others back inside them, in their order: shallow to deep, so hiding ~/.nexgile-opencode
 * and then binding the session folder inside it works, and so does binding the home folder as the working directory and
 * then hiding ~/.ssh inside it.
 *
 * What is hidden is hidden where it really is: ~/.ssh is a link for whoever keeps their settings in a repository, and
 * bubblewrap mounts nothing on a link (older versions follow a relative one).
 *
 * A folder that is bound keeps its name, so that bubblewrap refuses it when it is a link. An agent writes in its folders, and
 * could put a link to any place where the next command gets a folder, writable. Only the way to a hidden folder is taken
 * from the real one: the folder of the app can lie on another disk. Where an older version would follow the link into a
 * hidden folder, it is left out.
 */
function bwrapMounts(input: SandboxPlanInput, mapPath: (p: string) => string, resolvePath?: (path: string) => string): string[] {
  const hidden = input.hidden.map(({ path, isDirectory }) => ({ said: mapPath(path), real: mapPath(realOf(path, resolvePath)), isDirectory }))
    // ~/.netrc that leads to /dev/null hides nothing, and the sandbox has devices of its own
    .filter(({ real }) => !under(real, '/dev') && !under(real, '/proc'));
  const bound = (paths: readonly string[]) => new Map(paths.flatMap((path): [string, string][] => {
    const [said, real] = [mapPath(path), mapPath(realOf(path, resolvePath))];
    const around = hidden.filter(h => under(said, h.said)).sort((a, b) => depth(b.said) - depth(a.said))[0];
    const at = around ? around.real + said.slice(around.said.length) : said;
    return real !== at && hidden.some(h => under(real, h.real)) ? [] : [[at, real]];
  }));
  const [readable, writable] = [bound(input.readable), bound(input.writable)];
  const empty = new Map(hidden.map(h => [h.real, h.isDirectory]));
  // In a folder that is empty already, a mount would only show the name of what is hidden
  const isInEmpty = (path: string): boolean => {
    const back = [...readable.values(), ...writable.values()];
    const around = [...empty.keys(), ...back].filter(one => one !== path && under(path, one)).sort((a, b) => depth(b) - depth(a))[0];
    return around !== undefined && empty.get(around) === true && !back.includes(around);
  };
  // `leads`: where a link leads, as an older version follows it: what is hidden in there is hidden after it
  const mounts: { path: string; leads: string; rank: number; args: string[] }[] = [];
  for (const [path, isDirectory] of empty) if (!isInEmpty(path)) mounts.push({ path, leads: path, rank: 0, args: isDirectory ? ['--tmpfs', path] : ['--ro-bind', '/dev/null', path] });
  // Each of them was there a moment ago. What is taken away meanwhile (the worktree of another thread that is over) is not shown, and the command runs
  for (const [path, leads] of readable) mounts.push({ path, leads, rank: 1, args: ['--ro-bind-try', path, path] });
  for (const [path, leads] of writable) mounts.push({ path, leads, rank: 2, args: ['--bind', path, path] });
  mounts.sort((a, b) => depth(a.leads) - depth(b.leads) || a.rank - b.rank || a.path.localeCompare(b.path));
  return mounts.flatMap(mount => mount.args);
}

function buildBwrapArgs(input: SandboxPlanInput, mapPath: (p: string) => string = p => p, resolvePath?: (path: string) => string): { args: string[]; env: Record<string, string> } {
  const args = [
    '--die-with-parent',
    // setsid: the command can't type into the terminal it was started from (TIOCSTI). An
    // interactive shell owns its PTY alone (the host holds only the master), so it keeps it.
    ...(input.interactive ? [] : ['--new-session']),
    '--unshare-pid',
    '--ro-bind', '/', '/',
    ...(input.system ? systemTreeArgs(input.system) : []),
    '--dev', '/dev',
    ...(input.devices ?? []).flatMap(path => ['--dev-bind-try', path, path]),
    '--proc', '/proc',
    '--bind', mapPath(input.tmpDir), '/tmp',
  ];
  for (const dir of input.runtimeDirs ?? []) {
    const p = mapPath(dir);
    if (under(p, '/tmp')) args.push('--ro-bind-try', p, p);
  }
  args.push(...bwrapMounts(input, mapPath, resolvePath));
  for (const { source, target, isReadOnly } of input.mounts ?? []) args.push(isReadOnly ? '--ro-bind' : '--bind', mapPath(source), mapPath(target));
  for (const { source, target } of input.systems?.overlays ?? []) args.push('--ro-bind', mapPath(source), target);

  const env: Record<string, string> = { TMPDIR: '/tmp', NEXGILE_SANDBOX: 'bwrap', NEXGILE_SANDBOX_NETWORK: input.network };
  let inner = [input.file, ...input.args];
  if (input.network !== 'open') args.push('--unshare-net');
  // No network: drop any proxy the app inherited, so tools fail fast instead of trying to reach it
  if (input.network === 'blocked') for (const key of PROXY_VARS) args.push('--unsetenv', key);
  if (input.network === 'limited' && input.egress?.kind === 'unix') {
    const { socketPath, bridgeScript, runtime, runtimeEnv, asideEnv } = input.egress;
    const bridgeDir = posix.dirname(mapPath(bridgeScript));
    args.push('--bind', bridgeDir, SANDBOX_BRIDGE_DIR);
    inner = [
      ...(asideEnv?.length ? ['/bin/sh', '-c', bridgeAsideScript(asideEnv), 'nexgile-bridge'] : []),
      runtime,
      // RUN-21: the bridge starts in the command's folder; on Bun it must not read that folder's bunfig.toml or .env
      ...bunStartFlags(runtime, 'linux'),
      `${SANDBOX_BRIDGE_DIR}/${posix.basename(mapPath(bridgeScript))}`,
      `${SANDBOX_BRIDGE_DIR}/${posix.basename(mapPath(socketPath))}`,
      String(SANDBOX_PROXY_PORT),
      ...inner,
    ];
    Object.assign(env, runtimeEnv, proxyEnv(`http://127.0.0.1:${SANDBOX_PROXY_PORT}`));
    if (input.systems) args.push('--setenv', SANDBOX_SYSTEMS_BRIDGE_ENV, input.systems.bridge);
    if (input.dockerPorts) args.push('--setenv', SANDBOX_DOCKER_PORTS_ENV, mapPath(input.dockerPorts));
    if (input.phonePorts) args.push('--setenv', SANDBOX_PHONE_PORTS_ENV, mapPath(input.phonePorts));
    if (input.chatPorts) args.push('--setenv', SANDBOX_CHAT_PORTS_ENV, mapPath(input.chatPorts));
    if (input.services) args.push('--setenv', SANDBOX_SERVICES_ENV, mapPath(input.services.folder), '--setenv', SANDBOX_DATABASE_ENV, input.services.database);
  }
  // RUN-17: only a dev server's sandbox gets an inbound socket, in a folder no other sandbox binds; the
  // variable is set inside it alone, and unset everywhere else, so an inherited value never makes a bridge listen
  if (input.inbound && input.network === 'limited' && input.egress?.kind === 'unix') {
    args.push('--bind', mapPath(input.inbound.dir), SANDBOX_INBOUND_DIR,
      '--setenv', SANDBOX_INBOUND_ENV, `${SANDBOX_INBOUND_DIR}/${SANDBOX_INBOUND_SOCKET_NAME}`);
  } else {
    args.push('--unsetenv', SANDBOX_INBOUND_ENV);
  }
  args.push('--chdir', mapPath(input.cwd), '--', ...(input.limit ?? []), ...inner);
  return { args, env };
}

/** Seatbelt profiles take string literals; escape quotes and backslashes. */
function sbString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * A path and, when it differs, the path it resolves to. Seatbelt matches the resolved path: on macOS /var, /tmp
 * and /etc are links into /private, so a rule for /var/folders/…/project (the temp folder, or a working folder
 * reached through a link) neither allows the folder's writes nor hides it unless the resolved path is named too.
 * A path that does not exist (yet) is kept as it is.
 */
export function seatbeltPaths(path: string, resolvePath: (path: string) => string = realpathSync): string[] {
  const real = realOf(path, resolvePath);
  return real === path ? [path] : [path, real];
}

export function buildSeatbeltProfile(input: SandboxPlanInput, resolvePath?: (path: string) => string): string {
  const both = (paths: readonly string[]) => paths.flatMap(p => seatbeltPaths(p, resolvePath));
  const subpaths = (paths: readonly string[]) => both(paths).map(p => `(subpath ${sbString(p)})`).join(' ');
  const writable = [...input.writable, input.tmpDir, ...(input.appleFolders?.paths ?? [])];
  const lines = [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    `(allow file-write* ${subpaths(writable)})`,
    '(allow file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper") (regex #"^/dev/tty") (regex #"^/dev/fd/"))',
  ];
  const hidden = input.hidden.flatMap(h => seatbeltPaths(h.path, resolvePath)
    .map(p => h.isDirectory ? `(subpath ${sbString(p)})` : `(literal ${sbString(p)})`));
  if (hidden.length) {
    lines.push(`(deny file-read* file-write* ${hidden.join(' ')})`);
    // Folders the user chose as working directory or session stay reachable even inside a hidden folder
    const isInHidden = (p: string) => input.hidden.some(h => seatbeltPaths(h.path, resolvePath).some(one => under(p, one)));
    const reopen = [...input.readable, ...input.writable].filter(isInHidden);
    if (reopen.length) lines.push(`(allow file-read* ${subpaths(reopen)})`);
    const reopenWrite = input.writable.filter(isInHidden);
    if (reopenWrite.length) lines.push(`(allow file-write* ${subpaths(reopenWrite)})`);
    // What is hidden inside of a folder that came back is hidden again: the last rule that fits counts
    const back = both(reopen);
    const inner = input.hidden.flatMap(h => seatbeltPaths(h.path, resolvePath).filter(p => back.some(one => one !== p && under(p, one))).map(path => ({ path, isDirectory: h.isDirectory })));
    if (inner.length) {
      lines.push(`(deny file-read* file-write* ${inner.map(h => `(${h.isDirectory ? 'subpath' : 'literal'} ${sbString(h.path)})`).join(' ')})`);
      const isInner = (p: string) => inner.some(h => under(p, h.path));
      if (reopen.some(isInner)) lines.push(`(allow file-read* ${subpaths(reopen.filter(isInner))})`);
      if (reopenWrite.some(isInner)) lines.push(`(allow file-write* ${subpaths(reopenWrite.filter(isInner))})`);
    }
    // Git asks for each folder on the way to the one that it works in. That they are there is no secret, and what is in them stays one
    const onTheWay = new Set<string>();
    for (const path of back) for (let at = posix.dirname(path); at !== posix.dirname(at) && isInHidden(at); at = posix.dirname(at)) onTheWay.add(at);
    if (onTheWay.size) lines.push(`(allow file-read-metadata ${[...onTheWay].map(p => `(literal ${sbString(p)})`).join(' ')})`);
  }
  if (input.network !== 'open') {
    lines.push('(deny network-outbound (remote ip "*:*"))');
    if (input.network === 'limited' && input.ownMac) {
      lines.push('(allow network-outbound (remote ip "localhost:*"))');
      const { closedPorts } = input.ownMac;
      if (closedPorts.length) lines.push(`(deny network-outbound ${closedPorts.map(port => `(remote ip "localhost:${port}")`).join(' ')})`);
    }
    if (input.network === 'limited' && input.egress?.kind === 'tcp') {
      lines.push(`(allow network-outbound (remote ip "localhost:${input.egress.port}"))`);
    }
  }
  if (input.ownMac) lines.push(...input.ownMac.rules);
  return lines.join('\n');
}

/**
 * MCH-11: the ways of a command on a company's Mac to somebody who does something for it outside of its sandbox, where only the firewall is left, which goes by whose a
 * program is. The kernel opens the folders that other computers share, as the system and at any port, and so does a service for whoever asks; and what `launchctl`, `open`
 * or a word to another app starts is no child of the command any more. Tried on a real Mac: apps/own-machine/test/ways-out.test.ts.
 */
export const CLOSED_ON_OWN_MAC = [
  '(deny file-mount)',
  '(deny mach-lookup (global-name "com.apple.netauth.sys.auth") (global-name "com.apple.netauth.sys.gui") (global-name "com.apple.netauth.user.auth") (global-name "com.apple.netauth.user.gui"))',
  '(deny job-creation)',
  '(deny lsopen)',
  '(deny appleevent-send)',
] as const;

/** C:\Users\me → /mnt/c/Users/me (WSL's default automount). */
export function toWslPath(windowsPath: string): string {
  const match = windowsPath.match(/^([A-Za-z]):[\\/]?(.*)$/);
  if (!match) return windowsPath.replace(/\\/g, '/');
  const rest = match[2]!.replace(/\\/g, '/').replace(/\/+$/, '');
  return `/mnt/${match[1]!.toLowerCase()}${rest ? `/${rest}` : ''}`;
}

/** `resolvePath`: where a path leads on this disk; tests give their own. */
export function buildSandboxPlan(input: SandboxPlanInput, resolvePath?: (path: string) => string): SandboxPlan {
  if (input.backend === 'bwrap') {
    const { args, env } = buildBwrapArgs(input, undefined, resolvePath);
    return { file: 'bwrap', args, env };
  }
  if (input.backend === 'sandbox-exec') {
    // Apple's compilers keep what they made of the system's headers in a folder of the user that TMPDIR does not move (/var/folders/…/C). Named here too, as nothing in Swift
    // builds without it where the session has no such folder of its own (apple-folders.ts)
    const env: Record<string, string> = {
      TMPDIR: input.tmpDir, CLANG_MODULE_CACHE_PATH: posix.join(input.tmpDir, 'clang-modules'),
      NEXGILE_SANDBOX: 'sandbox-exec', NEXGILE_SANDBOX_NETWORK: input.network,
      ...(input.appleFolders && { [APPLE_FOLDERS_ENV]: input.appleFolders.suffix }),
    };
    if (input.network === 'limited' && input.egress?.kind === 'tcp') Object.assign(env, proxyEnv(`http://127.0.0.1:${input.egress.port}`));
    return { file: 'sandbox-exec', args: ['-p', buildSeatbeltProfile(input, resolvePath), input.file, ...input.args], env };
  }
  // WSL2: Linux VM; limited network falls back to blocked (the Windows-side proxy is not reachable from a private namespace)
  const network = input.network === 'limited' ? 'blocked' : input.network;
  const { args, env } = buildBwrapArgs({ ...input, network, egress: undefined, runtimeDirs: [] }, toWslPath, resolvePath);
  // WSLENV forwards these variables into the VM
  const wslEnv = Object.keys(env).map(k => `${k}/u`).join(':');
  return {
    file: 'wsl.exe',
    args: ['--cd', toWslPath(input.cwd), '--exec', 'bwrap', ...args],
    env: { ...env, WSLENV: wslEnv },
  };
}

function probe(file: string, args: string[], timeoutMs = 8000): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    let output = '';
    let child;
    try {
      child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      resolve({ ok: false, output: error instanceof Error ? error.message : String(error) });
      return;
    }
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve({ ok: false, output: 'timed out' }); }, timeoutMs);
    child.stdout?.setEncoding('utf8').on('data', (text: string) => { output += text; });
    child.stderr?.setEncoding('utf8').on('data', (text: string) => { output += text; });
    child.on('error', (error) => { clearTimeout(timer); resolve({ ok: false, output: error.message }); });
    child.on('exit', (code) => { clearTimeout(timer); resolve({ ok: code === 0, output: output.trim() }); });
  });
}

const BWRAP_PROBE = ['--die-with-parent', '--unshare-pid', '--unshare-net', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--'];

/**
 * Whether the Claude Agent SDK can sandbox Bash on Linux, from two probes that ran in a working bubblewrap:
 * `socat -V`, and `unshare --user --map-root-user true` inside a sandbox like the probe's.
 *
 * The SDK's seccomp step (`apply-seccomp`) makes a user namespace inside the sandbox and writes its setgroups and id
 * maps, as `unshare --map-root-user` does. Where AppArmor restricts unprivileged user namespaces (Ubuntu 23.10 and
 * later, `kernel.apparmor_restrict_unprivileged_userns=1`, GitHub's `ubuntu-latest` runner among them), bubblewrap's
 * own profile allows its namespace but the one inside gets no capabilities, and every command the SDK runs fails with
 * "apply-seccomp: write /proc/self/setgroups ... Permission denied". A system without `unshare` (util-linux) tells
 * nothing either way, so that probe's failure counts only when unshare itself ran.
 */
export function claudeSdkSupportOnLinux(socat: { ok: boolean }, nested: { ok: boolean; output: string }): NonNullable<SandboxBackendInfo['claudeSdk']> {
  if (!socat.ok) {
    return { supported: false, reason: 'The Claude backend\'s Bash tool also needs socat (for example: sudo apt install socat). Until it is installed, Claude sessions have no Bash tool while the sandbox is on.' };
  }
  const unshareMissing = /unshare: (No such file or directory|not found)|execvp unshare|ENOENT/i.test(nested.output);
  if (!nested.ok && !unshareMissing) {
    return {
      supported: false,
      reason: 'The Claude backend\'s Bash tool sandboxes each command in a user namespace inside bubblewrap\'s, and this system does not allow one there '
        + `(${nested.output.split('\n')[0] || 'no reason given'}). AppArmor's limit on unprivileged user namespaces does this, as on Ubuntu 23.10 and later. `
        + 'Until it allows them, Claude sessions have no Bash tool while the sandbox is on. Pi sessions are not affected.',
    };
  }
  return { supported: true };
}

/** Those of `rules` that the sandbox of this macOS knows: Apple names them in no document, and with one that it does not know no command would start. */
async function knownHere(rules: readonly string[]): Promise<readonly string[]> {
  const isKnown = async (...some: string[]) => (await probe('sandbox-exec', ['-p', ['(version 1)', '(allow default)', ...some].join('\n'), '/usr/bin/true'])).ok;
  if (await isKnown(...rules)) return rules;
  const known = await Promise.all(rules.map(rule => isKnown(rule)));
  return rules.filter((_, i) => known[i]);
}

/** The temp and the cache folder of this user on a Mac, as the system names them; none when it does not say. */
async function userFoldersOfMac(): Promise<readonly string[]> {
  const said = await Promise.all(['DARWIN_USER_TEMP_DIR', 'DARWIN_USER_CACHE_DIR'].map(name => probe('/usr/bin/getconf', [name])));
  return said.every(one => one.ok && /^\/[^\n]+$/.test(one.output)) ? said.map(one => one.output) : [];
}

/** Find a working sandbox on this machine. Probes actually start a sandbox, so a blocked bwrap is caught. */
export async function detectSandboxBackend(platform: NodeJS.Platform = process.platform): Promise<SandboxBackendInfo> {
  if (platform === 'linux') {
    const result = await probe('bwrap', [...BWRAP_PROBE, 'true']);
    if (result.ok) {
      const [socat, nested] = await Promise.all([
        probe('socat', ['-V']),
        probe('bwrap', [...BWRAP_PROBE, 'unshare', '--user', '--map-root-user', 'true']),
      ]);
      return { kind: 'bwrap', supportsLimitedNetwork: true, claudeSdk: claudeSdkSupportOnLinux(socat, nested) };
    }
    const missing = /ENOENT|not found/i.test(result.output);
    return {
      kind: null,
      supportsLimitedNetwork: false,
      reason: missing
        ? 'bubblewrap is not installed. Install the "bubblewrap" package (for example: sudo apt install bubblewrap).'
        : `bubblewrap could not start a sandbox: ${result.output || 'unknown error'}. User namespaces may be disabled on this system.`,
    };
  }
  if (platform === 'darwin') {
    const result = await probe('sandbox-exec', ['-p', '(version 1) (allow default)', '/usr/bin/true']);
    if (result.ok) {
      const [closed, userFolders] = await Promise.all([ownSystem(process.env, platform) === 'macos' ? knownHere(CLOSED_ON_OWN_MAC) : null, userFoldersOfMac()]);
      return { kind: 'sandbox-exec', supportsLimitedNetwork: true, claudeSdk: { supported: true }, userFolders, ...(closed && { closedOnOwnMac: closed }) };
    }
    return { kind: null, supportsLimitedNetwork: false, reason: `sandbox-exec is not available: ${result.output || 'unknown error'}` };
  }
  if (platform === 'win32') {
    const result = await probe('wsl.exe', ['--exec', 'bwrap', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--', 'true'], 30000);
    if (result.ok) {
      return {
        kind: 'wsl',
        supportsLimitedNetwork: false,
        claudeSdk: { supported: false, reason: 'The Claude backend cannot sandbox its Bash tool on Windows yet, so Claude sessions have no Bash tool while the sandbox is on. Pi sessions run their commands in WSL2.' },
      };
    }
    const noWsl = /ENOENT|not recognized|not found|no installed distributions/i.test(result.output);
    return {
      kind: null,
      supportsLimitedNetwork: false,
      reason: noWsl
        ? 'The sandbox on Windows needs WSL2 with a Linux distribution (run "wsl --install"), and bubblewrap inside it ("sudo apt install bubblewrap").'
        : `WSL2 is installed but bubblewrap could not start inside it ("sudo apt install bubblewrap" in your distribution): ${result.output || 'unknown error'}`,
    };
  }
  return { kind: null, supportsLimitedNetwork: false, reason: `No sandbox is available on ${platform}.` };
}
