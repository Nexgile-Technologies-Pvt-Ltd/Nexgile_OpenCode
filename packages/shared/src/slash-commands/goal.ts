/**
 * `/goal <condition>` (MSH-09): a completion condition for the session.
 *
 * Each time the agent finishes a turn, a separate model call (the judge) reads the condition and
 * what the agent did in that turn, and says whether the condition holds. When it does not, the
 * agent keeps working with the judge's reason, up to `MAX_GOAL_CONTINUATIONS` times per request;
 * when it does, the goal is marked met and no longer checked. `/goal clear` removes it.
 *
 * Pure: prompt building and answer parsing. The loop lives in BaseAgent.chat (both backends).
 */

export type SessionGoalStatus = 'active' | 'met' | 'stopped';

export interface SessionGoal {
  condition: string;
  status: SessionGoalStatus;
  setAt: number;
  /** When the judge last answered. */
  checkedAt?: number;
  /** The judge's last reason. */
  lastReason?: string;
  /** How many times the judge said "not yet" since the goal was set. */
  attempts: number;
}

export interface GoalVerdict {
  met: boolean;
  reason: string;
}

/** Follow-up turns one request may get while the goal is not met; then the turn ends. */
export const MAX_GOAL_CONTINUATIONS = 5;

/** Marker in the judge's system prompt (tests and logs recognise judge calls by it). */
export const GOAL_JUDGE_MARKER = 'You are the goal judge';

export const GOAL_JUDGE_SYSTEM_PROMPT = [
  `${GOAL_JUDGE_MARKER} for a coding agent. You do not take part in the conversation.`,
  'The user set a completion condition. Read the condition and the evidence from the turn the agent just finished,',
  'and decide whether the condition holds now. Be strict: the condition holds only when the evidence shows it,',
  'not when the agent merely claims it or plans to do it. When the evidence is missing or unclear, it does not hold.',
  'Answer with JSON only: {"met": true|false, "reason": "<one or two sentences>"}.',
  'When it does not hold, the reason tells the agent what is still missing.',
].join(' ');

export const GOAL_VERDICT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    met: { type: 'boolean' },
    reason: { type: 'string' },
  },
  required: ['met', 'reason'],
  additionalProperties: false,
};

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

/** The judge's prompt: the condition and the turn's evidence (clipped). */
export function buildGoalJudgePrompt(condition: string, evidence: GoalTurnEvidence): string {
  const tools = evidence.tools.slice(-EVIDENCE_TOOLS_MAX).map((tool, index) => [
    `<tool index="${index + 1}" name="${tool.name}"${tool.isError ? ' error="true"' : ''}>`,
    tool.input ? `input: ${clip(tool.input, EVIDENCE_TOOL_MAX)}` : '',
    tool.result !== undefined ? `result: ${clip(tool.result, EVIDENCE_TOOL_MAX)}` : 'result: (none)',
    '</tool>',
  ].filter(Boolean).join('\n'));
  return [
    `<condition>\n${condition}\n</condition>`,
    `<agent_reply>\n${clip(evidence.reply.trim() || '(no reply text)', EVIDENCE_REPLY_MAX)}\n</agent_reply>`,
    tools.length > 0 ? `<tool_calls>\n${tools.join('\n')}\n</tool_calls>` : '<tool_calls>(none)</tool_calls>',
    'Does the condition hold now? Answer with the JSON object only.',
  ].join('\n\n');
}

/** Read the judge's answer: JSON (possibly in a code fence or after text), else a yes/no lead. */
export function parseGoalVerdict(text: string | null | undefined): GoalVerdict | null {
  if (!text) return null;
  const trimmed = text.trim();
  const candidates = [trimmed, /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)?.[1], /\{[\s\S]*\}/.exec(trimmed)?.[0]];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const value = JSON.parse(candidate) as { met?: unknown; reason?: unknown };
      if (typeof value.met === 'boolean') {
        return { met: value.met, reason: typeof value.reason === 'string' ? value.reason.trim() : '' };
      }
    } catch {
      // try the next shape
    }
  }
  const lead = /^\s*(yes|no|met|not met)\b[\s:.,-]*([\s\S]*)$/i.exec(trimmed);
  if (lead) return { met: /^(yes|met)$/i.test(lead[1]!), reason: lead[2]!.trim() };
  return null;
}

/** The message that sends the agent back to work when the goal does not hold yet. */
export function buildGoalFollowUp(condition: string, reason: string, attempt: number): string {
  return [
    `<goal_follow_up attempt="${attempt}" max="${MAX_GOAL_CONTINUATIONS}">`,
    `The user's goal is not met yet: ${condition}`,
    reason ? `An independent check says: ${reason}` : '',
    'Keep working until the goal holds, then report what you did. If it cannot be reached, say why.',
    '</goal_follow_up>',
  ].filter(Boolean).join('\n');
}

export function newSessionGoal(condition: string, now = Date.now()): SessionGoal {
  return { condition: condition.trim(), status: 'active', setAt: now, attempts: 0 };
}

/** A goal read from disk, or null when the value is not one. */
export function normalizeSessionGoal(value: unknown): SessionGoal | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.condition !== 'string' || !raw.condition.trim()) return null;
  const status: SessionGoalStatus = raw.status === 'met' || raw.status === 'stopped' ? raw.status : 'active';
  return {
    condition: raw.condition.trim(),
    status,
    setAt: typeof raw.setAt === 'number' ? raw.setAt : Date.now(),
    attempts: typeof raw.attempts === 'number' && raw.attempts >= 0 ? Math.floor(raw.attempts) : 0,
    ...(typeof raw.checkedAt === 'number' ? { checkedAt: raw.checkedAt } : {}),
    ...(typeof raw.lastReason === 'string' ? { lastReason: raw.lastReason } : {}),
  };
}
