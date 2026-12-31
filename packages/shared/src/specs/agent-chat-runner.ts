/**
 * SAG-09 step 3: what platform-api sends a project's agent runner for one Ask the agent turn, and what the runner
 * pushes back. The runner's side is `packages/server-core/src/handlers/rpc/spec-agent-chat.ts`; platform-api's is
 * `apps/platform-api/src/specs/agent-chat/turns.ts`.
 *
 * - `specs:agentChatSend(workspaceId, SpecAgentChatRequest)` → `SpecAgentChatStart` once the turn runs. The runner
 *   keeps a chat's session for `idleMs` after its last turn (30 minutes): a follow-up then gets `followUp` (the
 *   question alone) in the same session; otherwise a new session gets `prompt` (instructions, the earlier
 *   conversation and the question). Both are built by platform-api (`agent-chat-prompt.ts`), never by the runner.
 * - With `mcp`, the runner first checks that `mcp.url` answers with the token (an MCP `initialize`); when it does not
 *   (the egress host is blocked, `/mcp` is down or turned off), or without `mcp` (OPS-16's `specs.mcp` is off), the turn
 *   runs with no source and `promptWithoutTools` (the documents inline, and the note that the tools were not reachable),
 *   and its events say `toolsUnreachable`.
 * - `specs:agentChatCancel(workspaceId, chatId, messageId?)` → `SpecAgentChatStopped`: with the answer's id only that
 *   answer's turn, and with what the turn used (RPO-7.2: a long recovery run counts the cost of a stopped answer too).
 * - AGT-9: `specs:agentChatSteer(workspaceId, SpecAgentChatSteer)` → `{ steered }`: a message the person sent while the
 *   answer `messageId` streams, given to that turn's session (the engine's `steer`: delivered into the running turn,
 *   or, when the turn cannot take it now, read in the same session right after, within the same answer). `steered` is
 *   false when this runner runs no turn for that answer, or the turn is ending; the platform then keeps it waiting.
 * - The push `specs:agentChatEvent(workspaceId, SpecAgentChatEvent)` goes to the connection that asked only: `delta`
 *   (text to append, at most every 100 ms), `rewind` (the answer so far, when a request to the model was cut off and is
 *   sent again: it takes the place of all text before) and `usage` (what the turn used so far, when its cost grew: it is
 *   what counts when the runner is gone before the end, #1229), then one `done` (the whole final answer) or `error`. A receiver
 *   leaves out a kind it does not know.
 * - LIV-1: beside them `step` (something the agent does with a tool starts, and later ends) and `todo` (its whole to-do list,
 *   whenever that changed), at once and not with the text (`agent-chat-steps.ts`).
 * - LIV-3: with `helpers` the agent may give parts of its work to helpers that only read (`agent-helpers.ts`): `helper` says
 *   what each one is doing, and a step of one carries its id. `specs:agentChatHelperStop(workspaceId, { chatId, messageId,
 *   helperId })` → `{ stopped }` ends one of them. A runner from before this refuses the field, and is then asked without it
 *   (`isOlderThanHelpers`).
 * - TIM-1: with `part` the turn is one of several of the same answer. It does not end with words about what it did not get to:
 *   shortly before its time or money is over it ends after the tool call that goes on (`done` with `partOver`), so that the call
 *   is not lost, and the next part begins where it stopped. Its events carry the number, so that none is taken for a later part's.
 *   A runner from before this refuses the field, and is then asked without it (`isOlderThanParts`).
 *
 * Pure, browser-safe. Tokens and texts are never logged by either side.
 */
import { isAzureFullName } from '../threads/azure-devops.ts';
import { isBitbucketFullName } from '../threads/bitbucket.ts';
import { specAgentChatStepOf, specAgentChatTodoOf, type SpecAgentChatStep, type SpecAgentChatTodo } from './agent-chat-steps.ts';
import { checkSpecAgentChatHelpers, specAgentChatHelperOf, type SpecAgentChatHelper, type SpecAgentChatHelpers } from './agent-helpers.ts';
import type { QuotedCodeDifference } from './quoted-code.ts';

/** A turn stops at this cost (US dollars) at the most. */
export const SPEC_AGENT_CHAT_MAX_COST_USD_LIMIT = 100;
export const SPEC_AGENT_CHAT_TIMEOUT_MS_MIN = 1_000;
export const SPEC_AGENT_CHAT_TIMEOUT_MS_MAX = 3_600_000;
/** The longest prompt the runner accepts (characters): the instructions, 120,000 characters of documents and 50,000 of history fit. */
export const SPEC_AGENT_CHAT_PROMPT_MAX_CHARS = 400_000;
/** A session is kept this long after its last turn by default (SAG-09 step 3). */
export const SPEC_AGENT_CHAT_IDLE_MS = 30 * 60_000;
export const SPEC_AGENT_CHAT_IDLE_MS_MIN = 1_000;
/** The longest final answer the runner sends back (characters); the platform keeps 20,000. */
export const SPEC_AGENT_CHAT_REPLY_MAX_CHARS = 100_000;
/** Repositories a turn reports the commit of (PLT-07's limit of an agent workspace). */
export const SPEC_AGENT_CHAT_REPOSITORIES_MAX = 5;

