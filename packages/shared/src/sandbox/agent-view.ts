/**
 * What the agent's own program sees of a cloud workspace (#2305). Its commands run in the sandbox; the program itself does not, and its file tools open what they
 * were asked about a moment before (`agent/core/cloud-path-guard.ts`). A command that puts a link in the place of the file in that moment would get it read, or
 * written: what somebody else keeps for their own commands, another chat's tokens, the profiles of the browser. So the program starts through `agent-view`
 * (`apps/cloud-runner/bin/agent-view`), where the folders of the runner are empty but for the part of this chat.
 *
 * - The Claude program starts that way as a whole: its file tools are in it.
 * - The program for all other models reads what the runner knows, to hide the values of secrets. Its file tools go by the file that they have open
 *   (`agent/core/project-files.ts`), and what it starts to search goes through `agent-view`.
 *
 * The runner sets it at its start; on a person's own computer there is none.
 */
import { delimiter, posix } from 'node:path';
import { AGENT_SEARCH_ENV } from './command-env.ts';

export interface AgentView {
  /** `agent-view`. */
  program: string;
  /** The folder with the programs that search, each of which goes through it. */
  search: string;
  /** What is hidden from every agent, a folder before what is in it. */
  hidden: readonly string[];
  /** The folders right in those that it sees all the same. Those of this chat are there when this answers, and stay the same ones as long as the chat. */
  shown(sessionId: string): string[];
  /** Folders in which no agent's program changes anything. */
  fixed: readonly string[];
}

const HIDDEN_ENV = 'NEXGILE_VIEW_HIDDEN';
const SHOWN_ENV = 'NEXGILE_VIEW_SHOWN';
/** What no command gets: it is for the agent's own program. */
export const AGENT_VIEW_ENV: readonly string[] = [HIDDEN_ENV, SHOWN_ENV, AGENT_SEARCH_ENV];

let view: AgentView | null = null;

export function setAgentView(next: AgentView | null): void {
  view = next;
}

const listed = (folders: readonly string[]): string => folders.join(':');
const hides = (of: AgentView, sessionId: string): Record<string, string> => ({ [HIDDEN_ENV]: listed(of.hidden), [SHOWN_ENV]: listed(of.shown(sessionId)) });

/** How a program of the agent starts, for a caller that names the program and its variables; null: as it is. Without a name nothing could be put in front of it. */
export function throughAgentView(program: string | undefined, sessionId: string): { program: string; env: Record<string, string> } | null {
  if (view && !program) throw new Error('The agent\'s program was not found in this workspace.');
  return view && program ? {
    program: view.program,
    env: { ...hides(view, sessionId), NEXGILE_VIEW_FIXED: listed(view.fixed), NEXGILE_VIEW_PROGRAM: program },
  } : null;
}

/** What a program that goes on cannot see another way: a folder that was made since it began. */
export const agentViewKey = (env: Record<string, string | undefined> | undefined): string => env?.[SHOWN_ENV] ?? '';

/** A program that searches, which goes through the view; undefined: there is none. */
export const agentSearch = (name: string): string | undefined => view ? posix.join(view.search, name) : undefined;

/** What the program for all other models gets, so that its searches go through the view. `path`: its PATH so far. */
export function searchesThroughAgentView(sessionId: string, path: string | undefined): Record<string, string> {
  return view ? { ...hides(view, sessionId), [AGENT_SEARCH_ENV]: view.search, PATH: [view.search, ...(path ? [path] : [])].join(delimiter) } : {};
}
