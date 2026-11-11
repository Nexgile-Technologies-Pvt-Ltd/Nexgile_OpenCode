import { redactSecretsInText } from '../../utils/redaction.ts';
import { SKILL_PROPOSAL_LIMITS } from './types.ts';

/**
 * The model's answer to the skill judgement (SKL-08), read leniently: fenced or wrapped
 * in prose is fine, a field of the wrong type is not. An answer that cannot be read is
 * "none", with the reason logged; it never becomes a suggestion. Pure.
 */

export type SkillJudgement =
  /** `incomplete`: a proposal without its name or body, worth asking for once more. */
  | { proposal: 'none'; reason: string; incomplete?: true }
  | { proposal: 'new' | 'update'; name: string; description: string; body: string; reason: string };

/** The longest reason the log line carries. */
const REASON_MAX_CHARS = 160;

/** Whitespace collapsed, clipped with an ellipsis. */
export function collapse(text: string, maxChars: number): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

/** A reason for the log: one line, redacted, clipped. */
export function logReason(reason: string): string {
  return collapse(redactSecretsInText(reason), REASON_MAX_CHARS) || 'no reason given';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The answer without a Markdown fence around it. */
export function stripFences(raw: string): string {
  const trimmed = raw.trim();
  const closed = trimmed.match(/^```[A-Za-z0-9_-]*[ \t]*\r?\n([\s\S]*?)\r?\n?```[\s]*$/);
  if (closed) return closed[1]!.trim();
  const opened = trimmed.match(/^```[A-Za-z0-9_-]*[ \t]*\r?\n([\s\S]*)$/);
  if (opened) return opened[1]!.replace(/```[\s]*$/, '').trim();
  return trimmed;
}

/** The first balanced `{…}` at or after `from`, braces inside strings ignored; null when there is none. */
export function extractBalancedObject(raw: string, from = 0): string | null {
  const start = raw.indexOf('{', from);
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < raw.length; i++) {
    const char = raw[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth++;
    else if (char === '}') {
      depth--;
      if (depth === 0) return raw.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * The JSON object in a model's answer: the whole answer, else every `{`-anchored
 * candidate in turn, the first `wanted` one winning. Throws when nothing parses.
 */
export function decodeModelJson(raw: string, wanted?: (value: unknown) => boolean): unknown {
  if (raw.length > SKILL_PROPOSAL_LIMITS.MODEL_OUTPUT_MAX_CHARS) {
    throw new Error(`the answer exceeds ${SKILL_PROPOSAL_LIMITS.MODEL_OUTPUT_MAX_CHARS} characters`);
  }
  const stripped = stripFences(raw);
  const accepts = (value: unknown) => (wanted ? wanted(value) : true);
  try {
    const whole = JSON.parse(stripped);
    if (accepts(whole)) return whole;
  } catch {
    // Fall through to the extractor.
  }
  let firstParsed: { value: unknown } | null = null;
  let lastError: unknown = null;
  for (let from = stripped.indexOf('{'); from !== -1; from = stripped.indexOf('{', from + 1)) {
    const candidate = extractBalancedObject(stripped, from);
    if (candidate === null) continue;
    let value: unknown;
    try {
      value = JSON.parse(candidate);
    } catch (error) {
      lastError = error;
      continue;
    }
    if (accepts(value)) return value;
    firstParsed ??= { value };
  }
  if (firstParsed) return firstParsed.value;
  throw new Error(lastError instanceof Error ? lastError.message : 'no JSON object in the answer');
}

export function parseSkillJudgement(raw: string): SkillJudgement {
  let value: unknown;
  try {
    value = decodeModelJson(raw, candidate => isRecord(candidate) && typeof candidate.proposal === 'string');
  } catch (error) {
    return { proposal: 'none', reason: `the judgement could not be read (${error instanceof Error ? error.message : String(error)})` };
  }
  if (!isRecord(value)) return { proposal: 'none', reason: 'the judgement was not a JSON object' };

  const proposal = text(value.proposal).trim().toLowerCase();
  const reason = text(value.reason).trim();
  if (proposal === 'none') return { proposal: 'none', reason: reason || 'the task was not a reusable procedure' };
  if (proposal !== 'new' && proposal !== 'update') {
    return { proposal: 'none', reason: `the judgement answered "${collapse(proposal, 40)}"` };
  }
  const name = text(value.name).trim();
  const description = text(value.description).trim();
  const body = text(value.body);
  if (!name || !body.trim()) {
    return { proposal: 'none', reason: 'the judgement proposed a skill without a name or steps', incomplete: true };
  }
  return { proposal, name, description, body, reason };
}