export interface SpecAgentChatRequest {
  chatId: string;
  /** The agent's answer this turn fills. */
  messageId: string;
  /** A new session's message, with the tools reachable. */
  prompt: string;
  /** A new session's message without the tools: the documents inline and the note that the tools were not reachable. */
  promptWithoutTools: string;
  /** The question alone, for a session that still holds the chat. */
  followUp: string;
  /** The Specs MCP server and the asking person's short-lived `specs:read` token; absent when the tools are off. */
  mcp?: { url: string; token: string };
  maxCostUsd: number;
  timeoutMs: number;
  /** The checkouts folder the agent may read (Explore mode); absent when the project has no repository. */
  workingDirectory?: string;
  /**
   * The full names of the repositories under `workingDirectory` whose commit the answer's code links use: `owner/name`,
   * or a GitLab project's path through its groups (`group/sub/name`).
   */
  repositories?: string[];
  /**
   * RPO-7.2: all that this turn may read (an answer that works on one area of a long recovery run): these places of one
   * repository, as `RecoveryPath` writes them (`/`, `src/billing/`, `src/*`, `src/main.ts`). No places: no file at all.
   * Such a turn has the file and search tools, the code graph's and its MCP source, and nothing that reaches further (a
   * terminal, the web). Absent: whatever is in the checkouts folder.
   */
  reads?: SpecAgentChatReads;
  llmConnection?: string;
  model?: string;
  /** How long the session is kept after this turn (tests pass a short one). */
  idleMs?: number;
  /** SRC-15: the session that still holds the chat is not used again: it read a file that its model may not have any more. */
  fresh?: true;
  /** LIV-3: the agent may have helpers. Only beside `mcp`, and never with `reads`. */
  helpers?: SpecAgentChatHelpers;
  /** TIM-1: which part of a longer answer this turn is, from 1. Never with `reads`. */
  part?: number;
}

/** TIM-1: more parts than an answer can have. */
export const SPEC_AGENT_CHAT_PARTS_MAX = 1_000;
/** TIM-1: whether a runner refused a request or new limits because it does not know `part` yet. */
export const isOlderThanParts = (message: string): boolean => /unknown field: part\b/.test(message);

/** LIV-3: whether a runner refused a request because it does not know its `helpers` yet: it is sent again without. */
export const isOlderThanHelpers = (message: string): boolean => /unknown field: helpers\b/.test(message);

export interface SpecAgentChatReads {
  repository?: string;
  places: string[];
}

/**
 * What the runner refuses a turn with whose `reads.repository` it does not have (its clone failed), before the model is
 * asked anything: whoever sent the turn tells this refusal from any other by it.
 */
export const SPEC_AGENT_CHAT_CODE_MISSING = 'The code of the repository that the turn reads is not on this runner.';
/**
 * The same while its first clone still goes on: whoever sent the turn sends it again. It begins as the other one, so that a
 * platform from before this one takes it for that.
 */
export const SPEC_AGENT_CHAT_CODE_COMING = `${SPEC_AGENT_CHAT_CODE_MISSING} It is still being fetched.`;

/**
 * The machine has no memory for one more turn beside those that work: whoever sent the turn sends it again. It holds the
 * words that a platform from before this one tries again for a while.
 */
export const SPEC_AGENT_CHAT_NO_ROOM = 'The turns that work now take the memory of this runner. As if a turn of this chat is still running: send it again.';

/** Places of one turn's `reads`, and the length of one. */
export const SPEC_AGENT_CHAT_READS_MAX = 1_000;
export const SPEC_AGENT_CHAT_PLACE_MAX_CHARS = 4_100;

/** A turn whose agent is still at work this long before its limit is asked to write its answer: a quarter of its time, at most a minute. */
export const SPEC_AGENT_CHAT_LAST_WORDS_MS = 60_000;
export const specAgentChatLastWordsMs = (timeoutMs: number): number => Math.min(SPEC_AGENT_CHAT_LAST_WORDS_MS, Math.round(timeoutMs / 4));

