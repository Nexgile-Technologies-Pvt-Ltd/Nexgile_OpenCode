/**
 * Every command the runner starts on its own runs in bubblewrap (RUN-16 steps 2 and 3).
 *
 * The runner sets this launcher at start (`setCommandLauncher`, `@nexgile/shared/sandbox/command-launcher`): command
 * hooks, thread setup commands, RUN-07's terminal shells and `run_journeys`' Playwright Test (RUN-18) then run as
 *
 *   limit-run --nproc=<n> bwrap ... -- <command>
 *
 * through a `SessionSandbox` with the forced settings (`NEXGILE_SANDBOX_REQUIRED=1`): the command's folder (and a
 * thread's worktree) writable, the config folder and credential folders hidden as on the desktop, and the runner's
 * own files hidden too (`runnerHiddenPaths`): `/run/nexgile` (a small tmpfs, the Git credential socket bound back
 * into it), `/run/nexgile-bootstrap`, `/run/nexgile-dev`, the image's Git shim folder (RUN-21), the volume's
 * identity and lease files and the Claude CLI's folder. A command gets its own PID and network namespace; in `limited` mode the session's egress proxy, through
 * a Unix-socket bridge, is its only way out.
 *
 * The environment a command gets: the one it would have had, without any `NEXGILE_RUNNER_*` variable, a GitHub
 * token or an AI connection's credentials (`ClaudeAgent.postInit` writes those to the runner's `process.env`),
 * plus the workspace's secrets (RUN-04) for every purpose but `lsp` (RUN-04 step 3).
 *
 * The agent's own Bash commands and stdio MCP servers do not come here: they run in their session's sandbox,
 * which the forced settings turn on, with the same hidden paths and bind from `NEXGILE_SANDBOX_EXTRA_*`
 * (`sandboxEnv`, set in the runner's environment at start so the Pi subprocess inherits them).
 */
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
// Paths inside the Linux sandbox (bubblewrap): POSIX on every OS the tests run on (DSK-06)
import { delimiter, posix } from 'node:path'
import type { EgressPortRoute } from '@nexgile/shared/sandbox/egress-proxy'
import { shellArgv, type CommandLauncher, type LaunchPlan, type LaunchPurpose, type LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { CHATS_PORTS_ENV } from '@nexgile/shared/sandbox/chat-ports'
import { NO_PROGRAM_OF_THE_FOLDER_ENV } from '@nexgile/shared/sandbox/own-system'
import { isSessionKeptApart } from '@nexgile/shared/agent/session-callbacks'
import { type RulesInForce, rulesInForce, underRules } from '@nexgile/shared/rule-sets/in-force'
import { noteRefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import { shellOfThisSystem, wordsForWindowsBash } from '@nexgile/shared/terminal/windows-bash'
import { CREDENTIAL_SOCKET_ENV, engineTempRoot, OTHER_COMMANDS, shellOf, sessionGitEnv, sessionGitPlace, sessionIdentityEnv, sessionIdentityPlace, OWN_SECRETS_ROOT_ENV, SESSION_GIT_ENV, SESSION_IDENTITY_ENV, SANDBOX_BASH_ENV_ENV, SANDBOX_DOCKER_ENV, SANDBOX_EXTRA_BINDS_ENV, SANDBOX_EXTRA_HIDDEN_ENV, SANDBOX_SCREEN_ENV, SANDBOX_SERVICES_ENV, SANDBOX_SYSTEM_ENV, SANDBOX_SYSTEMS_ENV, SANDBOX_TRUSTED_ENV, trustedFiles, SandboxSystems, SandboxUnavailableError, SessionSandbox, type SandboxSettings, SANDBOX_PHONES_ENV } from '@nexgile/shared/sandbox'
import { dockerDiskFolder, RUNNER_DOCKER_FOLDER } from './containers/folder.ts'
import { SERVICE_OOM_SCORE_ADJ } from './process-limits.ts'
import type { FolderError } from './tool-folders.ts'
import { shellsFolder } from './tunnels/folder.ts'
import { editorFolder } from './web-editor/folder.ts'
import { phonesDataFolder, RUNNER_PHONES_FOLDER } from './phone/folder.ts'
import { RUNNER_SERVICES_FOLDER, servicesDataFolder } from './side-services/folder.ts'

/** Not below `/run/nexgile`, which is small and lets nothing be started. */
export const RUNNER_SYSTEMS_FOLDER = '/tmp/.nexgile-systems'
/** MCH-13: the tokens of each chat and thread. Not below `/run/nexgile` either: its 1 MB would be full with 35 chats, or with five that have 50 sign-ins. */
export const RUNNER_CLOUD_FOLDER = '/tmp/.nexgile-cloud'
/** PRQ-6: each session's Git settings and sockets, 16 KB of them. Below `/run/nexgile` they filled its 1 MB with the 63rd chat, and then no terminal opened any more. */
export const RUNNER_SESSION_GIT_FOLDER = '/tmp/.nexgile-git'
/** CTL-8: the own secrets of the people who work, each for their commands alone. In the memory of the container, never on the volume. */
export const RUNNER_OWN_SECRETS_FOLDER = '/tmp/.nexgile-own'
/** The ports of the servers of each chat (chat-ports.ts). */
export const RUNNER_CHATS_PORTS_FOLDER = '/tmp/.nexgile-chats-ports'
/** CTL-8: what each person typed in their own terminals, which only those see. */
export const ownHistoryFolder = (homeDir: string): string => posix.join(homeDir, '.terminal', 'people')

export interface RunnerSandboxPaths {
  dataDir: string
  configDir: string
  homeDir: string
  workspaceRoot: string
  /** The Git credential socket (RUN-03), bound into every sandbox. */
  gitCredentialSocket?: string
  /** The one that the runner's own Git has in its place (`ownGitSocketOf`). */
  ownGitSocket?: string
  /** Where the sessions have a Git access of their own (PRQ-6), in a folder that no command sees. */
  sessionGitDir?: string
  /** Where the sessions have their sign-in to the organisation's cloud accounts (MCH-13), beside that one. */
  sessionIdentityDir?: string
  /** The own secrets of people (CTL-8), beside that one. */
  ownSecretsDir?: string
  /** The runner's own token files, wherever they are (RUN-01). */
  tokenFiles?: string[]
  /** The folders of the home folder a command may write (tool-folders.ts); none for the runner's own Git. */
  toolFolders?: readonly string[]
  /** The file every bash of a command reads first (the image's `commands.sh`: PATH). */
  bashEnvFile?: string
  /** The folder of the systems in the company's network (MCH-12); absent without a platform. */
  systemsFolder?: string
  /** The socket folder of the workspace's screen (MCH-7); absent in an image without one. */
  screenSocketDir?: string
  /** What the commands see of the workspace's Docker (MCH-5, containers/folder.ts); absent in an image without it. */
  dockerFolder?: string
  /** The workspace's own system folders (MCH-5, system/packages.ts); absent in an image without their program. */
  systemFolder?: string
  /** What the commands see of the workspace's phones (MCH-8, phone/folder.ts). */
  phonesFolder?: string
  /** What the commands see of the databases beside the workspace (MCH-6, side-services/folder.ts). */
  servicesFolder?: string
  /** The ports of the chats' servers (chat-ports.ts), of which each command sees its own chat's. */
  chatsPortsFolder?: string
}

/**
 * PRQ-6: the socket of the runner's own Git, beside the one that commands get. A sandbox holds the socket itself and not its address:
 * a clone that is under way when the commands' socket is made again (`renewSocket`) would ask at the old one for the rest of its files.
 */
export const ownGitSocketOf = (gitCredentialSocket: string): string => `${gitCredentialSocket}.own`

const besideOr = (gitCredentialSocket: string, folder: string, name: string): string => {
  const beside = posix.dirname(gitCredentialSocket)
  return beside === '/run/nexgile' ? folder : posix.join(beside, name)
}
export const sessionGitDirOf = (gitCredentialSocket: string): string => besideOr(gitCredentialSocket, RUNNER_SESSION_GIT_FOLDER, 'git')
export const sessionIdentityDirOf = (gitCredentialSocket: string): string => besideOr(gitCredentialSocket, RUNNER_CLOUD_FOLDER, 'cloud')
export const ownSecretsDirOf = (gitCredentialSocket: string): string => besideOr(gitCredentialSocket, RUNNER_OWN_SECRETS_FOLDER, 'own')

/** The runner's folders on the workspace's volume that no command may see (`runnerHiddenPaths`). The runner makes them before the first command. */
export function hiddenFoldersOnDisk({ dataDir, homeDir }: Pick<RunnerSandboxPaths, 'dataDir' | 'homeDir'>): string[] {
  return [
    // MCH-5: the disk of the workspace's Docker, as one file
    dockerDiskFolder(dataDir),
    // MCH-6: the files of the databases, which their servers alone read
    servicesDataFolder(dataDir),
    // MCH-8: the Android tools, and the phones with what is on them
    phonesDataFolder(dataDir),
    // SHW-6: the editor in the browser, with each person's own part; an editor gets the program and its person's part back
    editorFolder(dataDir),
    // CLI-4: what each person's shells over SSH keep; they get their person's part back
    shellsFolder(dataDir),
    // What the Claude engine writes of every chat
    posix.join(homeDir, '.claude'),
    // CTL-8: each terminal gets the history of its person back
    ownHistoryFolder(homeDir),
    // Where the credential socket lives when /run/nexgile is not writable (a development runner)
    posix.join(homeDir, '.nexgile'),
  ]
}

/**
 * Makes those that are not there yet. A sandbox hides what is there when it starts, and one may run for days: a terminal, a dev server, the engine of the
 * workspace's Docker. Without this it saw the databases, the phones and the chats that came after it.
 */
export function makeHiddenFolders(paths: Pick<RunnerSandboxPaths, 'dataDir' | 'homeDir'>, onError: FolderError = () => {}): void {
  for (const folder of hiddenFoldersOnDisk(paths)) {
    try {
      mkdirSync(folder, { recursive: true, mode: 0o700 })
    } catch (error) {
      onError(folder, error)
    }
  }
}

/**
 * The runner's files no command may see. A token file inside one of the hidden folders is left out: the folder
 * already hides it, and hiding it again would leave an empty file of that name in the hidden folder (bubblewrap
 * hides a file by binding /dev/null over it), so a command would see that the file exists.
 */
export function runnerHiddenPaths(paths: RunnerSandboxPaths): string[] {
  const folders = [
    '/run/nexgile',
    '/run/nexgile-bootstrap',
    '/run/nexgile-dev',
    // The picture of the workspace's screen (screen/server.ts)
    '/tmp/nexgile-screen',
    // MCH-12: the way into the company's network; what commands may see of it is bound back in
    RUNNER_SYSTEMS_FOLDER,
    // MCH-13: a command sees the tokens of its own chat alone, which are bound back in
    RUNNER_CLOUD_FOLDER,
    // PRQ-6: a command sees the Git access of its own chat alone, which is bound back in
    RUNNER_SESSION_GIT_FOLDER,
    // CTL-8: a command sees the secrets of its own person alone, which are bound back in
    RUNNER_OWN_SECRETS_FOLDER,
    // CTL-8: what the Claude engine wrote of the commands of each chat, which gets its own folder back
    engineTempRoot(),
    // MCH-5: the engine's own sockets; what commands may see of it is bound back in
    RUNNER_DOCKER_FOLDER,
    // MCH-8: what the phones and the runner have between them; what commands may see of it is bound back in
    RUNNER_PHONES_FOLDER,
    // MCH-6: the passwords of the databases' own roles; what commands may see is bound back in
    RUNNER_SERVICES_FOLDER,
    // A command sees the ports of its own chat alone, which are bound back in
    RUNNER_CHATS_PORTS_FOLDER,
  ]
  const inFolder = (file: string) => folders.some(folder => file.startsWith(`${folder}/`))
  return [
    ...folders,
    // The image's Git shim (RUN-21): a command's own `git` is the real one, not a shim whose socket it cannot reach
    '/opt/nexgile/git-sandbox',
    posix.join(paths.dataDir, '.nexgile-volume.json'),
    posix.join(paths.dataDir, '.lease'),
    ...hiddenFoldersOnDisk(paths),
    ...(paths.tokenFiles ?? []).filter(file => !inFolder(file)),
  ]
}

/**
 * What commands, MCP servers and the editor's extensions never get from the runner's environment, beside its `NEXGILE_RUNNER_*`: the
 * `credentials` of the AI connections and of Git, where it keeps everybody's own secrets (CTL-8), and how Windows looks for its own programs (MCH-11).
 */
export const droppedForCommands = (credentials: Iterable<string>): ReadonlySet<string> => new Set([...credentials, OWN_SECRETS_ROOT_ENV, NO_PROGRAM_OF_THE_FOLDER_ENV])

/** What the runner puts in its own environment, so every session sandbox of its process tree hides the same. */
export function sandboxEnv(paths: RunnerSandboxPaths, trusted: readonly string[] = trustedFiles(process.env)): Record<string, string> {
  const hidden = runnerHiddenPaths(paths)
  const certificates = trusted.filter(file => !hidden.some(path => file === path || file.startsWith(`${path}/`)))
  return {
    [SANDBOX_EXTRA_HIDDEN_ENV]: hidden.join(':'),
    [SANDBOX_EXTRA_BINDS_ENV]: [paths.gitCredentialSocket, ...(paths.toolFolders ?? [])].filter(Boolean).join(':'),
    ...(paths.sessionGitDir && paths.gitCredentialSocket ? { [SESSION_GIT_ENV]: `${paths.sessionGitDir}:${paths.gitCredentialSocket}` } : {}),
    ...(paths.sessionIdentityDir ? { [SESSION_IDENTITY_ENV]: paths.sessionIdentityDir } : {}),
    ...(paths.ownSecretsDir ? { [OWN_SECRETS_ROOT_ENV]: paths.ownSecretsDir } : {}),
    ...(paths.bashEnvFile ? { [SANDBOX_BASH_ENV_ENV]: paths.bashEnvFile } : {}),
    ...(paths.screenSocketDir ? { [SANDBOX_SCREEN_ENV]: paths.screenSocketDir } : {}),
    ...(paths.systemsFolder ? { [SANDBOX_SYSTEMS_ENV]: paths.systemsFolder } : {}),
    ...(paths.dockerFolder ? { [SANDBOX_DOCKER_ENV]: paths.dockerFolder } : {}),
    ...(paths.phonesFolder ? { [SANDBOX_PHONES_ENV]: paths.phonesFolder } : {}),
    ...(paths.systemFolder ? { [SANDBOX_SYSTEM_ENV]: paths.systemFolder } : {}),
    ...(paths.servicesFolder ? { [SANDBOX_SERVICES_ENV]: paths.servicesFolder } : {}),
    ...(paths.chatsPortsFolder ? { [CHATS_PORTS_ENV]: paths.chatsPortsFolder } : {}),
    ...(paths.systemFolder && certificates.length > 0 ? { [SANDBOX_TRUSTED_ENV]: certificates.join(':') } : {}),
  }
}

/** Variable names a command never gets from the runner's environment, besides every `NEXGILE_RUNNER_*`. */
export interface CommandEnvRules {
  /** AI connection credentials and routing (`CLAUDE_AUTH_ENV_KEYS`, `MANAGED_ANTHROPIC_AUTH_ENV_KEYS`) and GitHub tokens. */
  dropped: ReadonlySet<string>
  /** The workspace's secrets (RUN-04's `getExtraCommandEnv`). */
  workspaceSecrets: () => Record<string, string>
  /**
   * RUN-21: folders taken out of the command's `PATH` (the runner's Git shim, which only the runner's own processes
   * use; it is hidden from commands anyway).
   */
  pathDropped?: () => readonly string[]
  /** What a command gets in place of the runner's own value (`PLAYWRIGHT_BROWSERS_PATH`: a folder it can write). */
  replaced?: Readonly<Record<string, string>>
}

/** `PATH` without the folders in `dropped` (and without empty entries). */
export function pathWithout(path: string, dropped: readonly string[]): string {
  if (!dropped.length) return path
  return path.split(delimiter).filter(dir => dir && !dropped.includes(dir)).join(delimiter)
}

/** Language servers, the scripts that run in every permission mode, and the engines of the workspace: Docker's and the servers of the databases. */
const WITHOUT_SECRETS: ReadonlySet<LaunchPurpose> = new Set(['lsp', 'script', 'engine'])

/** The environment a launched command gets. */
export function commandEnv(env: Record<string, string>, purpose: LaunchPurpose, rules: CommandEnvRules): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    if (name.startsWith('NEXGILE_RUNNER_') || rules.dropped.has(name)) continue
    out[name] = value
  }
  for (const [name, value] of Object.entries(rules.replaced ?? {})) if (out[name] !== undefined) out[name] = value
  // The image keeps the runner's own Python out of `~/.local/lib`; what `pip install` puts there is for commands. bash
  // reads that in commands.sh, but the debugger and a tool server start without a bash. A script that runs in every
  // permission mode goes without the home folder's packages
  if (purpose !== 'script') delete out.PYTHONNOUSERSITE
  const pathDropped = rules.pathDropped?.() ?? []
  if (out.PATH !== undefined && pathDropped.length) out.PATH = pathWithout(out.PATH, pathDropped)
  // RUN-04 step 3: language servers never get the workspace's secrets, nor do the scripts that run in every permission
  // mode (transform_data, script_sandbox)
  if (!WITHOUT_SECRETS.has(purpose)) {
    for (const [name, value] of Object.entries(rules.workspaceSecrets())) {
      if (!name.startsWith('NEXGILE_RUNNER_') && !rules.dropped.has(name)) out[name] = value
    }
  }
  return out
}

