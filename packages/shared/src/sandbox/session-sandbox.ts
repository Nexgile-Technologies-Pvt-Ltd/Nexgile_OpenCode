/**
 * One sandbox per agent session (issue #11).
 *
 * A session's commands share a private /tmp and, in `limited` network mode,
 * one egress proxy that enforces the allow-list. Sessions do not share either.
 * Each command runs in a fresh sandbox process; what the command writes to the
 * working directory or the session folder stays (that is the point), anything
 * else is read-only or hidden.
 *
 * The settings are read before every command, so changing them in Settings
 * applies to the next command.
 */

import { accessSync, chmodSync, constants, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'fs';
import { homedir, tmpdir } from 'os';
import { delimiter, dirname, join, posix, resolve, win32 } from 'path';
import { CONFIG_DIR } from '../config/paths.ts';
import { ORG_PLUGINS_DIR } from '../plugins/paths.ts';
import { addressRuledOut, hostAllowedByRules, type RulesInForce, rulesInForce } from '../rule-sets/in-force.ts';
import { noteRefusedWork } from '../rule-sets/refused-work.ts';
import { buildSandboxPlan, detectSandboxBackend, SANDBOX_INBOUND_SOCKET_NAME, type SandboxBackendInfo, type SandboxBackendKind, type SandboxMount, type SandboxPlan } from './backends.ts';
import { startEgressProxy, type EgressDecision, type EgressPortRoute, type EgressProxy } from './egress-proxy.ts';
import { ANDROID_TOOLS_FOLDER, applyForcedSandboxSettings, DOCKER_PORTS_FOLDER, DOCKER_SOCKET_NAME, dockerCommandEnv, egressPortAllowed, isHostAllowed, isSandboxForced, phoneCommandEnv, readSandboxSettings, SANDBOX_BASH_ENV_ENV, SANDBOX_DOCKER_ENV, SANDBOX_PHONES_ENV, SANDBOX_SCREEN_ENV, SANDBOX_SERVICES_ENV, screenCommandEnv, type SandboxNetworkMode, type SandboxSettings } from './settings.ts';
import { gitWriteFolders, threadWorktreeTop } from './git-folders.ts';
import { CARD_FOLDER, cardCommandEnv, cardDevices, SANDBOX_CARD_ENV } from './graphics.ts';
import { ownChatPorts } from './chat-ports.ts';
import { sessionGitPlace, sessionGitPlaces, type SessionGitPlace } from './session-git.ts';
import { sessionIdentityEnv, sessionIdentityPlace } from './session-identity.ts';
import { CHANGED_SECRETS_ENV, changedSecretsPlace, ownSecretsEnv, ownSecretsPlace } from './session-secrets.ts';
import { engineTempFolder } from './engine-output.ts';
import { BRIDGE_SCRIPT_SOURCE } from './bridge-script.ts';
import { ownLocalPorts, ownSystem } from './own-system.ts';
import { type AppleFolders, appleFoldersFor, removeAbandonedAppleFolders, removeAppleFolders } from './apple-folders.ts';
import { databaseOf } from './side-services.ts';
import { SandboxSystems } from './systems.ts';
import { SANDBOX_SYSTEM_ENV, systemTree, type SystemTree } from './system-tree.ts';
import { WORK_FOLDERS, workFolder } from './work-folders.ts';

export interface SandboxStatus {
  /** The user's setting. */
  enabled: boolean;
  /** Commands actually run in a sandbox. */
  active: boolean;
  backend: SandboxBackendKind | null;
  /** The network mode commands get (limited may fall back to blocked where it cannot be enforced). */
  network: SandboxNetworkMode;
  /** Commands refuse to run because the sandbox is required but missing. */
  refusing: boolean;
  /** Why the sandbox is not active, or a note about a fallback. */
  reason?: string;
}

export class SandboxUnavailableError extends Error {
  constructor(reason: string) {
    super(`This command was not run: the sandbox is required (Settings > Sandbox) but not available. ${reason}`);
    this.name = 'SandboxUnavailableError';
  }
}

export interface WrappedSpawn {
  file: string;
  args: string[];
  env: Record<string, string>;
  sandboxed: boolean;
  /**
   * RUN-17: the host path of the command's inbound socket, when `wrapSpawn` was asked for one and the
   * sandbox has its own network reached through the bridge (`limited` with bubblewrap); absent otherwise.
   */
  inboundSocket?: string;
}

/** What `wrapSpawn` takes besides the command. */
export interface WrapSpawnExtra {
  /** More folders the command may write. */
  writable?: string[];
  /**
   * RUN-17: an inbound socket for this command (a dev server): `<base>/inbound/<id>/in.sock`, in a folder of
   * its own (0700) bound only into this command's sandbox, through which the runner's port router reaches its
   * ports. `id` keeps `[A-Za-z0-9_-]`, at most 24 characters. Made only with `limited` network on bubblewrap.
   */
  inbound?: { id: string };
  /**
   * RUN-21: the working directory stays read-only, as do the git folders around it (`cloudGitPaths`): only
   * `writable` is writable. The cloud runner's own Git runs this way, so a command it runs never writes the folder
   * the runner was started in.
   */
  cwdReadOnly?: boolean;
  /** RUN-21: more paths bound read-only (shown even inside a hidden folder), when they exist. */
  readable?: string[];
  /** RUN-21: `blocked` takes the network away whatever the settings say; nothing here can widen it. */
  network?: 'blocked';
  /** SHW-6: folders that this command sees, and writes, in place of others. Both exist. With bubblewrap only. */
  mounts?: readonly SandboxMount[];
  /** MCH-8: devices for this command alone, and a folder of open ports in the place of Docker's (`LaunchRequest`). */
  devices?: readonly string[];
  ports?: string;
}

/** The folder name an inbound id becomes (RUN-17): `[A-Za-z0-9_-]` only, at most 24 characters. */
export function inboundFolderName(id: string): string {
  const name = id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
  if (!name) throw new Error('An inbound socket needs an id of letters, digits, "-" or "_".');
  return name;
}

export interface SessionSandboxOptions {
  sessionId: string;
  /** CTL-6: the rules that say which hosts are reached, asked at each connection; false: none, for the runner's own Git. Default: those of the chat `sessionId`. */
  rulesOf?: (() => RulesInForce) | false;
  /** LST-3: told of each host that these rules keep from the command. Default: those of the chat `sessionId` go to whoever listens in this process. */
  onRuledOut?: (host: string) => void;
  /** The session's folder (writable inside the sandbox). */
  sessionPath?: string;
  /** The workspace folder (readable inside the sandbox even though the config folder is hidden). Leave it out for a session that is kept from the workspace's others. */
  workspaceRootPath?: string;
  /** Default: config.json `sandbox`. */
  loadSettings?: () => SandboxSettings;
  platform?: NodeJS.Platform;
  /** Default: probe the machine once per process. */
  detectBackend?: () => Promise<SandboxBackendInfo>;
  homeDir?: string;
  /** The app's config folder, hidden from commands. Default: CONFIG_DIR. */
  configDir?: string;
  /**
   * JavaScript runtime that runs the network bridge inside the Linux sandbox. Default: `NEXGILE_SANDBOX_BRIDGE_RUNTIME`
   * (the cloud runner's Node.js, RUN-16), else this process.
   */
  runtimePath?: string;
  /**
   * Multi-root (E2-10): the session's other folders besides the command's working directory,
   * writable inside the sandbox too. Read on every command, so a change applies to the next one.
   */
  additionalDirectories?: () => readonly string[];
  /**
   * Commands are interactive shells on a PTY of their own (RUN-07's cloud terminal): bubblewrap
   * leaves out `--new-session`, so job control works. Every other caller keeps it.
   */
  interactive?: boolean;
  /**
   * Paths bound into the sandbox as they are, writable or not (RUN-16: the cloud runner's Git credential
   * socket). They are mounted after the hidden paths, so one can sit inside a hidden folder. Read on every
   * command; paths that do not exist are left out. Default: `NEXGILE_SANDBOX_EXTRA_BINDS` (writable).
   */
  extraBinds?: () => readonly { path: string; writable: boolean }[];
  /**
   * The socket folder of the workspace's screen (MCH-7), or null for commands that get none. Read on every command; one
   * that does not exist is left out. Default: `NEXGILE_SANDBOX_SCREEN`; none for a session without `workspaceRootPath`,
   * which must not see the others' programs either.
   */
  screen?: () => string | null;
  /**
   * The folder of the workspace's Docker (MCH-5), or null for commands that get none. As with the screen: read on every
   * command, default `NEXGILE_SANDBOX_DOCKER`, and none for a session without `workspaceRootPath`, since a container may
   * have any folder of the workspace.
   */
  docker?: () => string | null;
  /** The folder of the workspace's phones (MCH-8), or null for commands that get none: `NEXGILE_SANDBOX_PHONES`, as with Docker's. */
  phones?: () => string | null;
  /**
   * The folder of the databases beside the workspace (MCH-6), or null for commands that get none. As with the screen: read on every
   * command, default `NEXGILE_SANDBOX_SERVICES`, and none for a session without `workspaceRootPath`.
   */
  services?: () => string | null;
  /**
   * The chat whose servers the commands reach at `localhost` (`chat-ports.ts`), or null for commands that reach none. Default: `sessionId`, and none for a
   * session without `workspaceRootPath`.
   */
  portsOf?: () => string | null;
  /**
   * The folder of the workspace's own system folders (MCH-5, `system-tree.ts`), or null for commands that get the image's. As
   * with the screen: read on every command, default `NEXGILE_SANDBOX_SYSTEM`, and none for a session without
   * `workspaceRootPath`, since every command of the workspace may install something there.
   */
  system?: () => string | null;
  /**
   * The devices of the workspace's graphics card (MCH-10, `graphics.ts`). As with the screen: read on every command, default
   * `NEXGILE_SANDBOX_CARD`, and none for a session without `workspaceRootPath`.
   */
  card?: () => readonly string[];
  /**
   * Whose Git access the commands get where sessions have one of their own (PRQ-6, `session-git.ts`). Read on every command; null:
   * the one that all share. Default: the session's.
   */
  gitOf?: () => string | null;
  /** False: commands get no caches of package managers from the home folder (CLI-7: what else is in `~/.cache` is nobody's business). Default: they do. */
  hasCaches?: boolean;
  /** Whose sign-in to the organisation's cloud accounts the commands get (MCH-13, `session-identity.ts`). Read on every command; null: none. Default: the session's. */
  identityOf?: () => string | null;
  /**
   * Whose own secrets the commands get, where people have some (CTL-8, `session-secrets.ts`): the session, or a shell of it (`shellOf`). Read on every command.
   * Default: nobody's, because most of what starts here is no command of the person who asked: a tool server, a hook, a dev server that everybody sees.
   */
  ownSecretsOf?: () => string | null;
  /**
   * More paths hidden from commands, besides `sensitivePaths` (RUN-16: the runner's own files). Read on every
   * command; paths that do not exist are left out. Default: `NEXGILE_SANDBOX_EXTRA_HIDDEN`.
   */
  extraHiddenPaths?: () => readonly string[];
  /**
   * The process cap (`RLIMIT_NPROC`) bubblewrap starts under, through `prlimit` in front of it (RUN-16: the
   * cloud runner's commands' cap, below the cap of the agent that runs them). Set before bubblewrap creates the
   * command's user namespace, it counts every process of the user id, inside and outside the sandbox. Read on
   * every command. Default: `NEXGILE_SANDBOX_NPROC`; none on the desktop.
   */
  nproc?: () => number | undefined;
  /** How soon the system ends these commands when the memory is used up (`oom_score_adj`), where there is a cap. Default 1000, the first to go. */
  oomScore?: number;
  /**
   * Targets the commands' egress proxy reaches itself, whatever the allow-list says (RUN-17's port router: the
   * workspace's dev servers, for a command that asked for them). Only where the proxy is the command's one way out.
   */
  route?: EgressPortRoute;
  /**
   * MCH-12: the systems of the company's network that commands reach through the cloud runner (`systems.ts`), and for
   * which session. Null: these commands get none. Default: those of `NEXGILE_SANDBOX_SYSTEMS`, for `sessionId`.
   */
  systems?: SandboxSystems | null;
  onEgress?(decision: EgressDecision): void;
  log?(message: string): void;
}

/** Path list (`:`-separated, `;` on Windows) of more paths to hide in every session sandbox of this process tree. */
export const SANDBOX_EXTRA_HIDDEN_ENV = 'NEXGILE_SANDBOX_EXTRA_HIDDEN';
/** Path list of paths to bind writable into every session sandbox of this process tree. */
export const SANDBOX_EXTRA_BINDS_ENV = 'NEXGILE_SANDBOX_EXTRA_BINDS';

/** The process cap every bubblewrap of this process tree starts under (`SessionSandboxOptions.nproc`). */
export const SANDBOX_NPROC_ENV = 'NEXGILE_SANDBOX_NPROC';
/** The process cap inside of every bubblewrap, in front of its command, where workspaces share a machine: the first one holds nobody there (`process-limits.ts` of the runner). */
export const SANDBOX_OWN_NPROC_ENV = 'NEXGILE_SANDBOX_OWN_NPROC';
/** Where `prlimit` (util-linux) is looked for, by path so a command's PATH cannot pick another. */
export const PRLIMIT_PATHS = ['/usr/bin/prlimit', '/bin/prlimit'] as const;
function prlimitPath(): string {
  const prlimit = PRLIMIT_PATHS.find(path => existsSync(path));
  if (!prlimit) throw new SandboxUnavailableError(`prlimit is missing (looked in ${PRLIMIT_PATHS.join(', ')}), so the process cap for commands cannot be applied.`);
  return prlimit;
}
/**
 * Between `prlimit` and bubblewrap: the system ends a command before the agent that runs it when the container's memory is used up
 * (the runner gives the agent's own process a lower score). Without it an agent that used a little more than its command went first,
 * and its run with it. Fails closed.
 */
const firstToGo = (score = 1000) => ['/bin/sh', '-c', `echo ${score} > /proc/self/oom_score_adj || exit 125; exec "$@"`, 'first-to-go'];

/**
 * `NEXGILE_SANDBOX_NPROC`, or the one inside, as a whole number from 1; undefined when unset or empty. Any other value throws
 * (`SandboxUnavailableError`): the runner sets it, so another value is a broken start, and a command must not
 * run under the agent's higher cap instead.
 */
export function sandboxNprocFromEnv(env: NodeJS.ProcessEnv = process.env, name: typeof SANDBOX_NPROC_ENV | typeof SANDBOX_OWN_NPROC_ENV = SANDBOX_NPROC_ENV): number | undefined {
  const raw = (env[name] ?? '').trim();
  if (!raw) return undefined;
  if (!/^[1-9][0-9]{0,8}$/.test(raw)) throw new SandboxUnavailableError(`${name} must be a whole number from 1.`);
  return Number(raw);
}

/**
 * The runtime every session sandbox of this process tree runs its network bridge on (`SessionSandboxOptions.runtimePath`).
 * The cloud runner sets it to Node.js (RUN-16, #474): the bridge shares the commands' process cap, and when a fork
 * bomb in another sandbox holds that cap, a Bun bridge aborts the moment it needs a thread (exit 134) and takes its
 * idle command with it, while Node.js needs no new thread to wait.
 */
export const SANDBOX_BRIDGE_RUNTIME_ENV = 'NEXGILE_SANDBOX_BRIDGE_RUNTIME';

/**
 * What Node.js reads from the environment at its start and the bridge must not act on: options and a preload
 * (`NODE_OPTIONS`), files it would write (coverage, warnings, compile cache), CA and ICU files it would warn about
 * or fail on, an IPC channel it would open, and what prints on the command's stderr: debug output, deprecations,
 * and the warning for `NODE_USE_ENV_PROXY`, which every `limited` sandbox sets for its commands (`proxyEnv`) and
 * which made Node.js 22 print "EnvHttpProxyAgent is experimental" ahead of each command's output. Moved aside
 * while the bridge starts and put back for the command.
 */
export const BRIDGE_ASIDE_ENV = [
  'NODE_OPTIONS', 'NODE_EXTRA_CA_CERTS', 'NODE_USE_ENV_PROXY', 'NODE_DEBUG', 'NODE_DEBUG_NATIVE', 'NODE_PENDING_DEPRECATION',
  'NODE_V8_COVERAGE', 'NODE_REDIRECT_WARNINGS', 'NODE_COMPILE_CACHE', 'NODE_ICU_DATA', 'NODE_CHANNEL_FD', 'NODE_CHANNEL_SERIALIZATION_MODE',
] as const;

/** The runtime's folder, and where it really lives when it is a link (`/usr/local/bin/node` → `/opt/node/bin`). */
function runtimeDirsOf(runtime: string): string[] {
  const dirs = [dirname(runtime)];
  try {
    const real = dirname(realpathSync(runtime));
    if (real !== dirs[0]) dirs.push(real);
  } catch { /* the sandbox reports a runtime that is gone */ }
  return dirs;
}

/**
 * `NEXGILE_SANDBOX_BRIDGE_RUNTIME` as an absolute path to an executable file; undefined when unset or empty. Any
 * other value throws (`SandboxUnavailableError`): the runner sets it, so another value is a broken start.
 */
export function sandboxBridgeRuntimeFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const raw = (env[SANDBOX_BRIDGE_RUNTIME_ENV] ?? '').trim();
  if (!raw) return undefined;
  if (!posix.isAbsolute(raw)) throw new SandboxUnavailableError(`${SANDBOX_BRIDGE_RUNTIME_ENV} must be an absolute path.`);
  try {
    accessSync(raw, constants.X_OK);
    if (!statSync(raw).isFile()) throw new Error('not a file');
  } catch {
    throw new SandboxUnavailableError(`${SANDBOX_BRIDGE_RUNTIME_ENV} (${raw}) is not an executable file.`);
  }
  return raw;
}