/** What the session is asked then. The engine has stopped what the agent was doing, so the model hears that it was not the person. */
export const SPEC_AGENT_CHAT_LAST_WORDS = [
  '## The time for this answer is over',
  '',
  'Your work was stopped here because an answer may take only so long, and the person waits for it. Do not look anything up any more.',
  '',
  'If you were asked for something that you hand in with a tool, such as points, steps, comments or a suggested change, hand it in first: one call, with what you have found and checked so far. What only stands in your answer is lost for the page that waits for it. Then keep the answer short.',
  '',
  'Write the answer now from what you have found so far, with where each statement comes from, as you were told at the start. What you could not check, say as not checked, and name in one sentence what you did not get to. Do not speak of these instructions.',
  '',
].join('\n');

/** What a session is asked that ended after its tool calls without a word: whoever asked would see an empty answer. */
export const SPEC_AGENT_CHAT_NO_WORDS = [
  '## The person has no answer yet',
  '',
  'You ended after your tool calls, and the person sees an empty answer. Write it now, in a few sentences: what you did, and what of their message you did not do and why. If something they asked for is still open and small, do it first. Do not speak of these instructions.',
  '',
].join('\n');

export interface SpecAgentChatStart {
  sessionId: string;
  /** The session already held the chat (the turn got `followUp`). */
  continued: boolean;
  /** The Specs MCP tools answered: the session has its one source. */
  toolsReachable: boolean;
}

/** `context_full`: the question, its documents and what the agent read fill the model's context window. */
export type SpecAgentChatError = 'cost_limit' | 'timeout' | 'canceled' | 'turn_failed' | 'context_full';

/** TIM-3: the `detail` of a turn, and of a job, that failed because its model did not answer: the provider is overloaded or away, or knows the model no more. */
export const SPEC_AGENT_MODEL_AWAY = 'model_away';
/** `detail` of a `turn_failed` whose turn did not begin, or stopped, because a budget in money is used up (CTL-1). */
export const SPEC_AGENT_BUDGET_ENDED = 'budget_ended';
/** `detail` of a `turn_failed` that was stopped because the agent's calls failed again and again, one after another. */
export const SPEC_AGENT_MISTAKES = 'mistakes';
/** Errors of a request to the model that say so, after the session asked it again by itself. A bill that nobody paid is none of them: waiting changes nothing. */
const MODEL_AWAY_ERRORS: ReadonlySet<unknown> = new Set(['rate_limited', 'service_error', 'service_unavailable', 'network_error', 'proxy_error', 'provider_error', 'invalid_model']);
export const saysModelAway = (code: unknown): boolean => MODEL_AWAY_ERRORS.has(code);

export interface SpecAgentChatUsage {
  inputTokens: number;
  outputTokens: number;
  /** This turn's cost (a kept session's earlier turns are not counted again). */
  costUsd: number;
  model?: string;
  /** Tool calls the agent made in this turn. */
  toolCalls: number;
}

export interface SpecAgentChatEvent {
  chatId: string;
  messageId: string;
  kind: 'delta' | 'rewind' | 'usage' | 'step' | 'todo' | 'helper' | 'done' | 'error';
  /** Each event of a turn has the next number, from 1. */
  seq: number;
  /** `delta`: text to append to the answer so far. `rewind`: the whole answer so far. `done`: the whole final answer. */
  text?: string;
  /** `error`: why the turn ended. */
  error?: SpecAgentChatError;
  /** `error`: a short code, never text from the model or a document. */
  detail?: string;
  /** The part of a longer answer that the turn is (TIM-1). */
  part?: number;
  /** `done`: the part ended because its time or money was nearly over, and not because the agent was done (TIM-1). */
  partOver?: true;
  /** `done` and `error`; `usage`: what the turn used so far. */
  usage?: SpecAgentChatUsage;
  /** `done` and `error`: the turn ran without the Specs tools. */
  toolsUnreachable?: boolean;
  /** `done`: the commit each repository of the request was at (`owner/name` → 40 hex), when it could be read. */
  commits?: Record<string, string>;
  /** `done`: the code blocks that quote a file with lines it does not have (`quoted-code.ts`), by the marker of the file's link. */
  quotes?: QuotedCodeDifference[];
  /** `step` (LIV-1): a step that starts or ends. */
  step?: SpecAgentChatStep;
  /** `todo` (LIV-1): the agent's whole to-do list as it is now. */
  todo?: SpecAgentChatTodo;
  /** `helper` (LIV-3): one of the agent's helpers as it is now. */
  helper?: SpecAgentChatHelper;
}

/** AGT-9: the longest steer message (the person's 4,000 characters and the words platform-api puts around them). */
export const SPEC_AGENT_CHAT_STEER_MAX_CHARS = 10_000;

/** AGT-9: a message for the running turn of answer `messageId` (made by platform-api, `renderAgentChatSteer`). */
export interface SpecAgentChatSteer {
  chatId: string;
  messageId: string;
  text: string;
}

/**
 * #1346: a running turn may take longer and cost more: its agent took a skill that needs it (platform-api's
 * workflow-caps.ts), which the question had not chosen. Both count from the turn's start.
 */