export type LaunchOutcome = { purpose: LaunchPurpose; result: 'sandboxed' | 'open' } | { purpose: LaunchPurpose; result: 'unavailable' | 'error'; reason: string }

export interface SandboxLauncherOptions {
  paths: RunnerSandboxPaths
  env: CommandEnvRules
  /** RUN-09's `limit-run --nproc=<n>` (the engine's child command wrapper); empty where none is set. */
  limitRun: () => readonly string[]
  /** MCH-12: false for commands that never reach into the company's network, such as the runner's own Git (which has a way of its own, RPO-9). */
  systems?: false
  /** CTL-6: the rules of the terminals of a chat, or of one person's own terminal in it (CTL-8); without it those of the chat alone. */
  terminalRules?: (sessionId: string, terminalId?: string) => RulesInForce
  /** MCH-13: a command of a session, or of a shell of it (the terminal's id, when it is one person's own), is about to start: its sign-in to the cloud accounts is made ready. Never throws. */
  signsIn?: (id: string, isShell: boolean) => Promise<void>
  /** For tests: the sandbox of a launch (default: one `SessionSandbox` per purpose and session). */
  createSandbox?: (key: { purpose: LaunchPurpose; sessionId?: string; interactive: boolean }) => Pick<SessionSandbox, 'wrapSpawn' | 'dispose'>
  /** Counts and logs each launch (`runner_sandbox_launch_total`, `sandbox.launch_refused`). */
  onLaunch?: (outcome: LaunchOutcome) => void
  /**
   * The sandbox settings its sandboxes read before each command (default: config.json's, as agent commands get
   * them). RUN-21's Git launcher reads the workspace's egress limit instead, so a member's narrower list never
   * stops the runner's own fetches.
   */
  loadSettings?: () => SandboxSettings
  /**
   * How a command that asks for them (`LaunchRequest.devServers`) reaches the workspace's dev servers: the route its
   * sandbox's proxy gets. `ownSockets` are the inbound sockets of that sandbox's own commands, newest first: a test may
   * start a server itself.
   */
  devServerRoute?: (sessionId: string | null, ownSockets: () => readonly string[]) => EgressPortRoute
  /** The prefix of each sandbox's id (default: the purpose). */
  idPrefix?: string
  /** The commands are the runner's own (its Git): they keep the credential socket of the runner. */
  runnersOwn?: boolean
  /** MCH-11: this system has no sandbox (Windows). Everything else about a command stays: its environment, its sign-ins and its rules. */
  withoutSandbox?: true
}

