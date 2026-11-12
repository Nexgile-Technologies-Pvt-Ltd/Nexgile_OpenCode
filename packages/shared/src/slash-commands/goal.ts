/**
 * `/goal <condition>` (MSH-09): a completion condition for the session, modelled on Claude Code's
 * `/goal` (code.claude.com/docs/en/goal).
 *
 * - `/goal <condition>` sets the goal (replacing one already set) and starts a turn at once, with
 *   the condition as the agent's task.
 * - Each time the agent finishes a turn, a separate model (the judge) reads the condition and the
 *   conversation and answers met, not met or impossible. Not met sends the agent back to work with
 *   the judge's reason; met records the goal as achieved; impossible records it as failed.
 * - There is no fixed number of rounds, as in Claude Code. The loop also stops when the agent makes
 *   no progress (no tool use for `GOAL_STALL_LIMIT` rounds in a row), leaving the goal set but
 *   paused until the user's next message; `MAX_GOAL_CONTINUATIONS` is only a runaway backstop.
 * - `/goal` alone shows the status; `/goal clear` (or stop, off, reset, none, cancel) removes it.
 *
 * Pure: prompt building and answer parsing. The loop lives in BaseAgent.chat (both backends).
 */

/** active: checked after each turn; paused: set, not checked until the user's next message. */
export type SessionGoalStatus = 'active' | 'paused' | 'met' | 'impossible';

export type GoalVerdictKind = 'met' | 'not_met' | 'impossible';

export interface SessionGoal {
  condition: string;
  status: SessionGoalStatus;
  setAt: number;
  /** When the judge last answered. */
  checkedAt?: number;
  /** The judge's last reason, or why the goal was paused. */
  lastReason?: string;
  /** The judge's last verdict. */
  lastVerdict?: GoalVerdictKind;
  /** How many times the judge said "not yet" since the goal was set. */
  attempts: number;
  /** Turns the judge evaluated since the goal was set ("turns evaluated"). */
  evaluations?: number;
  /** The session's tokens (in + out) when the goal was set: the baseline for its spend. */
  tokensAtStart?: number;
  /** When the goal stopped for good (met or impossible). */
  endedAt?: number;
  /** Tokens spent between setting the goal and `endedAt`. */
  tokensSpent?: number;
}

/** What `/goal` alone reports: the goal plus how long it has run and what it has spent. */
export interface SessionGoalReport extends SessionGoal {
  elapsedMs: number;
}

export interface GoalVerdict {
  verdict: GoalVerdictKind;
  reason: string;
}

/** Longest condition `/goal` accepts, as in Claude Code. */
export const GOAL_CONDITION_MAX_CHARS = 4_000;

/** Words after `/goal` that clear the goal instead of setting it (Claude Code's aliases). */
export const GOAL_CLEAR_ALIASES = ['clear', 'stop', 'off', 'reset', 'none', 'cancel'] as const;

/** Rounds in a row with a "not met" verdict and no tool use before the loop stops (no progress). */
export const GOAL_STALL_LIMIT = 3;

/**
 * Backstop only: follow-up rounds one message may get. Claude Code has no cap (it relies on the
 * stall check); this keeps a loop that always uses tools from running for ever.
 */
export const MAX_GOAL_CONTINUATIONS = 50;

/** Judge failures worth waiting out (network, rate limit, overload) are retried this many times. */
export const GOAL_JUDGE_TRANSIENT_RETRIES = 3;

/** Characters of conversation the judge is shown, newest kept first. */
export const GOAL_JUDGE_TRANSCRIPT_MAX_CHARS = 60_000;

/** Marker in the judge's system prompt (tests and logs recognise judge calls by it). */
export const GOAL_JUDGE_MARKER = 'You are the goal judge';