function pathListFromEnv(name: string, env: NodeJS.ProcessEnv = process.env): string[] {
  return (env[name] ?? '').split(delimiter).map(p => p.trim()).filter(p => p.length > 0);
}

/**
 * The extra binds and hidden paths a session sandbox gets when its options name none: what the cloud runner
 * put in its environment at start (RUN-16), so the sandboxes of the Pi subprocess, the Claude agent, MCP
 * servers and dev servers all hide the runner's files. Empty on the desktop.
 */
export function sandboxExtrasFromEnv(env: NodeJS.ProcessEnv = process.env): { binds: { path: string; writable: boolean }[]; hidden: string[] } {
  return {
    binds: pathListFromEnv(SANDBOX_EXTRA_BINDS_ENV, env).map(path => ({ path, writable: true })),
    hidden: pathListFromEnv(SANDBOX_EXTRA_HIDDEN_ENV, env),
  };
}

let sharedDetection: Promise<SandboxBackendInfo> | null = null;

/** The machine's sandbox backend, probed once per process. */
export function getSandboxBackend(platform: NodeJS.Platform = process.platform): Promise<SandboxBackendInfo> {
  if (platform !== process.platform) return detectSandboxBackend(platform);
  sharedDetection ??= detectSandboxBackend(platform);
  return sharedDetection;
}

