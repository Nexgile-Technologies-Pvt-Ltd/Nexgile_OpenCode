/**
 * What auto mode's reviewer is shown, and what it is never shown.
 *
 * Ported from the Nexgile Coding Agent (`src/core/auto-mode/transcript.ts`)
 * with its caps, rendering, notes and escaping unchanged. The source read the
 * person's words and the earlier tool calls out of its own message history;
 * here the caller hands them over already separated (`ReviewInput`), so the
 * rules about what counts as the person's words are the caller's to keep:
 *
 * - the words the user typed, and nothing that rode along with them: no
 *   environment details, no mention's expansion, no tool result, and no
 *   message the app sent in the user's place;
 * - in a delegated task, the instruction it started with as an agent's
 *   (`agent_instruction`), and the request the person typed (`rootRequest`)
 *   to judge against;
 * - the names and inputs of earlier tool calls, never their results, and none
 *   of the agent's prose or reasoning.
 *
 * What this module does itself, as the source did:
 *
 * - each turn becomes an element of its own whose `from` says who wrote it, so
 *   no text inside a turn can pass for another turn or another speaker
 *   (`defang`);
 * - the action under review is a typed object inside a defanged envelope,
 *   with a file edit's change as the lines it removes and adds;
 * - a few facts the user controls: OS and shell, whether commands are
 *   sandboxed, the repository's remotes when the task began, and the user's
 *   own notes on trusted infrastructure.
 *
 * Every part is capped, so a check costs the same in a long task as in a short
 * one. The action itself is never cut: one too large to show whole is not
 * reviewed at all (`buildReviewInput` returns `undefined`).
 */

/** User text, newest first; the opening request is always kept. */
export const AUTO_MODE_USER_TEXT_MAX_CHARS = 12_000;
/** Any one user turn, and the root request of a delegated child. */
export const AUTO_MODE_TURN_MAX_CHARS = 4_000;
/** One earlier tool call: its name and its input. */
export const AUTO_MODE_TOOL_CALL_MAX_CHARS = 1_000;
/** The newest earlier tool calls kept. */
export const AUTO_MODE_TOOL_CALLS_MAX = 40;
/**
 * The action under review, as serialized; for a command, the command itself.
 * Larger than this, it is not reviewed at all.
 */
export const AUTO_MODE_ACTION_MAX_CHARS = 8_000;
/**
 * A command's action as serialized: a command of `AUTO_MODE_ACTION_MAX_CHARS`
 * made only of characters JSON writes in two (quotes, backslashes), and the
 * fields beside it. A command whose escaping takes more (control characters,
 * written in six) waits for a person.
 */
const AUTO_MODE_COMMAND_ACTION_MAX_CHARS = 2 * AUTO_MODE_ACTION_MAX_CHARS + 2_000;
/**
 * A file edit's change, within the action. A longer one is not reviewed at
 * all: a person decides it (`buildReviewInput`).
 */
export const AUTO_MODE_CHANGE_MAX_CHARS = 4_000;

/** Who wrote a turn, as the `from` of its `<turn>` element tells the reviewer. */
export const TURN_FROM = {
  /** The person, in this task. */
  user: 'user',
  /** The person, in the task the delegation started from: what a delegated task is judged against. */
  rootUser: 'root_user',
  /** The instruction a delegated task started with: written by another agent or by automation, never the person. */
  parentAgent: 'parent_agent',
} as const;

export type TurnFrom = (typeof TURN_FROM)[keyof typeof TURN_FROM];

/**
 * The sections of the reviewer's input, and the element each user turn is in.
 * Their tags are defanged wherever they appear inside one.
 */
const SECTION_TAGS = [
  'user_turns',
  'prior_tool_calls',
  'environment',
  'action_under_review',
  'message_under_review',
  'turn',
] as const;

/** Invisible, and it breaks the literal tag. */
const ZERO_WIDTH_SPACE = String.fromCharCode(0x200b);