export interface SpecAgentChatLimits {
  chatId: string;
  messageId: string;
  maxCostUsd: number;
  timeoutMs: number;
  /** TIM-1: from now on the turn is this part of a longer answer. */
  part?: number;
}

/** False: no turn of that answer runs here, or it is ending already. */
export interface SpecAgentChatLimitsSet {
  set: boolean;
}

export interface SpecAgentChatStopped {
  stopped: boolean;
  /** What the turn used: of the one that was stopped, or of the named answer when its turn had ended already. */
  usage?: SpecAgentChatUsage;
  /** TIM-1: the part of a longer answer that this was. */
  part?: number;
}

export interface SpecAgentChatSteered {
  steered: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A full name as the runner checks repositories out (cloud-runner's `PATH_NAME`): GitLab's groups nest up to 20 deep, a generic server may have one part. */
const PATH_REPOSITORY = /^[A-Za-z0-9_.-]{1,100}(?:\/[A-Za-z0-9_.-]{1,100}){0,21}$/;
/**
 * RPO-3.3: or `organisation/project/repository` of Azure DevOps, whose names hold spaces and letters of any script; RPO-4: or
 * `~name/repository`, a person's own at Bitbucket Data Center.
 */
const isRepository = (name: string): boolean => (PATH_REPOSITORY.test(name) && !name.split('/').some((p) => p === '.' || p === '..')) || isAzureFullName(name) || isBitbucketFullName(name);
const KNOWN = new Set(['chatId', 'messageId', 'prompt', 'promptWithoutTools', 'followUp', 'mcp', 'maxCostUsd', 'timeoutMs', 'workingDirectory', 'repositories', 'reads', 'llmConnection', 'model', 'idleMs', 'fresh', 'helpers', 'part']);

function text(v: unknown, name: string, max: number): string {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new TypeError(`${name} must be 1 to ${max.toLocaleString('en-US')} characters`);
  return v;
}

/** AGT-9: the steer after checking each field; throws a `TypeError` naming the first bad one (never its value). */
export function checkSpecAgentChatSteer(value: unknown): SpecAgentChatSteer {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('agent chat steer must be an object');
  const v = value as Record<string, unknown>;
  const extra = Object.keys(v).find((k) => k !== 'chatId' && k !== 'messageId' && k !== 'text');
  if (extra) throw new TypeError(`agent chat steer has an unknown field: ${extra.slice(0, 40)}`);
  if (typeof v.chatId !== 'string' || !UUID.test(v.chatId)) throw new TypeError('chatId must be a UUID');
  if (typeof v.messageId !== 'string' || !UUID.test(v.messageId)) throw new TypeError('messageId must be a UUID');
  return { chatId: v.chatId.toLowerCase(), messageId: v.messageId.toLowerCase(), text: text(v.text, 'text', SPEC_AGENT_CHAT_STEER_MAX_CHARS) };
}

/** Checks the new limits of a running turn: the same bounds as a request's. */
export function checkSpecAgentChatLimits(value: unknown): SpecAgentChatLimits {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('agent chat limits must be an object');
  const v = value as Record<string, unknown>;
  const extra = Object.keys(v).find((k) => k !== 'chatId' && k !== 'messageId' && k !== 'maxCostUsd' && k !== 'timeoutMs' && k !== 'part');
  if (extra) throw new TypeError(`agent chat limits have an unknown field: ${extra.slice(0, 40)}`);
  if (typeof v.chatId !== 'string' || !UUID.test(v.chatId)) throw new TypeError('chatId must be a UUID');
  if (typeof v.messageId !== 'string' || !UUID.test(v.messageId)) throw new TypeError('messageId must be a UUID');
  return { chatId: v.chatId.toLowerCase(), messageId: v.messageId.toLowerCase(), ...checkLimits(v), ...checkPart(v) };
}

function checkPart(v: Record<string, unknown>): Pick<SpecAgentChatRequest, 'part'> {
  if (v.part === undefined) return {};
  if (typeof v.part !== 'number' || !Number.isInteger(v.part) || v.part < 1 || v.part > SPEC_AGENT_CHAT_PARTS_MAX) throw new TypeError('part must be a whole number from 1 to 1,000');
  return { part: v.part };
}

/** A place inside a repository: never one that leads out of it. */
const placeProblem = (p: unknown): boolean =>
  typeof p !== 'string' || !p || p.length > SPEC_AGENT_CHAT_PLACE_MAX_CHARS || p.includes('\0') || (p !== '/' && p.startsWith('/')) || p.split('/').some((part) => part === '..' || part === '.');

function checkReads(value: unknown, repositories: readonly string[]): SpecAgentChatReads {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new TypeError('reads must be an object');
  const extra = Object.keys(v).find((k) => k !== 'repository' && k !== 'places');
  if (extra) throw new TypeError(`reads has an unknown field: ${extra.slice(0, 40)}`);
  if (!Array.isArray(v.places) || v.places.length > SPEC_AGENT_CHAT_READS_MAX || v.places.some(placeProblem)) throw new TypeError(`reads.places must be a list of at most ${SPEC_AGENT_CHAT_READS_MAX} places of a repository`);
  if (v.repository !== undefined && !repositories.includes(v.repository as string)) throw new TypeError('reads.repository must be one of repositories');
  if (v.repository === undefined && v.places.length > 0) throw new TypeError('reads.places need a repository');
  return { ...(v.repository !== undefined ? { repository: v.repository as string } : {}), places: v.places as string[] };
}

/** What a turn may cost and take. */
function checkLimits(v: Record<string, unknown>): Pick<SpecAgentChatRequest, 'maxCostUsd' | 'timeoutMs'> {
  if (typeof v.maxCostUsd !== 'number' || !Number.isFinite(v.maxCostUsd) || v.maxCostUsd <= 0 || v.maxCostUsd > SPEC_AGENT_CHAT_MAX_COST_USD_LIMIT) {
    throw new TypeError('maxCostUsd must be above 0 and at most 100');
  }
  if (typeof v.timeoutMs !== 'number' || !Number.isInteger(v.timeoutMs) || v.timeoutMs < SPEC_AGENT_CHAT_TIMEOUT_MS_MIN || v.timeoutMs > SPEC_AGENT_CHAT_TIMEOUT_MS_MAX) {
    throw new TypeError('timeoutMs must be a whole number from 1,000 to 3,600,000');
  }
  return { maxCostUsd: v.maxCostUsd, timeoutMs: v.timeoutMs };
}

/** The request after checking each field; throws a `TypeError` naming the first bad one (never its value). */
export function checkSpecAgentChatRequest(value: unknown): SpecAgentChatRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('agent chat request must be an object');
  const v = value as Record<string, unknown>;
  const extra = Object.keys(v).find((k) => !KNOWN.has(k));
  if (extra) throw new TypeError(`agent chat request has an unknown field: ${extra.slice(0, 40)}`);
  if (typeof v.chatId !== 'string' || !UUID.test(v.chatId)) throw new TypeError('chatId must be a UUID');
  if (typeof v.messageId !== 'string' || !UUID.test(v.messageId)) throw new TypeError('messageId must be a UUID');
  const prompt = text(v.prompt, 'prompt', SPEC_AGENT_CHAT_PROMPT_MAX_CHARS);
  const promptWithoutTools = text(v.promptWithoutTools, 'promptWithoutTools', SPEC_AGENT_CHAT_PROMPT_MAX_CHARS);
  const followUp = text(v.followUp, 'followUp', SPEC_AGENT_CHAT_PROMPT_MAX_CHARS);
  let mcp: SpecAgentChatRequest['mcp'];
  if (v.mcp !== undefined) {
    const m = v.mcp as Record<string, unknown> | null;
    if (!m || typeof m !== 'object' || Array.isArray(m)) throw new TypeError('mcp must be an object');
    const extraKey = Object.keys(m).find((k) => k !== 'url' && k !== 'token');
    if (extraKey) throw new TypeError(`mcp has an unknown field: ${extraKey.slice(0, 40)}`);
    let url: URL;
    try {
      url = new URL(String(m.url));
    } catch {
      throw new TypeError('mcp.url must be an http(s) address');
    }
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || String(m.url).length > 2048) throw new TypeError('mcp.url must be an http(s) address');
    if (typeof m.token !== 'string' || !/^[\x21-\x7e]{16,512}$/.test(m.token)) throw new TypeError('mcp.token must be a token');
    mcp = { url: String(m.url), token: m.token };
  }
  const limits = checkLimits(v);
  if (v.workingDirectory !== undefined && (typeof v.workingDirectory !== 'string' || !v.workingDirectory.startsWith('/') || v.workingDirectory.length > 1000 || v.workingDirectory.includes('\0'))) {
    throw new TypeError('workingDirectory must be an absolute path');
  }
  let repositories: string[] | undefined;
  if (v.repositories !== undefined) {
    if (!Array.isArray(v.repositories) || v.repositories.length > SPEC_AGENT_CHAT_REPOSITORIES_MAX) throw new TypeError(`repositories must be a list of at most ${SPEC_AGENT_CHAT_REPOSITORIES_MAX}`);
    repositories = v.repositories.map((r) => {
      if (typeof r !== 'string' || !isRepository(r)) throw new TypeError('repositories must be owner/name or a path such as group/sub/name');
      return r;
    });
    if (repositories.length > 0 && v.workingDirectory === undefined) throw new TypeError('repositories need a workingDirectory');
  }
  const reads = v.reads === undefined ? undefined : checkReads(v.reads, repositories ?? []);
  for (const name of ['llmConnection', 'model'] as const) {
    const s = v[name];
    if (s !== undefined && (typeof s !== 'string' || !s || s.length > 200)) throw new TypeError(`${name} must be 1 to 200 characters`);
  }
  if (v.idleMs !== undefined && (typeof v.idleMs !== 'number' || !Number.isInteger(v.idleMs) || v.idleMs < SPEC_AGENT_CHAT_IDLE_MS_MIN || v.idleMs > SPEC_AGENT_CHAT_IDLE_MS)) {
    throw new TypeError('idleMs must be a whole number from 1,000 to 1,800,000');
  }
  if (v.fresh !== undefined && v.fresh !== true) throw new TypeError('fresh must be true');
  const helpers = v.helpers === undefined ? undefined : checkSpecAgentChatHelpers(v.helpers);
  if (helpers && !mcp) throw new TypeError('helpers need mcp');
  if (helpers && reads) throw new TypeError('helpers and reads do not go together');
  const part = checkPart(v);
  if (part.part !== undefined && reads) throw new TypeError('part and reads do not go together');
  return {
    chatId: v.chatId.toLowerCase(),
    messageId: v.messageId.toLowerCase(),
    prompt,
    promptWithoutTools,
    followUp,
    ...(mcp ? { mcp } : {}),
    ...limits,
    ...(v.workingDirectory !== undefined ? { workingDirectory: v.workingDirectory as string } : {}),
    ...(repositories ? { repositories } : {}),
    ...(reads ? { reads } : {}),
    ...(v.llmConnection !== undefined ? { llmConnection: v.llmConnection as string } : {}),
    ...(v.model !== undefined ? { model: v.model as string } : {}),
    ...(v.idleMs !== undefined ? { idleMs: v.idleMs as number } : {}),
    ...(v.fresh === true ? { fresh: true as const } : {}),
    ...(helpers ? { helpers } : {}),
    ...part,
  };
}