export const GOAL_JUDGE_SYSTEM_PROMPT = [
  `${GOAL_JUDGE_MARKER}: an independent evaluator. A coding agent works under a completion goal the user set, and has just finished a turn. You do not take part in the conversation and you cannot run anything.`,
  'Judge ONLY from evidence in the conversation: command output, test results, file contents, tool results. The agent\'s own claims, summaries and plans are not evidence.',
  'If the condition needs something verified (tests pass, the build succeeds, a file exists) and the conversation does not show that verification succeeding after the last relevant change, the goal is not met.',
  'Answer "impossible" only when the condition can never be satisfied here (it contradicts itself, or needs something the agent has no means to do). Difficulty or repeated failure is not impossibility.',
  'When the goal is not met, the reason names the specific gap and what evidence would close it; it is sent to the agent as its next instruction.',
  'Reply with only a JSON object: {"verdict": "met" | "not_met" | "impossible", "reason": "<one to three sentences>"}.',
].join('\n');

/** Evidence from one turn: the agent's reply and its tool calls with their results. */
export interface GoalTurnEvidence {
  reply: string;
  tools: Array<{ name: string; input?: string; result?: string; isError?: boolean }>;
}

const EVIDENCE_REPLY_MAX = 6_000;
const EVIDENCE_TOOL_MAX = 1_500;
const EVIDENCE_TOOLS_MAX = 30;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… [${text.length - max} more characters]` : text;
}

/**
 * The judge's prompt: the condition, the turn the agent just finished (its reply and tool calls),
 * and the conversation so far when the session can give it.
 */
export function buildGoalJudgePrompt(condition: string, evidence: GoalTurnEvidence, conversation?: string | null): string {
  const tools = evidence.tools.slice(-EVIDENCE_TOOLS_MAX).map((tool, index) => [
    `<tool index="${index + 1}" name="${tool.name}"${tool.isError ? ' error="true"' : ''}>`,
    tool.input ? `input: ${clip(tool.input, EVIDENCE_TOOL_MAX)}` : '',
    tool.result !== undefined ? `result: ${clip(tool.result, EVIDENCE_TOOL_MAX)}` : 'result: (none)',
    '</tool>',
  ].filter(Boolean).join('\n'));
  return [
    `<goal_condition>\n${condition}\n</goal_condition>`,
    conversation ? `<conversation>\n${conversation}\n</conversation>` : '',
    `<latest_turn>\n<agent_reply>\n${clip(evidence.reply.trim() || '(no reply text)', EVIDENCE_REPLY_MAX)}\n</agent_reply>\n${tools.length > 0 ? `<tool_calls>\n${tools.join('\n')}\n</tool_calls>` : '<tool_calls>(none)</tool_calls>'}\n</latest_turn>`,
    'Is the goal met now? Reply with the JSON object only.',
  ].filter(Boolean).join('\n\n');
}

/**
 * Read the judge's answer: `{"verdict", "reason"}` (possibly in a code fence or after text), the
 * older `{"met": bool}` shape, else a yes/no lead.
 */
export function parseGoalVerdict(text: string | null | undefined): GoalVerdict | null {
  if (!text) return null;
  const trimmed = text.trim();
  const candidates = [trimmed, /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)?.[1], /\{[\s\S]*\}/.exec(trimmed)?.[0]];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const value = JSON.parse(candidate) as { verdict?: unknown; met?: unknown; reason?: unknown };
      const reason = typeof value.reason === 'string' ? value.reason.trim() : '';
      const kind = typeof value.verdict === 'string' ? value.verdict.trim().toLowerCase().replace(/[\s-]+/g, '_') : undefined;
      if (kind === 'met' || kind === 'not_met' || kind === 'impossible') return { verdict: kind, reason };
      if (typeof value.met === 'boolean') return { verdict: value.met ? 'met' : 'not_met', reason };
    } catch {
      // try the next shape
    }
  }
  const lead = /^\s*(yes|no|met|not met|impossible)\b[\s:.,-]*([\s\S]*)$/i.exec(trimmed);
  if (lead) {
    const word = lead[1]!.toLowerCase();
    return { verdict: word === 'impossible' ? 'impossible' : word === 'yes' || word === 'met' ? 'met' : 'not_met', reason: lead[2]!.trim() };
  }
  return null;
}

/** The message that sends the agent back to work when the goal does not hold yet. */
export function buildGoalFollowUp(condition: string, reason: string, attempt: number): string {
  return [
    `<goal_follow_up attempt="${attempt}">`,
    'An independent evaluator checked your work against the user\'s goal and found it not met yet.',
    `<goal_condition>\n${condition}\n</goal_condition>`,
    reason ? `Its reason: ${reason}` : '',
    'Keep working on what the reason names. Make the evidence visible in the conversation (for example, run the tests and let their output appear), then finish your turn. If the goal cannot be reached, say why.',
    '</goal_follow_up>',
  ].filter(Boolean).join('\n');
}

/** What `/goal <condition>` asks of the agent: the condition is its task, and how it is checked. */
export function buildGoalDirective(condition: string): string {
  return [
    '[The user set a completion goal for this session with /goal.]',
    `<goal_condition>\n${condition}\n</goal_condition>`,
    'Work until this condition is satisfied. Each time you finish your turn, an independent evaluator reads the conversation and accepts only if it shows the condition is met; otherwise you receive its reason and keep working. Your own claims are not evidence to it: make the proof visible in the conversation (for example, run the tests or the build and let the output appear).',
  ].join('\n');
}

/**
 * The condition of a `/goal <condition>` message (the command must open the message), or null.
 * `/goal` alone and `/goal clear` (or an alias) are not settings.
 */
export function goalConditionOf(message: string): string | null {
  const match = /^\s*\/goal(?=\s|$)([\s\S]*)$/i.exec(message);
  const condition = match?.[1]?.trim();
  if (!condition || isGoalClearWord(condition)) return null;
  return condition;
}

/** A goal thread's title (at most 80 characters, one line): "Goal: <condition>". */
export function goalThreadTitle(condition: string): string {
  const line = `Goal: ${condition.replace(/\s+/g, ' ').trim()}`;
  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}

export function isGoalClearWord(text: string): boolean {
  return (GOAL_CLEAR_ALIASES as readonly string[]).includes(text.trim().toLowerCase());
}

/** The refusal for a condition over the limit, or null when it fits. */
export function goalConditionTooLong(condition: string): string | null {
  return condition.length > GOAL_CONDITION_MAX_CHARS
    ? `The goal condition is ${condition.length.toLocaleString('en-US')} characters long. The limit is ${GOAL_CONDITION_MAX_CHARS.toLocaleString('en-US')}, so no goal was set.`
    : null;
}

export function newSessionGoal(condition: string, now = Date.now(), tokensAtStart?: number): SessionGoal {
  return {
    condition: condition.trim(),
    status: 'active',
    setAt: now,
    attempts: 0,
    evaluations: 0,
    ...(typeof tokensAtStart === 'number' ? { tokensAtStart } : {}),
  };
}

/** A goal read from disk, or null when the value is not one. */
export function normalizeSessionGoal(value: unknown): SessionGoal | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.condition !== 'string' || !raw.condition.trim()) return null;
  // 'stopped' is what an earlier version wrote for a goal that is set but not checked
  const status: SessionGoalStatus = raw.status === 'met' || raw.status === 'impossible' || raw.status === 'paused'
    ? raw.status
    : raw.status === 'stopped' ? 'paused' : 'active';
  const count = (key: string) => (typeof raw[key] === 'number' && (raw[key] as number) >= 0 ? Math.floor(raw[key] as number) : undefined);
  const verdict = raw.lastVerdict === 'met' || raw.lastVerdict === 'not_met' || raw.lastVerdict === 'impossible' ? raw.lastVerdict : undefined;
  return {
    condition: raw.condition.trim(),
    status,
    setAt: typeof raw.setAt === 'number' ? raw.setAt : Date.now(),
    attempts: count('attempts') ?? 0,
    ...(count('evaluations') !== undefined ? { evaluations: count('evaluations') } : {}),
    ...(typeof raw.checkedAt === 'number' ? { checkedAt: raw.checkedAt } : {}),
    ...(typeof raw.lastReason === 'string' ? { lastReason: raw.lastReason } : {}),
    ...(verdict ? { lastVerdict: verdict } : {}),
    ...(count('tokensAtStart') !== undefined ? { tokensAtStart: count('tokensAtStart') } : {}),
    ...(typeof raw.endedAt === 'number' ? { endedAt: raw.endedAt } : {}),
    ...(count('tokensSpent') !== undefined ? { tokensSpent: count('tokensSpent') } : {}),
  };
}

/** The parts of a chat message the judge's transcript uses. */
export interface GoalConversationMessage {
  role: string;
  content: string;
  hidden?: boolean;
  parentToolUseId?: string;
  toolName?: string;
  toolInput?: Record<string, unknown>;
  toolResult?: string;
  isError?: boolean;
}

const TRANSCRIPT_TEXT_MAX = 6_000;
const TRANSCRIPT_TOOL_INPUT_MAX = 2_000;
const TRANSCRIPT_TOOL_RESULT_MAX = 6_000;
const TRANSCRIPT_FIRST_MAX = 4_000;

/**
 * The conversation so far as plain text for the judge (Claude Code sends it "the condition and the
 * conversation so far"). The newest messages are kept first, since the evidence that matters is
 * the last test run; the opening message is always kept, so the judge knows what the work was for.
 * Sub-agents' inner steps, hidden messages and app notices are left out.
 */
export function serializeGoalConversation(messages: readonly GoalConversationMessage[], maxChars = GOAL_JUDGE_TRANSCRIPT_MAX_CHARS): string | null {
  const rendered: string[] = [];
  for (const message of messages) {
    if (message.hidden || message.parentToolUseId) continue;
    if (message.role === 'user' && message.content.trim()) rendered.push(`USER: ${clip(message.content.trim(), TRANSCRIPT_TEXT_MAX)}`);
    else if ((message.role === 'assistant' || message.role === 'plan') && message.content.trim()) rendered.push(`AGENT: ${clip(message.content.trim(), TRANSCRIPT_TEXT_MAX)}`);
    else if (message.role === 'error' && message.content.trim()) rendered.push(`ERROR: ${clip(message.content.trim(), TRANSCRIPT_TEXT_MAX)}`);
    else if (message.role === 'tool' && message.toolName) {
      let input = '';
      try { input = message.toolInput ? JSON.stringify(message.toolInput) : ''; } catch { input = ''; }
      rendered.push([
        `AGENT TOOL ${message.toolName}${input ? `: ${clip(input, TRANSCRIPT_TOOL_INPUT_MAX)}` : ''}`,
        `RESULT${message.isError ? ' (error)' : ''}: ${message.toolResult === undefined ? '(none)' : clip(message.toolResult, TRANSCRIPT_TOOL_RESULT_MAX)}`,
      ].join('\n'));
    }
  }
  if (rendered.length === 0) return null;
  const first = clip(rendered[0]!, TRANSCRIPT_FIRST_MAX);
  const tail: string[] = [];
  let used = first.length;
  for (let i = rendered.length - 1; i >= 1; i--) {
    if (used + rendered[i]!.length > maxChars) break;
    tail.unshift(rendered[i]!);
    used += rendered[i]!.length;
  }
  const omitted = rendered.length - 1 - tail.length;
  return [first, ...(omitted > 0 ? [`[... ${omitted} earlier messages omitted ...]`] : []), ...tail].join('\n\n');
}

/** A goal the judge still checks or will check again (active or paused). */
export function isLiveGoal(goal: SessionGoal | null | undefined): goal is SessionGoal {
  return goal?.status === 'active' || goal?.status === 'paused';
}

/**
 * The goal a reopened session starts with, as Claude Code's resume: one still in force carries
 * over (active again) with its counters, timer and token baseline reset; one achieved or failed
 * does not come back.
 */
export function goalOnResume(goal: SessionGoal | null, now = Date.now(), tokensNow?: number): SessionGoal | null {
  if (!isLiveGoal(goal)) return null;
  return newSessionGoal(goal.condition, now, tokensNow);
}