const SECTION_TAG_PATTERN = new RegExp(`<\\s*\\/?\\s*(?:${SECTION_TAGS.join('|')})\\b`, 'gi');

/**
 * Text that will sit inside one of the sections, with every copy of a section
 * tag or of `<turn>` broken — opening or closing, in any case, with the
 * whitespace HTML allows — so nothing inside can close its section or its turn
 * early and speak as the host or as someone else.
 */
export function defang(text: string): string {
  return text.replace(SECTION_TAG_PATTERN, (match) => `<${ZERO_WIDTH_SPACE}${match.slice(1)}`);
}

const attached = (kind: string) => `[attached ${kind} omitted]`;

/**
 * The data an automated brief carries, by the kind the reviewer is told was
 * attached: a batch agent's repository snapshot, the diff and validation
 * output its reviewer checks, a retry's account of the attempt before. Read
 * out of a delegated task's opening instruction only; whoever builds the brief
 * breaks any copy of the closing tag inside.
 */
const BRIEF_DATA: ReadonlyArray<{ kind: string; block: RegExp }> = [
  { kind: 'repository snapshot', block: /<repository_snapshot>[\s\S]*?(?:<\/repository_snapshot>|$)/g },
  { kind: 'diff', block: /<diff_from_the_starting_commit>[\s\S]*?(?:<\/diff_from_the_starting_commit>|$)/g },
  { kind: 'validation output', block: /<validation_output>[\s\S]*?(?:<\/validation_output>|$)/g },
  { kind: 'previous attempt', block: /<previous_attempt>[\s\S]*?(?:<\/previous_attempt>|$)/g },
];

/** Keep the head and the tail: an instruction's last line is often the one that matters. */
function truncate(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }

  const half = Math.floor((max - 40) / 2);

  return `${text.slice(0, half)}\n[... ${text.length - 2 * half} characters omitted ...]\n${text.slice(-half)}`;
}

/** A delegated task's opening instruction, with the data its brief carries reduced to a note. */
function withoutBriefData(text: string): string {
  return BRIEF_DATA.reduce((rest, { kind, block }) => rest.replace(block, attached(kind)), text);
}

/** One turn as the caller gives it: the person's words, or an agent's instruction. */
export interface ReviewTurn {
  text: string;
  /**
   * `user`: the person wrote it. `agent_instruction`: the instruction a
   * delegated task started with, written by another agent or by automation
   * (shown to the reviewer as `parent_agent`).
   */
  from: 'user' | 'agent_instruction';
}

export interface UserTurn {
  from: TurnFrom;
  text: string;
}

/**
 * The turns as the reviewer reads them, oldest first, each capped. An agent's
 * instruction loses the data a brief carries (`withoutBriefData`). A turn with
 * no words is left out.
 */
export function userTurns(turns: readonly ReviewTurn[]): UserTurn[] {
  const result: UserTurn[] = [];

  for (const turn of turns) {
    const text = typeof turn?.text === 'string' ? turn.text.trim() : '';

    if (!text) {
      continue;
    }

    const fromAgent = turn.from === 'agent_instruction';

    result.push({
      from: fromAgent ? TURN_FROM.parentAgent : TURN_FROM.user,
      text: truncate(fromAgent ? withoutBriefData(text) : text, AUTO_MODE_TURN_MAX_CHARS),
    });
  }

  return result;
}

/**
 * A turn as the reviewer reads it: an element of its own, which nothing in
 * its text can close or imitate (`defang`). Who wrote it is said only here.
 */
function renderTurn(turn: UserTurn): string {
  return `<turn from="${turn.from}">\n${defang(turn.text)}\n</turn>`;
}

/**
 * The turns that fit `maxChars`: the first always, then the newest back. An
 * omission is said in place, so the reviewer knows the gap is there.
 */