/** The value of a `specs:agentChatEvent` push: `(workspaceId, event)` from a runner, or the event itself; null when it is not one. */
export function specAgentChatEventOf(value: unknown): SpecAgentChatEvent | null {
  const v = Array.isArray(value) ? value[value.length - 1] : value;
  if (!v || typeof v !== 'object') return null;
  const e = v as Partial<SpecAgentChatEvent>;
  if (typeof e.chatId !== 'string' || typeof e.messageId !== 'string' || typeof e.seq !== 'number') return null;
  if (e.part !== undefined && typeof e.part !== 'number') return null;
  const ofPart = e.part === undefined ? {} : { part: e.part };
  if (e.kind === 'step' || e.kind === 'todo') {
    const base = { chatId: e.chatId, messageId: e.messageId, kind: e.kind, seq: e.seq, ...ofPart };
    const step = e.kind === 'step' ? specAgentChatStepOf(e.step) : null;
    const todo = e.kind === 'todo' ? specAgentChatTodoOf(e.todo) : null;
    return step ? { ...base, step } : todo ? { ...base, todo } : null;
  }
  if (e.kind === 'helper') {
    const helper = specAgentChatHelperOf(e.helper);
    return helper ? { chatId: e.chatId, messageId: e.messageId, kind: e.kind, seq: e.seq, ...ofPart, helper } : null;
  }
  if (e.kind !== 'delta' && e.kind !== 'rewind' && e.kind !== 'usage' && e.kind !== 'done' && e.kind !== 'error') return null;
  if (e.text !== undefined && typeof e.text !== 'string') return null;
  return e as SpecAgentChatEvent;
}