/** Forget the probe result (after the user installs bubblewrap, for example). */
export function resetSandboxBackendDetection(): void {
  sharedDetection = null;
}

/** Folders that hold credentials or other apps' secrets: hidden from sandboxed commands. */
export function sensitivePaths(home: string, platform: NodeJS.Platform, configDir: string = CONFIG_DIR): string[] {
  // Paths for `platform`, joined by its rules rather than those of the machine running this.
  const { join } = platform === 'win32' ? win32 : posix;
  const paths = [
    configDir,
    '.ssh', '.aws', '.azure', '.gnupg', '.kube', '.docker', '.netrc', '.git-credentials', '.npmrc', '.pypirc',
    '.config/gcloud', '.config/gh', '.config/hub', '.config/op',
  ].map(p => (p.startsWith('/') || /^[A-Za-z]:/.test(p) ? p : join(home, p)));
  if (platform === 'darwin') {
    paths.push(join(home, 'Library/Keychains'), join(home, 'Library/Application Support/@nexgile'), join(home, 'Library/Cookies'));
  } else if (platform === 'linux') {
    paths.push(join(home, '.local/share/keyrings'), join(home, '.config/@nexgile'), join(home, '.password-store'));
  } else if (platform === 'win32') {
    paths.push(join(home, 'AppData/Roaming/@nexgile'));
  }
  return paths;
}