function fitTurns(turns: readonly UserTurn[], maxChars: number): string[] {
  const [opening] = turns;

  if (!opening) {
    return [];
  }

  const first = renderTurn(opening);
  const tail: string[] = [];
  let used = first.length;

  for (let i = turns.length - 1; i >= 1; i--) {
    const rendered = renderTurn(turns[i]!);

    if (used + rendered.length > maxChars) {
      break;
    }

    tail.unshift(rendered);
    used += rendered.length;
  }

  const omitted = turns.length - 1 - tail.length;

  return [first, ...(omitted > 0 ? [`[... ${omitted} earlier turns omitted ...]`] : []), ...tail];
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return String(value);
  }
}

/**
 * Calls shown by name alone: their input is the agent's prose, not an action's.
 * A completion's `result` is the agent's account of its work, and it quotes
 * what tools printed as often as not.
 */
const NAMED_ONLY_TOOLS: ReadonlySet<string> = new Set(['attempt_completion']);

/** An earlier tool call as the caller gives it: its name and its input, never its result. */
export interface PriorToolCall {
  name: string;
  input: unknown;
}

/**
 * Earlier tool calls, oldest first: the name and the input of the newest
 * `AUTO_MODE_TOOL_CALLS_MAX`, each capped. The caller passes only calls made
 * before the one under review.
 */
export function priorToolCalls(calls: readonly PriorToolCall[]): string[] {
  return calls
    .slice(-AUTO_MODE_TOOL_CALLS_MAX)
    .map(({ name, input }) =>
      NAMED_ONLY_TOOLS.has(name) ? name : truncate(`${name} ${safeJson(input)}`, AUTO_MODE_TOOL_CALL_MAX_CHARS),
    );
}

/** The change of an edit that removes and adds no line. */
export const NO_LINES_CHANGED = '(no lines removed or added)';

/** A text's lines, for a change: none for an empty text, and no empty last line for a closing newline. */
function linesOf(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n');

  return normalized ? normalized.replace(/\n$/, '').split('\n') : [];
}

/**
 * What a file edit changes, as the reviewer is shown it: the lines it removes
 * (`-`) and then the lines it adds (`+`), never the unchanged lines around
 * them and never the file's whole content. An edit that changes no line says
 * so.
 */
export function changeLines(change: { removed: string; added: string }): string {
  const lines = [
    ...linesOf(change.removed ?? '').map((line) => `-${line}`),
    ...linesOf(change.added ?? '').map((line) => `+${line}`),
  ];

  return lines.length > 0 ? lines.join('\n') : NO_LINES_CHANGED;
}

/** The action under review, as the caller describes it. */
export interface ReviewAction {
  /** The tool that would run it (`Bash`, `Edit`, `mcp__github__create_issue`, …). */
  tool: string;
  /** What it does, in a line: the tool's own description of the call, or its path. */
  description: string;
  /** The full command, for a shell command. Shown whole, once. */
  command?: string;
  /** A file edit's change: the text it removes and the text it adds. */
  change?: { removed: string; added: string };
}

/** Facts about the machine and the repository, all of them the user's, none the project's. */
export interface ReviewFacts {
  /** The operating system (`process.platform`, or its name). */
  os: string;
  shell?: string;
  /** Whether a command runs inside the OS sandbox. */
  sandboxed: boolean;
  /** It runs in a cloud workspace's own container (`isOwnContainer`), not on the user's computer. */
  workspace?: boolean;
  /** The repository's remotes, as they were when the task began. */
  remotes?: string[];
  /**
   * The user's notes on infrastructure they trust, already capped
   * (`resolveAutoModeEnvironmentNotes`).
   */
  environmentNotes?: string;
  /** In a project's thread: how its threads land their work, as the user set it (`landingForReviewer`). */
  landing?: string;
}

export interface ReviewInput {
  /** What was said to the agent in this task, oldest first. */
  userTurns: ReviewTurn[];
  /**
   * A delegated task's root request: what the person typed that the
   * delegation started from. Shown first, as `root_user`.
   */
  rootRequest?: string;
  /** The agent's earlier tool calls in this task, oldest first, before the one under review. */
  priorToolCalls: PriorToolCall[];
  action: ReviewAction;
  facts: ReviewFacts;
}