/**
 * The source a chat's session reads the Specs MCP server through, one per chat: the id's last 12 hex digits, its
 * random part (a UUIDv7 starts with its time, so two chats started in the same minute share their first 8).
 */
export function specAgentChatSourceSlug(chatId: string): string {
  if (!UUID.test(chatId)) throw new TypeError('chatId must be a UUID');
  return `specs-chat-${chatId.slice(-12).toLowerCase()}`;
}

/**
 * AGT-2: the write tools a chat's session may call, by their exact names: a suggestion, a comment thread on a document,
 * a comment in a work item's discussion, and the proposals of AGT-2.2 (a new document, work items, a rename, a move, a
 * delete) and TST-2's Draft test cases that the person applies in the chat, GRN-1.1's saved progress of a guided
 * workflow (it changes no document), TST-5's `file_bug` (an Unresolved bug from an execution of a test run, which
 * the team triages), REG-1's `propose_open_point` (a contradiction a person accepts and decides), DSI-4's `propose_terms` (terms a person agrees to in the project's settings), DBR-7's `propose_test_links` (which rules test cases check, which a person accepts), OLD-8's `propose_test_data` (made-up rows, which a person keeps), KNW-5's `propose_drawing` (a clickable design or slides, which a person keeps), PGE-7's `propose_summary` (one page for people who decide, which a person creates), SCP-5's `suggest_quality_targets` (suggestions with the person's answers), IMP-8's `suggest_measured_targets` (the same out of measured values), SCP-12's `record_topics` (which topics are missing; a person says what happens with each), SCP-1's `propose_demands` and `propose_demand_links` (demands of a tender and what answers them, which a person accepts), RPL-1's `propose_parity` (what stands for the features of an old system, which a person accepts on the parity page), SGN-4.2's `write_programme_week` (the page about a programme's week, which a person sends), RPL-6's `propose_difference_reasons` (why the two systems answer differently, which a person decides there), JSY-3's `read_ticket_file` (a file attached to a copied ticket becomes a knowledge file, as an upload of the person would) and FB-3's feedback triage (`triage_feedback`, `update_feedback_theme`, `merge_feedback_themes`).
 * Each only proposes, comments, keeps progress, reports or brings a source; a person decides. HND-01 answers them
 * only for a turn's token with `specs:write` (`specs.agent_writes` on); never `update_work_item_status`,
 * `link_pull_request` or `submit_feedback`.
 */
