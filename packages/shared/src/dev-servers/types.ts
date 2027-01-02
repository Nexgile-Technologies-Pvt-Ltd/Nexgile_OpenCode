/**
 * Dev servers in named terminals (issue #30, Kiro KR-45).
 *
 * When the agent starts a long-running command (a dev server, a watcher), it runs in a terminal
 * named "Nexgile: <command>" in the session's terminal panel, instead of a hidden background
 * shell. Starting the same command in the same folder while it still runs reuses that terminal.
 * The agent (the `dev_server` tool) and the user (the terminal panel's tabs) can list them, read
 * their output and stop them.
 *
 * The desktop app hosts the processes (node-pty in the main process) behind {@link DevServerHost};
 * the session manager binds it to a session as {@link DevServerFns} for the tool.
 */

export const DEV_SERVER_ACTIONS = ['start', 'list', 'output', 'stop'] as const;
export type DevServerAction = typeof DEV_SERVER_ACTIONS[number];

/** Actions that only look (allowed without asking, as reading a file is). */
export const DEV_SERVER_READ_ONLY_ACTIONS: ReadonlySet<DevServerAction> = new Set(['list', 'output']);

/** Terminal names: "Nexgile: npm run dev" */
export const DEV_SERVER_NAME_PREFIX = 'Nexgile: ';

/** Longest command shown in a terminal name before it is cut with "…" */
const NAME_COMMAND_MAX = 60;

export function devServerName(command: string): string {
  const oneLine = command.trim().replace(/\s+/g, ' ');
  const shown = oneLine.length > NAME_COMMAND_MAX ? `${oneLine.slice(0, NAME_COMMAND_MAX - 1)}…` : oneLine;
  return `${DEV_SERVER_NAME_PREFIX}${shown}`;
}

/** Commands that are the same for reuse: whitespace differences don't count. */
export function sameDevServerCommand(a: string, b: string): boolean {
  return a.trim().replace(/\s+/g, ' ') === b.trim().replace(/\s+/g, ' ');
}

export interface DevServerInfo {
  /** Terminal id (stable while the terminal exists) */
  id: string;
  sessionId: string;
  /** "Nexgile: <command>" */
  name: string;
  command: string;
  cwd: string;
  running: boolean;
  exitCode: number | null;
  pid: number | null;
  /** ms since epoch */
  startedAt: number;
  /** Runs in the session sandbox (Settings > App > Sandbox) */
  sandboxed: boolean;
}

export interface DevServerOutput {
  server: DevServerInfo;
  /** Recent output as plain text (the terminal's screen and scrollback) */
  text: string;
  lineCount: number;
  truncated: boolean;
}

export interface DevServerStartRequest {
  command: string;
  /** Folder to run in; default: the session's working directory */
  cwd?: string;
  /** Extra variables (a project's environment, PRJ-07); the app's own shell variables still apply */
  env?: Record<string, string>;
}

export interface DevServerStartResult {
  server: DevServerInfo;
  /** The command was already running there: its terminal was reused, nothing new started */
  reused: boolean;
  /** Output after start-up settled (a few seconds at most) */
  output: DevServerOutput | null;
  /**
   * The shell that runs the command ("Windows PowerShell", "zsh"…), for a new start outside the
   * sandbox. It is the user's terminal shell, not the Bash tool's: on Windows an agent wrote
   * `PORT=3100 node src/server.js` and PowerShell refused it.
   */
  shell?: string;
}

/** The desktop app's dev servers, for every session. */
export interface DevServerHost {
  start(sessionId: string, request: DevServerStartRequest): Promise<DevServerStartResult>;
  list(sessionId: string): Promise<DevServerInfo[]>;
  output(sessionId: string, id: string, options?: { maxLines?: number }): Promise<DevServerOutput | null>;
  stop(sessionId: string, id: string): Promise<DevServerInfo | null>;
  /**
   * The cloud runner: every command, dev server and terminal has a network of its own, and only those of one chat reach
   * each other's ports. The tool then says so, or the agent takes a server that the person started in the terminal for
   * not running. Asked at each call, because the sandbox is set up after the host.
   */
  separateNetworks?(): boolean;
  /** Whether a dev server answers on `port` now. The cloud runner's are on networks of their own; without this, localhost is asked. */
  answers?(port: number): Promise<boolean>;
}

/** One session's dev servers (what the `dev_server` tool calls). */
export interface DevServerFns {
  start(request: DevServerStartRequest): Promise<DevServerStartResult>;
  list(): Promise<DevServerInfo[]>;
  output(id: string, options?: { maxLines?: number }): Promise<DevServerOutput | null>;
  stop(id: string): Promise<DevServerInfo | null>;
  separateNetworks?(): boolean;
}

export function bindDevServerHost(host: DevServerHost, sessionId: string): DevServerFns {
  return {
    start: request => host.start(sessionId, request),
    list: () => host.list(sessionId),
    output: (id, options) => host.output(sessionId, id, options),
    stop: id => host.stop(sessionId, id),
    ...(host.separateNetworks ? { separateNetworks: () => host.separateNetworks!() } : {}),
  };
}

/** `dev_server`, `mcp__session__dev_server` or `session__dev_server` */
export function isDevServerToolName(toolName: string): boolean {
  return /(?:^|__)dev_server$/.test(toolName.trim());
}
