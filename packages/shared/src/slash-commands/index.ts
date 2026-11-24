/**
 * Built-in `/` commands that are not plugins, skills or agents (E8-6).
 *
 * The composer's `/` menu lists, besides permission modes, `/compact` and
 * recent folders:
 *
 * - custom agents as `/agent-id` (custom-agents; switches the session's agent),
 * - plugin commands as `/plugin:command` and skills as `/skill-name`
 *   (plugins/invocations.ts),
 * - steering files as `/steering-name`: the file is added to the turn, like a
 *   `#name` reference,
 * - sub-agent commands (Kiro's `/context-gatherer`, `/general-task-execution`):
 *   the request is handed to a sub-agent.
 *
 * When a message names more than one, the order is: workflow run, agent,
 * plugin command or skill, steering file, sub-agent command.
 *
 * Prompt commands (`/init`, `/review`, `/security-review`, `/create-skill`, MSH-08) are sent like
 * a message; the server builds their prompt (prompt-commands.ts).
 *
 * Editor commands (`/btw`, `/context`, `/memory`, `/goal`, `/batch`, `/import`, `/spec`,
 * `/migrate-to-skills`, MSH-09) are caught in the composer before send: editor-commands.ts.
 *
 * Pure data and helpers: safe to import in the renderer.
 */

export * from './editor-commands.ts';
export * from './prompt-commands.ts';
export * from './computer-use-command.ts';
export * from './mcp-prompts.ts';
import { isCommandNameSteeringCannotTake } from './editor-commands.ts';
import { isPromptCommandId, type PromptCommandId } from './prompt-commands.ts';

export interface SubagentCommand {
  /** Text after the slash. */
  id: string;
  /** English display name (the renderer shows `slash.subagent.<id>.name`). */
  name: string;
  /** English description (`slash.subagent.<id>.description`). */
  description: string;
  /** The Claude backend's sub-agent type for the Agent tool. */
  subagentType: 'Explore' | 'general-purpose';
  /** Whether the sub-agent may change files. */
  readOnly: boolean;
}

export const SUBAGENT_COMMANDS: readonly SubagentCommand[] = [
  {
    id: 'context-gatherer',
    name: 'Context gatherer',
    description: 'A read-only sub-agent explores the project and reports the files and code that matter for your request.',
    subagentType: 'Explore',
    readOnly: true,
  },
  {
    id: 'general-task-execution',
    name: 'General task execution',
    description: 'A general-purpose sub-agent carries out the task in its own context and reports back.',
    subagentType: 'general-purpose',
    readOnly: false,
  },
];

/** `/name rest`: the command name (with an optional `plugin:` part) and the text after it. */
export function parseSlashCommandText(text: string): { name: string; args: string } | null {
  const match = /^\/([a-z0-9][\w.-]*(?::[\w.-]+)?)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match) return null;
  return { name: match[1]!, args: (match[2] ?? '').trim() };
}

export function getSubagentCommand(id: string): SubagentCommand | undefined {
  return SUBAGENT_COMMANDS.find(command => command.id === id);
}

/** The prompt a sub-agent command gives the agent. */
export function buildSubagentCommandPrompt(command: SubagentCommand, args: string): string {
  const request = args || (command.readOnly
    ? 'What the conversation so far is about.'
    : 'None was given: ask the user what the sub-agent should do.');
  const lines = command.readOnly
    ? [
        `<subagent_command name="${command.id}" subagent_type="${command.subagentType}">`,
        `The user ran /${command.id}: gather the context for the request below with a sub-agent.`,
        `Delegate it to a read-only sub-agent (the Agent tool with subagent_type "${command.subagentType}", when you have that tool; otherwise explore yourself).`,
        'Find the files, symbols, configuration and docs that matter, read them, and report what is relevant and how it fits together, with file paths.',
        'Do not change any files.',
        '</subagent_command>',
        '',
        `Request: ${request}`,
      ]
    : [
        `<subagent_command name="${command.id}" subagent_type="${command.subagentType}">`,
        `The user ran /${command.id}: hand the task below to a sub-agent so it runs in its own context.`,
        `Delegate it to a general-purpose sub-agent (the Agent tool with subagent_type "${command.subagentType}", when you have that tool; otherwise carry it out yourself), then report its result briefly.`,
        '</subagent_command>',
        '',
        `Task: ${request}`,
      ];
  return lines.join('\n');
}

export type BuiltinSlashResolution =
  // The server builds a prompt command's message (it reads the project), so it has none here
  | { kind: 'prompt'; command: PromptCommandId; args: string; agentMessage?: undefined }
  | { kind: 'steering'; name: string; args: string; agentMessage: string }
  | { kind: 'subagent'; command: SubagentCommand; args: string; agentMessage: string };

/**
 * Resolve `/name args` to a prompt command (the server builds its message), a steering file
 * (`[steering:name] args`) or a sub-agent command. `steeringNames` are the names of the steering
 * files the session's project can use. Null when it is none of them.
 */
export function resolveBuiltinSlashCommand(text: string, steeringNames: readonly string[]): BuiltinSlashResolution | null {
  const parsed = parseSlashCommandText(text);
  if (!parsed || parsed.name.includes(':')) return null;
  const key = parsed.name.toLowerCase();
  if (isPromptCommandId(key)) return { kind: 'prompt', command: key, args: parsed.args };
  // A steering file named like an editor or prompt command (`/btw`, `/review`…) never replaces it
  const steering = isCommandNameSteeringCannotTake(key) ? undefined : steeringNames.find(name => name.toLowerCase() === key);
  if (steering) {
    return {
      kind: 'steering',
      name: steering,
      args: parsed.args,
      agentMessage: parsed.args
        ? `[steering:${steering}] ${parsed.args}`
        : `[steering:${steering}] The user added the "${steering}" steering file to the conversation. Acknowledge it in one line and follow it from now on.`,
    };
  }
  const command = getSubagentCommand(key);
  if (command) {
    return { kind: 'subagent', command, args: parsed.args, agentMessage: buildSubagentCommandPrompt(command, parsed.args) };
  }
  return null;
}