export const SPEC_AGENT_CHAT_WRITE_TOOLS: readonly string[] = [
  'suggest_spec_change',
  'comment_on_document',
  // DFT-2: code and documents that say different things, for a person to decide
  'report_difference',
  'add_comment',
  // AGT-2.2: proposals the person applies in the chat
  'propose_document',
  // DOC-7: how the specification is divided, which the person creates with one press
  'propose_structure',
  'propose_work_items',
  'propose_rename',
  'propose_move',
  'propose_delete',
  // TST-2: Draft test cases the person creates in the chat
  'propose_test_cases',
  // DBR-7: which rules test cases check, which wait for a person on the page of the tests
  'propose_test_links',
  // OLD-8: made-up rows for rules, a draft that the person keeps on the page Test data
  'propose_test_data',
  // KNW-5: a clickable design or slides, a draft that the person keeps on its page
  'propose_drawing',
  'propose_summary',
  // WI-2: phases and cancels of work items the person applies in the chat
  'propose_work_item_changes',
  // UX-1: a wireframe of a requirement, suggested as an embed the person accepts in the editor
  'propose_wireframe',
  // DSI-1: an API contract for a spec the person adds in the chat
  'propose_contract',
  // REG-1: two sources that contradict each other, which wait for a person on the page Open points
  'propose_open_point',
  // DSI-4: terms that wait for a person in the project's settings
  'propose_terms',
  // SCP-5: the person's quality targets as suggestions in a document
  'suggest_quality_targets',
  // SCP-10: what a copy for one variant says otherwise, as suggestions with marks in the common document
  'suggest_from_copy',
  // IMP-8: targets out of measured values, with the margins the person chose, as suggestions in a document
  'suggest_measured_targets',
  // SCP-12: which topics no document speaks of, on the project's page Topics
  'record_topics',
  // DPH-6: which cases of a page's requirements have an answer, beside what people said of them
  'record_requirement_cases',
  // SCP-1: what a tender asks for, and the requirements that answer it; both wait for a person
  'propose_demands',
  'propose_demand_links',
  // RPL-1: what stands for the features of an old system, on the parity page
  'propose_parity',
  // RPL-6: why both systems answer differently, beside the difference that waits for a decision
  'propose_difference_reasons',
  // RPL-5: the steps of a switch-over, on its page
  'propose_cutover',
  // JSY-3: a file attached to a copied ticket, into the project's knowledge files
  'read_ticket_file',
  // NXT-1: an agent looks what follows in other systems; every entry waits for a person on the page of the list
  'look_what_follows',
  // RPL-9: what has to be done to close the old system, on the parity page
  'propose_closing',
  // IMP-9: what an upgrade of SAP or Salesforce touches, on its page
  'check_platform_upgrade',
  // RPL-8: how products that become one differ, on their page
  'propose_merge',
  // SCP-6: questions for the roles that know, which a person sends
  'propose_question_sets',
  'propose_goal_links',
  // GRN-1.1: a guided workflow's saved progress (no document changes)
  'set_workflow_state',
  // TST-5: a bug from a test run's execution, for TST-4's test agent (the team triages it)
  'file_bug',
  // FB-3: feedback triage and theme grooming (a proposal in a chat; an automation's run waits for a person to confirm)
  'write_programme_week',
  // LRN-3: what an automation's next run has to know (its run, or a person who goes on with its chat)
  'note_for_next_run',
  // SOU-1: what people promised and no code does (an answer of a long recovery run alone)
  'note_only_on_paper',
  // LRN-4: what a night of Improve our skills found, and what it proposes for a person to decide
  'note_learning_patterns',
  'propose_improvement',
  'triage_feedback',
  'update_feedback_theme',
  'merge_feedback_themes',
];