/** Commands of one sandbox whose own servers are asked for a port: more than run at once there. */
const OWN_SOCKETS_KEPT = 4

export interface SandboxLauncher {
  launch: CommandLauncher
  /** Stops the sandboxes' proxies and removes their folders (the runner's stop). */
  dispose(): Promise<void>
}

export function createSandboxLauncher(opts: SandboxLauncherOptions): SandboxLauncher {
  const sandboxes = new Map<string, Pick<SessionSandbox, 'wrapSpawn' | 'dispose'>>()
  /** The inbound sockets of the commands that reach dev servers, by their sandbox's key, newest first. */
  const ownSockets = new Map<string, string[]>()
  const hidden = runnerHiddenPaths(opts.paths)
  type SandboxKey = Pick<LaunchRequest, 'purpose' | 'sessionId' | 'interactive' | 'devServers' | 'terminalId'>
  const ownSocket = opts.runnersOwn ? opts.paths.ownGitSocket : undefined
  /** PRQ-6: whose way to the Git servers a command has; null: the runner's own. */
  const gitOf = (req: SandboxKey): string | null => (opts.runnersOwn || req.purpose === 'script' || req.purpose === 'engine' ? null : !req.sessionId ? OTHER_COMMANDS : ownerOf(req, req.sessionId))
  const isShell = (req: SandboxKey) => req.purpose === 'terminal' && req.interactive === true
  /** The session, or its shell: the one that its people share, or one person's own (CTL-8). */
  const ownerOf = (req: SandboxKey, sessionId: string): string => (isShell(req) ? shellOf(req.terminalId ?? sessionId) : sessionId)
  /** MCH-13: whose sign-in to the cloud accounts a command has; null: none. What gets no secret of the workspace gets none of these either. */
  const identityOf = (req: SandboxKey): string | null => (opts.runnersOwn || WITHOUT_SECRETS.has(req.purpose) || !req.sessionId ? null : ownerOf(req, req.sessionId))
  /** CTL-8: whose own secrets: of all that starts here, a person's shell alone. An agent's commands start in the sandbox of its session. */
  const ownSecretsOf = (req: SandboxKey): string | null => (!opts.runnersOwn && isShell(req) && req.sessionId ? ownerOf(req, req.sessionId) : null)
  /** CTL-6: a command of a chat goes by the rules of its chat, what the runner starts for the workspace by those of the workspace. A terminal has people at it, too. */
  const rulesFor = ({ purpose, sessionId, terminalId }: SandboxKey): RulesInForce => (purpose === 'terminal' && sessionId ? opts.terminalRules?.(sessionId, terminalId) : undefined) ?? rulesInForce(sessionId ?? null)
  const reachesDevServers = (req: SandboxKey) => req.devServers === true && opts.devServerRoute !== undefined
  const keyOf = (req: SandboxKey) => `${req.purpose}:${req.terminalId ?? req.sessionId ?? 'runner'}:${req.interactive === true ? 'pty' : 'pipe'}${reachesDevServers(req) ? ':dev' : ''}`
  const sandboxFor = (req: LaunchRequest) => {
    const interactive = req.interactive === true
    const key = keyOf(req)
    let sandbox = sandboxes.get(key)
    if (!sandbox) {
      const id = `${opts.idPrefix ?? req.purpose}-${(req.sessionId ?? 'runner').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24)}`
      sandbox = opts.createSandbox?.({ purpose: req.purpose, ...(req.sessionId ? { sessionId: req.sessionId } : {}), interactive }) ?? new SessionSandbox({
        sessionId: id,
        rulesOf: opts.runnersOwn ? false : () => rulesFor(req),
        onRuledOut: host => noteRefusedWork({ by: 'rules', what: 'network', sessionId: req.sessionId, host, isTyped: isShell(req) }),
        ...(opts.loadSettings ? { loadSettings: opts.loadSettings } : {}),
        // a session kept apart (the Specs agent's) sees its own folder of the workspace's only: the others are other people's chats
        ...(isSessionKeptApart(req.sessionId) ? {} : { workspaceRootPath: opts.paths.workspaceRoot }),
        homeDir: opts.paths.homeDir,
        configDir: opts.paths.configDir,
        extraHiddenPaths: () => hidden,
        // Paths that do not exist are left out by the sandbox. A script that runs in every permission mode gets neither
        // the Git sign-in nor a folder of programs to write
        extraBinds: () => req.purpose === 'script' ? [] : [...(req.purpose === 'engine' ? [] : [ownSocket ?? opts.paths.gitCredentialSocket]), ...(opts.paths.toolFolders ?? [])].flatMap(path => (path ? [{ path, writable: true }] : [])),
        // The screen is for programs that a person or an agent starts, not for the runner's own scripts and tool servers
        ...(WITHOUT_SECRETS.has(req.purpose) ? { screen: () => null } : {}),
        // Nor are Docker, the phones, the databases and the graphics card, and the runner's own Git needs none. Neither of them runs what a command may have installed
        ...(WITHOUT_SECRETS.has(req.purpose) || opts.runnersOwn ? { docker: () => null, phones: () => null, services: () => null, system: () => null, card: () => [] } : {}),
        // What the workspace keeps running goes after the command that took the last memory
        ...(req.purpose === 'engine' ? { oomScore: SERVICE_OOM_SCORE_ADJ } : {}),
        // The dev servers and the terminal of a chat reach each other. What the runner starts for itself reaches none of them
        portsOf: () => (req.purpose === 'terminal' ? req.sessionId ?? null : null),
        gitOf: () => gitOf(req),
        identityOf: () => identityOf(req),
        ownSecretsOf: () => ownSecretsOf(req),
        // The runner finds the person by this name (inner-systems/): a terminal's is whoever opened it, every other command's its session's
        // Containers belong to no session, so theirs is nobody's. They have names and certificates of their own: the engine's sandbox gets the way alone
        systems: opts.systems === false || req.purpose === 'script' ? null : SandboxSystems.fromEnv(req.purpose === 'engine' ? '' : `${req.purpose === 'terminal' ? 'terminal:' : ''}${req.terminalId ?? req.sessionId ?? ''}`, process.env, req.purpose !== 'engine'),
        ...(interactive ? { interactive: true } : {}),
        ...(reachesDevServers(req) ? { route: opts.devServerRoute!(req.sessionId ?? null, () => ownSockets.get(key) ?? []) } : {}),
      })
      sandboxes.set(key, sandbox)
    }
    return sandbox
  }

  const withOwnGit = (req: SandboxKey, env: Record<string, string>): Record<string, string> => {
    // What the runner does for a session names the session's
    if (ownSocket && env[CREDENTIAL_SOCKET_ENV] === opts.paths.gitCredentialSocket) return { ...env, [CREDENTIAL_SOCKET_ENV]: ownSocket }
    const of = gitOf(req)
    const git = of === null ? null : sessionGitPlace(of)
    return git ? { ...env, ...sessionGitEnv(git.folder, env) } : env
  }
  const withIdentity = (req: SandboxKey, env: Record<string, string>): Record<string, string> => {
    const of = identityOf(req)
    const folder = of === null ? null : sessionIdentityPlace(of)
    return folder ? { ...env, ...sessionIdentityEnv(folder) } : env
  }

  const release: NonNullable<CommandLauncher['release']> = (of) => {
    const key = keyOf(of)
    const sandbox = sandboxes.get(key)
    sandboxes.delete(key)
    ownSockets.delete(key)
    void sandbox?.dispose().catch(() => undefined)
  }

  const launch: CommandLauncher = Object.assign(async (req: LaunchRequest): Promise<LaunchPlan> => {
    const inner = shellArgv(req)
    const devServers = reachesDevServers(req)
    const inbound = req.inbound ?? (devServers ? { id: randomBytes(6).toString('hex') } : undefined)
    if (req.sessionId && identityOf(req) !== null) await opts.signsIn?.((isShell(req) ? req.terminalId : undefined) ?? req.sessionId, isShell(req))
    let wrapped: Awaited<ReturnType<SessionSandbox['wrapSpawn']>>
    try {
      const file = shellOfThisSystem(inner.file)
      wrapped = await sandboxFor(req).wrapSpawn(file, wordsForWindowsBash(file, inner.args), req.cwd, {
        writable: [...(req.writable ?? [])].filter(p => existsSync(p)),
        ...(inbound ? { inbound } : {}),
        ...(req.cwdReadOnly ? { cwdReadOnly: true } : {}),
        ...(req.readable?.length ? { readable: [...req.readable] } : {}),
        ...(req.network === 'blocked' ? { network: 'blocked' as const } : {}),
        ...(req.mounts?.length ? { mounts: req.mounts } : {}),
        ...(req.devices?.length ? { devices: req.devices } : {}),
        ...(req.ports ? { ports: req.ports } : {}),
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      opts.onLaunch?.({ purpose: req.purpose, result: error instanceof SandboxUnavailableError ? 'unavailable' : 'error', reason })
      throw error
    }
    if (!wrapped.sandboxed && !opts.withoutSandbox) {
      // The forced settings never let a command run outside: a sandbox that is off here is a broken start
      const error = new SandboxUnavailableError('The cloud runner could not turn the sandbox on for this command.')
      opts.onLaunch?.({ purpose: req.purpose, result: 'unavailable', reason: error.message })
      throw error
    }
    opts.onLaunch?.({ purpose: req.purpose, result: wrapped.sandboxed ? 'sandboxed' : 'open' })
    if (devServers && wrapped.inboundSocket) {
      const key = keyOf(req)
      ownSockets.set(key, [wrapped.inboundSocket, ...(ownSockets.get(key) ?? [])].slice(0, OWN_SOCKETS_KEPT))
    }
    // The stdio MCP transports put limit-run in front themselves (`wrapChildCommand`)
    const prefix = req.limitsApplied ? [] : [...opts.limitRun()]
    const argv = [...prefix, wrapped.file, ...wrapped.args]
    return {
      file: argv[0]!,
      args: argv.slice(1),
      env: withIdentity(req, withOwnGit(req, { ...underRules(rulesFor(req).rules, () => commandEnv(req.env, req.purpose, opts.env)), ...wrapped.env })),
      ...(wrapped.inboundSocket ? { inboundSocket: wrapped.inboundSocket } : {}),
      ...(devServers ? { devServers: true as const } : {}),
    }
  }, { release })

  return {
    launch,
    async dispose() {
      const all = [...sandboxes.values()]
      sandboxes.clear()
      ownSockets.clear()
      await Promise.all(all.map(s => s.dispose().catch(() => undefined)))
    },
  }
}
