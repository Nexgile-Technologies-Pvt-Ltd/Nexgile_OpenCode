/**
 * The `dev_server` session tool: start a long-running command in a named terminal, list the
 * session's dev servers, read one's output, stop one. Runs through the session's
 * {@link DevServerFns} (the desktop app hosts the processes).
 */

import { resolve } from 'node:path';
import { exitText, wasStopped } from './exit-code.ts';
import {
  DEV_SERVER_ACTIONS,
  DEV_SERVER_READ_ONLY_ACTIONS,
  sameDevServerCommand,
  type DevServerAction,
  type DevServerFns,
  type DevServerInfo,
} from './types.ts';

export interface DevServerToolRequest {
  action: DevServerAction;
  command?: string;
  cwd?: string;
  id?: string;
  lines?: number;
}

/** Lines of output the tool returns by default (the agent can ask for up to MAX_LINES). */
const DEFAULT_LINES = 60;
const MAX_LINES = 1000;

export function parseDevServerRequest(input: Record<string, unknown>): DevServerToolRequest {
  const action = input.action;
  if (typeof action !== 'string' || !(DEV_SERVER_ACTIONS as readonly string[]).includes(action)) {
    throw new Error(`"action" must be one of: ${DEV_SERVER_ACTIONS.join(', ')}.`);
  }
  const str = (key: string) => (typeof input[key] === 'string' && (input[key] as string).trim() ? (input[key] as string).trim() : undefined);
  const lines = typeof input.lines === 'number' && Number.isFinite(input.lines) ? Math.floor(input.lines) : undefined;
  return { action: action as DevServerAction, command: str('command'), cwd: str('cwd'), id: str('id'), lines };
}

/** True for `list` / `output` (nothing starts or stops). */
export function isReadOnlyDevServerInput(input: unknown): boolean {
  const action = (input as { action?: unknown } | null)?.action;
  return typeof action === 'string' && DEV_SERVER_READ_ONLY_ACTIONS.has(action as DevServerAction);
}

/**
 * The command a `start` call would run, or null for other actions (for permission checks): with the change to the folder that the call
 * names, unless that is `folder`, where the session works. What a command reads and writes depends on where it starts.
 */
export function devServerStartCommand(input: unknown, folder?: string): string | null {
  const value = input as { action?: unknown; command?: unknown; cwd?: unknown } | null;
  if (value?.action !== 'start') return null;
  const command = typeof value.command === 'string' ? value.command : '';
  const cwd = typeof value.cwd === 'string' ? value.cwd.trim() : '';
  if (!command.trim() || !cwd || (folder && resolve(folder, cwd) === resolve(folder))) return command;
  return `cd ${/^[\w./@:+-]+$/.test(cwd) && !cwd.startsWith('-') ? cwd : `'${cwd.startsWith('-') ? './' : ''}${cwd.replace(/'/g, "'\\''")}'`} && ${command}`;
}

function status(server: DevServerInfo): string {
  return server.running ? 'running' : exitText(server.exitCode);
}

function describe(server: DevServerInfo): string {
  return `- ${server.id}: "${server.name}" · ${status(server)}${server.pid ? ` · pid ${server.pid}` : ''} · in ${server.cwd}${server.sandboxed ? ' · sandboxed' : ''}`;
}

function fence(text: string): string {
  const body = text.trim() ? text : '(no output yet)';
  return `\`\`\`\n${body.replace(/```/g, '`​``')}\n\`\`\``;
}

/** Finds the server an `id` or `command` names. */
function pick(servers: DevServerInfo[], request: DevServerToolRequest): DevServerInfo | undefined {
  if (request.id) return servers.find(s => s.id === request.id);
  if (request.command) {
    const matches = servers.filter(s => sameDevServerCommand(s.command, request.command!));
    return matches.find(s => s.running) ?? matches[matches.length - 1];
  }
  const running = servers.filter(s => s.running);
  return running.length === 1 ? running[0] : undefined;
}