/** Package-manager caches commands may write to, so installs keep working. */
export function cachePaths(home: string): string[] {
  return ['.npm', '.cache', '.bun/install/cache', '.cargo/registry', '.cargo/git', 'go/pkg/mod', '.local/share/pnpm', '.yarn/berry/cache', '.m2/repository', '.gradle/caches']
    .map(p => join(home, p));
}

function shellQuote(value: string): string {
  return /^[A-Za-z0-9_\-+=/.,:@%]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

export function toShellCommand(file: string, args: string[]): string {
  return [file, ...args].map(shellQuote).join(' ');
}

/**
 * Whether a path can be hidden: it exists and is not a mount point left on a deleted file or folder (link count 0).
 * The docker provider removed the runner's bootstrap folder on the host once the runner was up, which left
 * `/run/nexgile-bootstrap` mounted on a deleted, empty folder. The kernel refuses to mount anything there (ENOENT),
 * so bubblewrap's tmpfs over it failed every command of the runner; and nothing can be created in a deleted folder,
 * so there is nothing in it to hide. The provider now only empties it while the runner runs (a removal between this
 * check and bubblewrap's mount still failed a command); a folder removed under a runner is still left out here.
 */
export function canHidePath(path: string, stat: (path: string) => { nlink: number } = statSync): boolean {
  try {
    return stat(path).nlink > 0;
  } catch {
    return false;
  }
}

const FOLDER_PREFIX = 'nxsbx-';
/** In a sandbox's folder: the process that made it, and removes it when it ends */
const OWNER_FILE = 'owner';

/**
 * Removes the folders of processes that ended before they could do it: an agent that was killed, a computer that was
 * switched off. Each holds the /tmp of all commands of a chat, and in a cloud workspace /tmp is memory: seven finished
 * threads had left so much that a test database of the next one did not start.
 */
export function removeAbandonedFolders(root: string): void {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(FOLDER_PREFIX)) continue;
    const folder = join(root, name);
    try {
      const owner = Number(readFileSync(join(folder, OWNER_FILE), 'utf8'));
      if (Number.isInteger(owner) && owner > 0 && !processRuns(owner)) rmSync(folder, { recursive: true, force: true });
    } catch { /* another user's, or one without an owner: it stays */ }
  }
}

const foldersIn = (root: string): string[] => readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => join(root, entry.name));