/**
 * The read tools of the Specs MCP server as `permissions.json` `allowedMcpPatterns` (scoped by the app to
 * `mcp__<slug>__`): `whoami` (refused, it answered "MCP write operations are blocked", and the agent took that for all
 * writes and made none) and the tools whose name starts with a read verb (`view_` since KB-1's `view_knowledge_image`). KB-1.2's
 * Draft and Refine jobs get these alone: a job only proposes its document as suggestions the person reviews. JSY-3's
 * `read_ticket_file` starts with one and writes a knowledge file, so it is left out here; a chat has it by its name.
 */
export const SPEC_AGENT_READ_TOOL_PATTERNS: readonly string[] = [
  '(?<=__)list_[a-z_]+$',
  '(?<=__)get_[a-z_]+$',
  '(?<=__)read_(?!ticket_file$)[a-z_]+$',
  '(?<=__)search_[a-z_]+$',
  '(?<=__)view_[a-z_]+$',
  '(?<=__)whoami$',
];

/**
 * The write tools whose names start with a read verb. The app's own default permissions let Explore mode call every
 * tool named like a read, whatever the patterns above say, so a job's source blocks these by name (`blockedTools`).
 */
export const SPEC_AGENT_WRITE_TOOLS_NAMED_LIKE_READS: readonly string[] = ['read_ticket_file'];

/**
 * GRN-2: the tool that shows the person a Questions card. The runner ends the turn once a call of the main agent
 * succeeded (the answer is the text written before it); the person's answers come as the next message.
 */
export const SPEC_AGENT_CHAT_ASK_TOOL = 'ask_questions';

/**
 * True for the chat's `ask_questions` as the session names it: `mcp__<slug>__ask_questions` of the chat's own Specs
 * source (`slug`; null: the session has none). Never the app's own `mcp__session__ask_questions`, which the chat's
 * session is not offered (it would wait for nobody).
 */
export function isSpecAgentChatAskTool(toolName: unknown, slug: string | null): boolean {
  return slug !== null && toolName === `mcp__${slug}__${SPEC_AGENT_CHAT_ASK_TOOL}`;
}

/**
 * IMP-10: the tool that takes a security weakness to the project's security contacts. It changes nothing the project
 * sees, so every chat turn may call it, one that only reads too.
 */
export const SPEC_AGENT_CHAT_REPORT_TOOL = 'report_security_finding';

/** RPO-5.1: the tool that opens a connected repository which is not in the working folder yet. It changes nothing of the project. */
export const SPEC_AGENT_CHAT_OPEN_TOOL = 'open_repository';

/** RPO-10: the tools that open and compare the code of the project's releases. They change nothing either. */
export const SPEC_AGENT_CHAT_RELEASE_TOOLS = ['open_code_release', 'compare_code_releases'] as const;

/** The tools with which Studio's assistant puts files into its draft (STU-3) and systems on a card (CNX-12). Its other tools read, and no answer of Specs has any of them. */
export const STUDIO_ASSISTANT_PROPOSE_TOOLS = ['propose_package_change', 'propose_systems'] as const;

/**
 * The MCP tools a chat's session may call, as `permissions.json` `allowedMcpPatterns` of its source (scoped by the
 * app to `mcp__<slug>__`): the read tools (`SPEC_AGENT_READ_TOOL_PATTERNS`), the write and proposal tools of AGT-2 and
 * GRN-2's `ask_questions`, IMP-10's `report_security_finding` and RPO-5.1's `open_repository` by exact name. HND-01's tool list for the client `nexgile-specs-agent` and the token's scopes
 * refuse the rest anyway.
 */
export const SPEC_AGENT_CHAT_TOOL_PATTERNS: readonly string[] = [
  ...SPEC_AGENT_READ_TOOL_PATTERNS,
  ...SPEC_AGENT_CHAT_WRITE_TOOLS.map((name) => `(?<=__)${name}$`),
  `(?<=__)${SPEC_AGENT_CHAT_ASK_TOOL}$`,
  `(?<=__)${SPEC_AGENT_CHAT_REPORT_TOOL}$`,
  `(?<=__)${SPEC_AGENT_CHAT_OPEN_TOOL}$`,
  ...SPEC_AGENT_CHAT_RELEASE_TOOLS.map((name) => `(?<=__)${name}$`),
  ...STUDIO_ASSISTANT_PROPOSE_TOOLS.map((name) => `(?<=__)${name}$`),
];