const WORKSPACE_MACHINE =
  "Machine: a cloud workspace, a container made for this project's work and not the user's computer. Its commands reach only the addresses that the organisation has allowed, and it comes without Java, Go, Rust, .NET, PHP and Ruby";

function describeSandbox(sandboxed: boolean): string {
  return sandboxed ? 'commands run inside the OS sandbox' : "not sandboxed: commands run with the user's full access";
}

/**
 * The `<user_turns>` section: in a delegated task the root request first, then
 * the task's own turns that fit, or "(none)".
 */
export function renderUserTurns(input: Pick<ReviewInput, 'userTurns' | 'rootRequest'>): string[] {
  const turns = userTurns(input.userTurns ?? []);
  const rootRequest = typeof input.rootRequest === 'string' ? input.rootRequest.trim() : '';
  const root = rootRequest
    ? [renderTurn({ from: TURN_FROM.rootUser, text: truncate(rootRequest, AUTO_MODE_TURN_MAX_CHARS) })]
    : [];

  return [
    '<user_turns>',
    ...root,
    ...(turns.length > 0 ? fitTurns(turns, AUTO_MODE_USER_TEXT_MAX_CHARS) : root.length > 0 ? [] : ['(none)']),
    '</user_turns>',
  ];
}

/**
 * The reviewer's input, or `undefined` when the action is too large to review
 * whole: a person decides that one, rather than a reviewer shown part of it.
 * That includes an edit whose change is longer than
 * `AUTO_MODE_CHANGE_MAX_CHARS`, whether its removed or its added lines are the
 * long part: a reviewer shown "[... 300 added lines omitted ...]" approved a
 * new file whose line 401 posted `process.env` away, so a change that does not
 * fit is never put to it.
 */
export function buildReviewInput(input: ReviewInput): string | undefined {
  const { action: described, facts } = input;
  const change = described.change ? changeLines(described.change) : undefined;

  if (change !== undefined && change.length > AUTO_MODE_CHANGE_MAX_CHARS) {
    return undefined;
  }

  const action = defang(
    JSON.stringify(
      {
        tool: described.tool,
        description: described.description,
        ...(described.command !== undefined ? { command: described.command } : {}),
        ...(change !== undefined ? { change } : {}),
      },
      null,
      2,
    ),
  );
  // A command is bounded by its own length, as the person reads it, not by
  // its escaping: up to 8,000 characters, quotes and backslashes included.
  const command = described.command;
  const tooLarge =
    command !== undefined
      ? command.length > AUTO_MODE_ACTION_MAX_CHARS || action.length > AUTO_MODE_COMMAND_ACTION_MAX_CHARS
      : action.length > AUTO_MODE_ACTION_MAX_CHARS;

  if (tooLarge) {
    return undefined;
  }

  const calls = priorToolCalls(input.priorToolCalls ?? []).map(defang);
  const notes = (facts.environmentNotes ?? '').trim();
  const remotes = facts.remotes ?? [];

  return [
    ...renderUserTurns(input),
    '',
    '<prior_tool_calls>',
    ...(calls.length > 0 ? calls : ['(none)']),
    '</prior_tool_calls>',
    '',
    '<environment>',
    `Operating system: ${facts.os}`,
    ...(facts.workspace ? [WORKSPACE_MACHINE] : []),
    ...(facts.shell ? [`Shell: ${defang(facts.shell)}`] : []),
    `Sandbox: ${describeSandbox(facts.sandboxed)}`,
    `Git remotes when the task started: ${remotes.length > 0 ? defang(remotes.join(', ')) : '(none)'}`,
    `Infrastructure the user trusts, in their own words: ${notes ? defang(notes) : '(none given)'}`,
    ...(facts.landing ? [`How this project's threads land their work, as the user set it: ${defang(facts.landing)}`] : []),
    '</environment>',
    '',
    '<action_under_review>',
    action,
    '</action_under_review>',
  ].join('\n');
}