function processRuns(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

/**
 * A folder that a sandbox sees in the place of another one is mounted from outside, where a link in its path would be followed: to the runner's own files, for one. So
 * it must not lie where the sandbox writes, as an earlier command of the same person could have put a link there.
 */
function refuseMovableSource(source: string, writable: readonly string[]): void {
  const path = resolve(source);
  const around = writable.find((folder) => path === resolve(folder) || path.startsWith(`${resolve(folder)}/`));
  if (around) throw new Error(`A sandbox cannot mount ${path}: it lies in ${around}, which the sandbox writes to`);
}

/**
 * Whether `path` is one of `paths`, sits inside one or holds one (POSIX or Windows separators). RUN-21: a folder
 * that a command wrote the name of is bound into a sandbox only when this is false for every hidden path.
 */
export function overlapsAny(path: string, paths: readonly string[]): boolean {
  const norm = (p: string) => p.replace(/[\\/]+$/, '') || '/';
  const a = norm(path);
  const inside = (child: string, parent: string) => parent === '/' || child === parent || child.startsWith(`${parent}/`) || child.startsWith(`${parent}\\`);
  return paths.some(raw => {
    const b = norm(raw);
    return inside(a, b) || inside(b, a);
  });
}

/** MCH-11: the ports at `localhost` through which the chats of this program go out, each with the limits of its own. */
const waysOut = new Set<number>();

async function startWayOut(...args: Parameters<typeof startEgressProxy>): Promise<EgressProxy> {
  const proxy = await startEgressProxy(...args);
  const { port } = proxy;
  if (!port) return proxy;
  waysOut.add(port);
  return { ...proxy, close: () => proxy.close().finally(() => waysOut.delete(port)) };
}

export class SessionSandbox {
  private readonly options: SessionSandboxOptions;
  private readonly platform: NodeJS.Platform;
  private readonly home: string;
  private baseDir: string | null = null;
  /** On a Mac the folders of the user that hold this session's pair (apple-folders.ts). */
  private appleRoots: readonly string[] = [];
  private proxy: EgressProxy | null = null;
  private proxyStarting: Promise<EgressProxy> | null = null;
  private tcpProxy: Promise<EgressProxy> | null = null;
  private disposed = false;
  private readonly systems: SandboxSystems | null;

  constructor(options: SessionSandboxOptions) {
    this.options = options;
    this.systems = options.systems === undefined ? SandboxSystems.fromEnv(options.sessionId) : options.systems;
    this.platform = options.platform ?? process.platform;
    this.home = options.homeDir ?? homedir();
  }

  /** The settings in force: the forced mode (RUN-16) applies to every source, so no caller can turn it off. */
  private settings(): SandboxSettings {
    return applyForcedSandboxSettings((this.options.loadSettings ?? readSandboxSettings)());
  }

  /** Extra binds that exist, resolved. */
  private extraBinds(): { path: string; writable: boolean }[] {
    const binds = this.options.extraBinds ? this.options.extraBinds() : sandboxExtrasFromEnv().binds;
    const git = this.ownGit();
    const identity = this.identity();
    const secrets = this.ownSecrets();
    const changed = this.changedSecrets();
    return [
      ...binds.filter(b => b.path && existsSync(b.path) && b.path !== git?.sharedSocket).map(b => ({ path: resolve(b.path), writable: b.writable })),
      ...(git ? [{ path: git.folder, writable: false }] : []),
      ...(identity ? [{ path: identity, writable: false }] : []),
      ...(secrets ? [{ path: secrets, writable: false }] : []),
      ...(changed ? [{ path: changed, writable: false }] : []),
    ];
  }

  private ownSecrets(): string | null {
    const of = this.options.ownSecretsOf?.() ?? null;
    return of === null ? null : ownSecretsPlace(of);
  }

  private changedSecrets(): string | null {
    const of = this.options.ownSecretsOf?.() ?? null;
    return of === null ? null : changedSecretsPlace(of);
  }

  private identity(): string | null {
    const of = this.options.identityOf ? this.options.identityOf() : this.options.sessionId;
    return of === null ? null : sessionIdentityPlace(of);
  }

  private ownGit(): SessionGitPlace | null {
    const of = this.options.gitOf ? this.options.gitOf() : this.options.sessionId;
    return of === null ? null : sessionGitPlace(of);
  }

  /** The screen's socket folder. Its socket comes and goes with the screen, and a command that runs sees it come. */
  private screenSocketDir(): string | null {
    const dir = this.options.screen ? this.options.screen() : this.options.workspaceRootPath ? process.env[SANDBOX_SCREEN_ENV] : null;
    return dir && existsSync(dir) ? resolve(dir) : null;
  }

  /** The folder of Docker. Its socket comes and goes, and a command that runs sees it come. */
  private dockerFolder(): string | null {
    const dir = this.options.docker ? this.options.docker() : this.options.workspaceRootPath ? process.env[SANDBOX_DOCKER_ENV] : null;
    return dir && existsSync(dir) ? resolve(dir) : null;
  }

  /** The folder of the phones. The ports in it come and go with them. */
  private phonesFolder(): string | null {
    const dir = this.options.phones ? this.options.phones() : this.options.workspaceRootPath ? process.env[SANDBOX_PHONES_ENV] : null;
    return dir && existsSync(dir) ? resolve(dir) : null;
  }

  /** The folder of the databases. What is in it comes and goes with them, and a command that runs sees it come. */
  private servicesFolder(): string | null {
    const dir = this.options.services ? this.options.services() : this.options.workspaceRootPath ? process.env[SANDBOX_SERVICES_ENV] : null;
    return dir && existsSync(dir) ? resolve(dir) : null;
  }

  /** The folder with the ports of the chat's servers; of its other ones for a server itself, which `inbound` names. */
  private chatPorts(inbound?: string): string | null {
    const chat = this.options.portsOf ? this.options.portsOf() : this.options.workspaceRootPath ? this.options.sessionId : null;
    return chat === null ? null : ownChatPorts(inbound === undefined ? { chat } : { server: inbound });
  }

  /** The workspace's own system folders, once the runner has them ready. */
  private systemTree(): SystemTree | null {
    return systemTree(this.options.system ? this.options.system() : this.options.workspaceRootPath ? process.env[SANDBOX_SYSTEM_ENV] : null);
  }

  /** The devices of the workspace's graphics card. */
  private card(): readonly string[] {
    return this.options.card ? this.options.card() : this.options.workspaceRootPath ? cardDevices(process.env[SANDBOX_CARD_ENV]) : [];
  }

  /** Every path to hide that exists, except those kept visible. */
  private hiddenPaths(keep: readonly string[]): string[] {
    const extra = this.options.extraHiddenPaths ? this.options.extraHiddenPaths() : sandboxExtrasFromEnv().hidden;
    const paths = [...sensitivePaths(this.home, this.platform, this.options.configDir), ...extra.map(p => resolve(p))];
    const screen = process.env[SANDBOX_SCREEN_ENV];
    if (screen && !this.screenSocketDir() && existsSync(screen)) paths.push(resolve(screen));
    // Never hide the folder the user asked the agent to work in (folders inside it can still be hidden)
    return [...new Set(paths)].filter(p => canHidePath(p) && !keep.includes(p));
  }

  private backend(): Promise<SandboxBackendInfo> {
    return this.options.detectBackend ? this.options.detectBackend() : getSandboxBackend(this.platform);
  }

  async getStatus(): Promise<SandboxStatus> {
    return statusFor(this.settings(), await this.backend());
  }

  /** Per-session private folder: holds the sandbox's /tmp and the proxy socket. */
  private ensureBaseDir(): string {
    if (this.baseDir && existsSync(this.baseDir)) return this.baseDir;
    const safeId = this.options.sessionId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'session';
    // Short base path: Unix socket paths are limited to ~100 bytes
    const isApart = this.platform === 'linux' && isSandboxForced();
    const root = this.platform === 'win32' ? tmpdir() : isApart ? workFolder(this.options.sessionId) : (existsSync('/tmp') ? '/tmp' : tmpdir());
    for (const folder of isApart ? foldersIn(WORK_FOLDERS) : [root]) removeAbandonedFolders(folder);
    this.baseDir = mkdtempSync(join(root, `${FOLDER_PREFIX}${safeId.slice(0, 12)}-`));
    writeFileSync(join(this.baseDir, OWNER_FILE), String(process.pid));
    mkdirSync(join(this.baseDir, 'tmp'), { recursive: true });
    mkdirSync(join(this.baseDir, 'bridge'), { recursive: true });
    return this.baseDir;
  }

  /** What Apple's programs get here for their files: a pair of folders of this session's own. Null on every other system, and where it cannot be made. */
  async appleFolders(): Promise<AppleFolders | null> {
    const { kind, userFolders = [] } = await this.backend();
    if (this.disposed || kind !== 'sandbox-exec' || userFolders.length === 0) return null;
    const base = this.ensureBaseDir();
    if (this.appleRoots.length === 0) {
      this.appleRoots = userFolders;
      const root = dirname(base);
      removeAbandonedAppleFolders(userFolders, readdirSync(root).filter(name => name.startsWith(FOLDER_PREFIX)));
    }
    return appleFoldersFor(userFolders, base);
  }

  /** In a cloud workspace the folder that commands have as their `/tmp`, for a sandbox that is not made here (claude-sdk.ts); null elsewhere. */
  commandsTemp(): string | null {
    return this.platform === 'linux' && isSandboxForced() && !this.disposed ? join(this.ensureBaseDir(), 'tmp') : null;
  }

  /** The session's extra folders that exist (multi-root, E2-10). */
  private additionalWritable(): string[] {
    const dirs = this.options.additionalDirectories?.() ?? [];
    return [...new Set(dirs.filter(dir => dir && existsSync(dir)).map(dir => resolve(dir)))];
  }

  /**
   * The network policy in force right now (read on every connection). In forced mode a host the workspace's list
   * names only with ports is reached on those ports alone (`egressPortAllowed`, #474).
   */
  private egressAllowed(host: string, port: number): boolean | { note: string } {
    const settings = this.settings();
    // CTL-6: the rules of the chat narrow whatever the settings say
    const { rulesOf, sessionId, onRuledOut } = this.options;
    const held = rulesOf === false ? null : rulesOf ? rulesOf() : rulesInForce(sessionId);
    if (held && !hostAllowedByRules(held.rules, host, port)) {
      if (onRuledOut) onRuledOut(host);
      else if (!rulesOf) noteRefusedWork({ by: 'rules', what: 'network', sessionId, host });
      return { note: addressRuledOut(host, port, held) };
    }
    if (!settings.enabled || settings.network === 'open') return true;
    if (settings.network === 'blocked') return false;
    return isHostAllowed(host, settings.allowedDomains) && egressPortAllowed(host, port);
  }

  /** What the proxy reaches itself: the workspace's dev servers, for commands that asked for them, and the systems of the company's network. */
  private routeOf(own: EgressPortRoute | undefined): { route?: EgressPortRoute } {
    const routes = [own, this.systems?.route].filter(route => route !== undefined);
    const first = (host: string, port: number) => routes.find(route => route.matches(host, port));
    if (routes.length < 2) return routes[0] ? { route: routes[0] } : {};
    return { route: { matches: (host, port) => first(host, port) !== undefined, open: target => first(target.host, target.port)!.open(target) } };
  }

  private async ensureProxy(backend: SandboxBackendKind | 'tcp'): Promise<EgressProxy> {
    if (this.proxy) return this.proxy;
    if (!this.proxyStarting) {
      const base = this.ensureBaseDir();
      const listen = backend === 'bwrap' ? { socketPath: join(base, 'bridge', 'egress.sock') } : { port: 0 };
      this.proxyStarting = startWayOut(listen, {
        ...this.routeOf(this.options.route),
        isAllowed: (host, port) => this.egressAllowed(host, port),
        onDecision: (decision) => {
          this.options.onEgress?.(decision);
          if (!decision.allowed) this.options.log?.(`[sandbox] blocked network access to ${decision.host}:${decision.port}`);
        },
      }).then((proxy) => {
        this.proxy = proxy;
        return proxy;
      }).finally(() => {
        this.proxyStarting = null;
      });
    }
    return this.proxyStarting;
  }

  /**
   * Wrap a program so it runs in this session's sandbox. When the sandbox is
   * off or unavailable (and not required) it comes back unchanged.
   */
  async wrapSpawn(file: string, args: string[], cwd: string, extra: WrapSpawnExtra = {}): Promise<WrappedSpawn> {
    if (this.disposed) throw new Error('Session sandbox was closed');
    const settings = this.settings();
    if (!settings.enabled) return { file, args, env: {}, sandboxed: false };
    const backend = await this.backend();
    if (!backend.kind) {
      if (settings.requireSandbox) throw new SandboxUnavailableError(backend.reason ?? '');
      return { file, args, env: {}, sandboxed: false };
    }

    const base = this.ensureBaseDir();
    const network = extra.network === 'blocked' || (settings.network === 'limited' && !backend.supportsLimitedNetwork) ? 'blocked' : settings.network;
    const workingDir = resolve(cwd);
    const writable = [...(extra.cwdReadOnly ? [] : [workingDir]), ...this.additionalWritable(), ...(extra.writable ?? [])];
    if (this.options.sessionPath) {
      mkdirSync(this.options.sessionPath, { recursive: true });
      writable.push(resolve(this.options.sessionPath));
    }
    if (this.options.hasCaches !== false) for (const cache of cachePaths(this.home)) if (existsSync(cache)) writable.push(cache);
    const readable = this.options.workspaceRootPath && existsSync(this.options.workspaceRootPath)
      ? [resolve(this.options.workspaceRootPath)]
      : [];
    for (const path of [...(extra.readable ?? []), ...(extra.ports ? [extra.ports] : [])]) if (path && existsSync(path)) readable.push(resolve(path));
    // Bound as they are, after the hidden folders they may sit in (the runner's credential socket, RUN-16)
    for (const bind of this.extraBinds()) (bind.writable ? writable : readable).push(bind.path);
    const screen = this.screenSocketDir();
    if (screen) readable.push(screen);
    const docker = this.dockerFolder();
    if (docker) readable.push(docker);
    const phones = this.phonesFolder();
    if (phones) readable.push(phones);
    const services = this.servicesFolder();
    if (services) readable.push(services);
    const chatPorts = network === 'limited' && backend.kind === 'bwrap' ? this.chatPorts(extra.inbound && inboundFolderName(extra.inbound.id)) : null;
    if (chatPorts) readable.push(chatPorts);
    const system = backend.kind === 'bwrap' ? this.systemTree() : null;
    const card = backend.kind === 'bwrap' ? this.card() : [];
    if (card.length > 0 && existsSync(CARD_FOLDER)) readable.push(CARD_FOLDER);
    const git = this.cloudGitPaths(workingDir);
    if (!extra.cwdReadOnly) writable.push(...git.writable);
    readable.push(...git.readable, ...this.skillFolders(), ...this.worktreePaths(workingDir));
    const systems = network === 'limited' && backend.kind === 'bwrap' ? this.systems?.forSandbox() : null;
    if (systems) readable.push(systems.shared);
    for (const { source } of extra.mounts ?? []) refuseMovableSource(source, writable);
    const keep = [...writable, ...readable];
    const hidden = this.hiddenPaths(keep).map(p => ({ path: p, isDirectory: statSync(p).isDirectory() }));

    let egress;
    let inbound: { dir: string; socket: string } | undefined;
    if (network === 'limited') {
      const proxy = await this.ensureProxy(backend.kind);
      if (backend.kind === 'bwrap') {
        const bridgeScript = join(base, 'bridge', 'bridge.cjs');
        if (!existsSync(bridgeScript)) writeFileSync(bridgeScript, BRIDGE_SCRIPT_SOURCE, { mode: 0o644 });
        const chosen = this.options.runtimePath ?? sandboxBridgeRuntimeFromEnv();
        const runtime = chosen ?? process.execPath;
        const runtimeEnv: Record<string, string> = process.versions.electron && !chosen
          ? { ELECTRON_RUN_AS_NODE: '1', NEXGILE_SANDBOX_STRIP_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE ? '' : '1' }
          : {};
        // Another runtime than this process (the runner's Node.js): what it would read at its start is set aside
        const asideEnv = chosen && chosen !== process.execPath ? BRIDGE_ASIDE_ENV : undefined;
        egress = { kind: 'unix' as const, socketPath: proxy.address, bridgeScript, runtime, runtimeEnv, ...(asideEnv ? { asideEnv } : {}) };
        if (extra.inbound) {
          // RUN-17: a folder of its own, never the shared bridge folder every sandbox of the session binds
          const dir = join(base, 'inbound', inboundFolderName(extra.inbound.id));
          mkdirSync(dir, { recursive: true, mode: 0o700 });
          chmodSync(join(base, 'inbound'), 0o700);
          chmodSync(dir, 0o700);
          inbound = { dir, socket: join(dir, SANDBOX_INBOUND_SOCKET_NAME) };
        }
      } else {
        egress = { kind: 'tcp' as const, port: proxy.port! };
      }
    }
    // MCH-11: on a company's Mac a test finds the server that it started. Not the runner itself, and not the way out of another chat
    const ownMac = ownSystem(process.env, this.platform) === 'macos' ? { closedPorts: [...new Set([...ownLocalPorts(), ...waysOut])], rules: backend.closedOnOwnMac ?? [] } : undefined;

    const appleFolders = backend.kind === 'sandbox-exec' ? await this.appleFolders() : null;

    const ownNproc = backend.kind === 'bwrap' ? sandboxNprocFromEnv(process.env, SANDBOX_OWN_NPROC_ENV) : undefined;
    const plan: SandboxPlan = buildSandboxPlan({
      backend: backend.kind,
      ...(ownNproc === undefined ? {} : { limit: [prlimitPath(), `--nproc=${ownNproc}:${ownNproc}`] }),
      file,
      args,
      cwd: workingDir,
      writable,
      readable,
      hidden,
      tmpDir: join(base, 'tmp'),
      network,
      egress,
      ...(ownMac ? { ownMac } : {}),
      ...(appleFolders ? { appleFolders } : {}),
      runtimeDirs: egress?.kind === 'unix' ? runtimeDirsOf(egress.runtime) : [],
      ...(this.options.interactive ? { interactive: true } : {}),
      ...(inbound ? { inbound: { dir: inbound.dir } } : {}),
      ...(systems ? { systems } : {}),
      ...(extra.ports ? { dockerPorts: extra.ports } : docker ? { dockerPorts: join(docker, DOCKER_PORTS_FOLDER) } : {}),
      ...(phones ? { phonePorts: join(phones, DOCKER_PORTS_FOLDER) } : {}),
      ...(chatPorts ? { chatPorts } : {}),
      ...(services ? { services: { folder: services, database: databaseOf(workingDir, this.options.configDir ?? CONFIG_DIR) } } : {}),
      ...(system ? { system } : {}),
      ...(card.length + (extra.devices?.length ?? 0) > 0 ? { devices: [...card, ...(extra.devices ?? [])] } : {}),
      ...(extra.mounts?.length ? { mounts: extra.mounts } : {}),
    });
    const bashEnv = process.env[SANDBOX_BASH_ENV_ENV];
    if (bashEnv) plan.env.BASH_ENV = bashEnv;
    if (card.length > 0) plan.env = { ...cardCommandEnv(), ...plan.env };
    if (screen && existsSync(join(screen, 'X0'))) plan.env = { ...screenCommandEnv(process.env.HOME), ...plan.env };
    if (docker && existsSync(join(docker, DOCKER_SOCKET_NAME))) plan.env = { ...dockerCommandEnv(process.env.HOME), ...plan.env };
    if (phones && process.env.HOME && existsSync(join(process.env.HOME, ANDROID_TOOLS_FOLDER))) plan.env = { ...phoneCommandEnv(process.env.HOME), ...plan.env };
    const ownGit = this.ownGit();
    if (ownGit) Object.assign(plan.env, sessionGitPlaces(ownGit.folder));
    const identity = this.identity();
    if (identity) Object.assign(plan.env, sessionIdentityEnv(identity));
    Object.assign(plan.env, ownSecretsEnv(this.ownSecrets()));
    const changed = this.changedSecrets();
    if (changed) plan.env[CHANGED_SECRETS_ENV] = changed;
    const inboundSocket = inbound ? { inboundSocket: inbound.socket } : {};
    const nproc = backend.kind === 'bwrap' ? (this.options.nproc ? this.options.nproc() : sandboxNprocFromEnv()) : undefined;
    if (nproc !== undefined) {
      if (!Number.isInteger(nproc) || nproc < 1) throw new SandboxUnavailableError('The process cap for commands must be a whole number from 1.');
      return { file: prlimitPath(), args: [`--nproc=${nproc}:${nproc}`, ...firstToGo(this.options.oomScore), plan.file, ...plan.args], env: plan.env, sandboxed: true, ...inboundSocket };
    }
    return { ...plan, sandboxed: true, ...inboundSocket };
  }

  /**
   * A localhost HTTP proxy that applies this session's network policy, for
   * sandboxes that bring their own network isolation (the Claude Agent SDK).
   */
  getEgressProxyPort(): Promise<number> {
    if (this.disposed) return Promise.reject(new Error('Session sandbox was closed'));
    this.tcpProxy ??= startWayOut({ port: 0 }, {
      ...this.routeOf(undefined),
      isAllowed: (host, port) => this.egressAllowed(host, port),
      onDecision: (decision) => {
        this.options.onEgress?.(decision);
        if (!decision.allowed) this.options.log?.(`[sandbox] blocked network access to ${decision.host}:${decision.port}`);
      },
    });
    return this.tcpProxy.then(proxy => proxy.port!);
  }

  /**
   * Paths for SDK sandboxes: what to keep writable, what to hide, and what to let through inside a hidden folder
   * (`readable`: the extra binds, the worktree around a thread that works in one of its subfolders and, in the cloud,
   * the thread commit hooks and the agent's guides; the folders of the global and the organisation's skills; writable binds are in both lists).
   */
  pathPolicy(cwd: string): { writable: string[]; hidden: string[]; readable: string[] } {
    const writable = [resolve(cwd), ...this.additionalWritable()];
    if (this.options.sessionPath) writable.push(resolve(this.options.sessionPath));
    const ofEngine = engineTempFolder(this.options.sessionId);
    if (ofEngine) writable.push(ofEngine);
    for (const cache of cachePaths(this.home)) if (existsSync(cache)) writable.push(cache);
    const readable: string[] = [];
    for (const bind of this.extraBinds()) {
      readable.push(bind.path);
      if (bind.writable) writable.push(bind.path);
    }
    const docker = this.dockerFolder();
    if (docker) readable.push(docker);
    const phones = this.phonesFolder();
    if (phones) readable.push(phones);
    const services = this.servicesFolder();
    if (services) readable.push(services);
    const chatPorts = this.chatPorts();
    if (chatPorts) readable.push(chatPorts);
    const git = this.cloudGitPaths(resolve(cwd));
    writable.push(...git.writable);
    readable.push(...git.readable, ...this.skillFolders(), ...this.worktreePaths(resolve(cwd)));
    const hidden = this.hiddenPaths([...writable, ...readable]);
    return { writable, hidden, readable };
  }

  /**
   * In the cloud (RUN-16), what `git commit` needs beside the working directory: the git folders a linked worktree
   * or a subfolder of a checkout writes (`gitWriteFolders`) and the thread commit hooks in the hidden config folder
   * (`<config>/thread-hooks`, which add the `Nexgile-Thread` trailer, THR-05). With them the agent's guides
   * (`<config>/docs`), which the agent may read with a command too. Nothing on the desktop.
   */
  private cloudGitPaths(workingDir: string): { writable: string[]; readable: string[] } {
    if (!isSandboxForced()) return { writable: [], readable: [] };
    const configDir = this.options.configDir ?? CONFIG_DIR;
    // A `.git` file and a `commondir` are the command's own to write: a folder they name that is, holds or sits in a
    // hidden folder (`gitdir: /run/nexgile`, `gitdir: <config>`) is never bound (RUN-21), or it would show the
    // runner's files to the next command
    const hidden = this.hiddenCandidates();
    return {
      writable: gitWriteFolders(workingDir).filter(path => !overlapsAny(path, hidden)),
      readable: ['thread-hooks', 'docs'].map(name => resolve(configDir, name)).filter(path => existsSync(path)),
    };
  }

  /**
   * Read-only, the skills that sit in the hidden config folder: a skill's text tells the agent to run the scripts beside
   * it, and its `mcp.json` starts one. These are the global ones (`skills`, `skills-<mode>`) and the checkouts of the
   * organisation's (`org-skills/<id>/checkouts`: plain files). What else lies in `org-skills` stays hidden. So are the plugins that an organisation gives out
   * (`org-plugins`, CTL-14), which nobody changes in here.
   */
  private skillFolders(): string[] {
    const configDir = resolve(this.options.configDir ?? CONFIG_DIR);
    const folders = (dir: string) => { try { return readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort(); } catch { return []; } };
    return [
      ...folders(configDir).filter(name => name === 'skills' || name.startsWith('skills-')).map(name => join(configDir, name)),
      ...folders(join(configDir, 'org-skills')).map(id => join(configDir, 'org-skills', id, 'checkouts')).filter(path => existsSync(path)),
      ...[join(configDir, ORG_PLUGINS_DIR)].filter(path => existsSync(path)),
    ];
  }

  /** Read-only, the rest of the thread's worktree around a working directory that is one of its subfolders. */
  private worktreePaths(workingDir: string): string[] {
    const top = threadWorktreeTop(workingDir, this.options.configDir ?? CONFIG_DIR);
    return top ? [top] : [];
  }

  /** Every path this sandbox hides, whether it exists or not, resolved. */
  private hiddenCandidates(): string[] {
    const extra = this.options.extraHiddenPaths ? this.options.extraHiddenPaths() : sandboxExtrasFromEnv().hidden;
    return [...new Set([...sensitivePaths(this.home, this.platform, this.options.configDir), ...extra].map(p => resolve(p)))];
  }

  /** Wrap a shell command string: returns a command string that runs it in the sandbox. */
  async wrapShellCommand(command: string, cwd: string, shell = this.platform === 'darwin' ? '/bin/bash' : 'bash'): Promise<{ command: string; env: Record<string, string>; sandboxed: boolean }> {
    const wrapped = await this.wrapSpawn(shell, ['-c', command], cwd);
    if (!wrapped.sandboxed) return { command, env: {}, sandboxed: false };
    return { command: `exec ${toShellCommand(wrapped.file, wrapped.args)}`, env: wrapped.env, sandboxed: true };
  }

  /** Stops the proxy and removes the private folder. The cleanup is synchronous, so it also runs right before process.exit. */
  dispose(): Promise<void> {
    this.disposed = true;
    const starting = this.proxyStarting;
    const closing = this.proxy?.close().catch(() => {});
    this.proxy = null;
    const tcp = this.tcpProxy;
    this.tcpProxy = null;
    void tcp?.then(p => p.close()).catch(() => {});
    if (this.baseDir) {
      try { removeAppleFolders(this.appleRoots, this.baseDir); } catch { /* best effort: the next sandbox removes what is left */ }
      try { rmSync(this.baseDir, { recursive: true, force: true }); } catch { /* best effort */ }
      this.baseDir = null;
    }
    return Promise.all([closing, starting?.then(p => p.close()).catch(() => {})]).then(() => undefined);
  }
}

export function statusFor(settings: SandboxSettings, backend: SandboxBackendInfo): SandboxStatus {
  if (!settings.enabled) {
    return { enabled: false, active: false, backend: backend.kind, network: 'open', refusing: false, reason: 'Turned off: agent commands run directly on this computer.' };
  }
  if (!backend.kind) {
    return { enabled: true, active: false, backend: null, network: settings.network, refusing: settings.requireSandbox, reason: backend.reason };
  }
  const notes: string[] = []
  const network = settings.network === 'limited' && !backend.supportsLimitedNetwork ? 'blocked' : settings.network;
  if (network !== settings.network) notes.push('Limited network is not available with this sandbox yet, so commands run with the network blocked.');
  if (backend.claudeSdk && !backend.claudeSdk.supported && backend.claudeSdk.reason) notes.push(backend.claudeSdk.reason);
  return { enabled: true, active: true, backend: backend.kind, network, refusing: false, ...(notes.length ? { reason: notes.join(' ') } : {}) };
}