/** What an agent must know of the ports where every command has a network of its own, before it says that nothing listens on one. */
export const SEPARATE_NETWORKS_NOTE = 'Your Bash commands reach these servers at localhost:<port>, and those that the user started in this chat\'s terminal, which are not in this list. The servers reach each other there, too. So ask with curl before you say that nothing listens or start a second one: a port that one of them has is taken. What you leave in the background of a Bash command is not reached by the next one: start here what others need. The browser tool, run_journeys and the user\'s Browser panel open http://localhost:<port> of every server in this workspace, also of other chats.';

export interface DevServerToolOutput {
  text: string;
  isError: boolean;
}

export async function runDevServerTool(options: {
  input: Record<string, unknown>;
  fns: DevServerFns | undefined;
}): Promise<DevServerToolOutput> {
  if (!options.fns) {
    return { text: 'Dev servers need the Nexgile Code desktop app (they run in its terminal panel). Use Bash instead.', isError: true };
  }
  let request: DevServerToolRequest;
  try {
    request = parseDevServerRequest(options.input);
  } catch (error) {
    return { text: error instanceof Error ? error.message : String(error), isError: true };
  }
  const fns = options.fns;
  const note = fns.separateNetworks?.() ? `\n\n${SEPARATE_NETWORKS_NOTE}` : '';
  const lines = Math.min(MAX_LINES, Math.max(1, request.lines ?? DEFAULT_LINES));

  try {
    switch (request.action) {
      case 'start': {
        if (!request.command) return { text: '"command" is required to start a dev server.', isError: true };
        const result = await fns.start({ command: request.command, ...(request.cwd ? { cwd: request.cwd } : {}) });
        const { server } = result;
        const head = result.reused
          ? `"${server.name}" is already running (${server.id}, in ${server.cwd}): reused its terminal, nothing new was started.`
          : `Started "${server.name}" (${server.id}) in ${server.cwd}${server.sandboxed ? ' in the session sandbox' : ''}. It runs in a terminal in the session's terminal panel, where the user can watch and stop it.${result.shell ? ` The terminal's shell is ${result.shell}: write dev_server commands in its syntax (it is not the Bash tool's shell).` : ''}`;
        const state = server.running ? '' : `\nIt has already ${exitText(server.exitCode)}.`;
        const output = result.output ? `\n\nOutput so far:\n${fence(result.output.text)}` : '';
        return {
          text: `${head}${state}${output}\n\nUse action "output" with id "${server.id}" to check it later and "stop" to end it.${note}`,
          isError: false,
        };
      }
      case 'list': {
        const servers = await fns.list();
        if (servers.length === 0) return { text: `No dev servers in this session.${note}`, isError: false };
        return { text: `Dev servers in this session:\n${servers.map(describe).join('\n')}${note}`, isError: false };
      }
      case 'output': {
        const servers = await fns.list();
        const server = pick(servers, request);
        if (!server) return { text: noMatch(servers, request), isError: true };
        const output = await fns.output(server.id, { maxLines: lines });
        if (!output) return { text: `Dev server ${server.id} is gone.`, isError: true };
        const cut = output.truncated ? ` (last ${output.lineCount} lines)` : '';
        return { text: `"${server.name}" (${server.id}) · ${status(output.server)}${cut}:\n${fence(output.text)}`, isError: false };
      }
      case 'stop': {
        const servers = await fns.list();
        const server = pick(servers, request);
        if (!server) return { text: noMatch(servers, request), isError: true };
        if (!server.running) return { text: `"${server.name}" (${server.id}) is not running (${status(server)}).`, isError: false };
        const stopped = await fns.stop(server.id);
        return { text: `Stopped "${server.name}" (${server.id})${stopped && !wasStopped(stopped.exitCode) ? ` · ${status(stopped)}` : ''}.`, isError: false };
      }
    }
  } catch (error) {
    return { text: `dev_server ${request.action} failed: ${error instanceof Error ? error.message : String(error)}`, isError: true };
  }
}

function noMatch(servers: DevServerInfo[], request: DevServerToolRequest): string {
  const what = request.id ? `id "${request.id}"` : request.command ? `command "${request.command}"` : 'no id or command (and not exactly one is running)';
  const known = servers.length > 0 ? `\n${servers.map(describe).join('\n')}` : ' There are none in this session.';
  return `No dev server matches ${what}. Pass "id" from action "list".${known}`;
}
