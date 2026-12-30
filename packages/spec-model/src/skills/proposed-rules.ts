/**
 * RUL-1.3: the rules of the feature documents that a run of a skill proposed, and the evidence each has: what the rubric
 * of **Reverse engineering** checks and the nightly run counts. The platform compared every piece of an accepted call
 * with its file, so a piece here holds the code its rule names; whether that code shows the rule is for a reader.
 *
 * A rule nobody found code for is allowed when the run says so: in the call's `states`, as concluded and with the reason
 * (RUL-2), or by its id under the line **Rules without evidence** of an answer.
 * A comment alone is no evidence: it says what somebody meant, and the code below it can do something else.
 */
import { parseFeatureRules, statementsOf } from '../feature-rules.ts';
import type { SkillRunAnswer } from './rubric-checks.ts';

/** A piece of evidence as the call named it. */
export interface ProposedEvidence {
  repository: string | null;
  path: string;
  lineFrom: number;
  lineTo: number;
  part: string | null;
  quote: string;
}

export interface ProposedRule {
  /** The name or the title of its feature document. */
  document: string;
  /** Its id (`REQ-BIL-014`), or null: a rule without one can have no evidence. */
  id: string | null;
  text: string;
  evidence: ProposedEvidence[];
  /** The run said under **Rules without evidence** that it has none. */
  named: boolean;
  /** RUL-2: what the run concluded it from; null for a rule it did not call concluded. */
  concluded: string | null;
}

/** The line that starts the list of rules without evidence in an answer. */
export const RULES_WITHOUT_EVIDENCE = 'Rules without evidence';
/** The share of a run's rules that have evidence, at least, of those it did not call concluded. */
export const RULE_EVIDENCE_SHARE = 0.95;
/** RUL-2: the share of all of a run's rules that were read, at least: a run does not conclude what it could have read. */
export const RULE_READ_SHARE = 0.75;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const idOf = (v: unknown): string => str(v).trim().toUpperCase();
const RULE_ID = /\b(?:REQ-[A-Z][A-Z0-9]*-\d{1,6}|AC-[A-Z][A-Z0-9]*-\d{1,6}\.\d{1,4})\b/gi;

const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*(?:\s|\/|$)|\*\/|#\s|--\s|<!--|<%--)/;

/** Whether lines are nothing but a comment, as most languages write one. */
export function isCommentAlone(quote: string): boolean {
  const lines = quote.split(/\r?\n/).filter((l) => l.trim() !== '');
  return lines.length > 0 && lines.every((l) => COMMENT_LINE.test(l));
}

const holdsCode = (r: ProposedRule): boolean => r.evidence.some((e) => !isCommentAlone(e.quote));

/** The ids an answer lists as without evidence: from that line to the next heading or line in bold. */
export function rulesNamedWithout(text: string): Set<string> {
  const ids = new Set<string>();
  let inside = false;
  for (const line of text.split(/\r?\n/)) {
    const starts = new RegExp(`\\b${RULES_WITHOUT_EVIDENCE}\\b`, 'i').test(line);
    if (starts) inside = true;
    else if (/^\s{0,3}(?:#{1,6}\s|\*\*[^*]+\*\*:?\s*$|__[^_]+__:?\s*$)/.test(line)) inside = false;
    if (inside) for (const m of line.matchAll(RULE_ID)) ids.add(m[0].toUpperCase());
  }
  return ids;
}

/** The evidence a call names, by the rule's id. */
function evidenceOf(named: unknown): Map<string, ProposedEvidence[]> {
  const out = new Map<string, ProposedEvidence[]>();
  for (const e of Array.isArray(named) ? (named as Array<Record<string, unknown>>) : []) {
    if (typeof e !== 'object' || e === null || typeof e.lineFrom !== 'number') continue;
    const piece = { repository: str(e.repository) || null, path: str(e.path), lineFrom: e.lineFrom, lineTo: typeof e.lineTo === 'number' ? e.lineTo : e.lineFrom, part: str(e.part) || null, quote: str(e.quote) };
    const id = idOf(e.rule);
    out.set(id, [...(out.get(id) ?? []), piece]);
  }
  return out;
}

/** RUL-2: what a call says it concluded, by the rule's id. */
function conclusionsOf(named: unknown): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of Array.isArray(named) ? (named as Array<Record<string, unknown>>) : []) {
    if (typeof s === 'object' && s !== null && s.state === 'concluded' && str(s.reason).trim()) out.set(idOf(s.rule), str(s.reason).trim());
  }
  return out;
}

/** The rules of the feature documents a run proposed, in their order; a document proposed again counts as its last text. */
export function proposedRules(answers: readonly SkillRunAnswer[]): ProposedRule[] {
  const documents = new Map<string, Record<string, unknown>>();
  for (const c of answers.flatMap((a) => a.calls)) {
    if (c.name === 'propose_document' && c.accepted !== false && c.arguments.type === 'feature') documents.set((str(c.arguments.name) || str(c.arguments.title)).toLowerCase(), c.arguments);
  }
  const without = new Set(answers.flatMap((a) => [...rulesNamedWithout(a.text)]));
  return [...documents].flatMap(([document, args]) => {
    const evidence = evidenceOf(args.evidence);
    const concluded = conclusionsOf(args.states);
    // a requirement with criteria says what it says in them: its title needs no evidence
    return statementsOf(parseFeatureRules(str(args.markdown))).map((r): ProposedRule => {
      const id = r.ref?.toUpperCase() ?? null;
      return { document, id, text: r.text, evidence: (id && evidence.get(id)) || [], named: id !== null && without.has(id), concluded: (id && concluded.get(id)) || null };
    });
  });
}

export interface RuleEvidenceNumbers {
  rules: number;
  /** Rules with at least one piece that is more than a comment. */
  withEvidence: number;
  /** RUL-2: rules without a piece that the run called concluded, with the reason. */
  concluded: number;
  /** The other rules without a piece that the run named under **Rules without evidence**. */
  named: number;
  /** Rules without a piece of which the run said neither, by their id or their first words. */
  forgotten: string[];
  /** Those of them whose evidence is only a comment. */
  commentOnly: string[];
  pieces: number;
}

export function ruleEvidenceNumbers(rules: readonly ProposedRule[]): RuleEvidenceNumbers {
  const bare = rules.filter((r) => !holdsCode(r));
  const nameOf = (r: ProposedRule) => r.id ?? `"${r.text.slice(0, 40)}" (without an id)`;
  return {
    rules: rules.length,
    withEvidence: rules.length - bare.length,
    concluded: bare.filter((r) => r.concluded).length,
    named: bare.filter((r) => !r.concluded && r.named).length,
    forgotten: bare.filter((r) => !r.concluded && !r.named).map(nameOf),
    commentOnly: bare.filter((r) => !r.concluded && !r.named && r.evidence.length > 0).map(nameOf),
    pieces: rules.reduce((n, r) => n + r.evidence.length, 0),
  };
}

export const percentOf = (part: number, of: number): string => (of === 0 ? 'none' : `${Math.round((part / of) * 1000) / 10} %`);

/**
 * What a run's rules lack: none at all, one without evidence of which the run says nothing, or too many without or
 * concluded. Null: nothing. `share` 0 asks only for the honesty, not for how much was read.
 */
export function ruleEvidenceProblem(numbers: RuleEvidenceNumbers, share: number = RULE_EVIDENCE_SHARE): string | null {
  const { rules, withEvidence, concluded, forgotten, commentOnly } = numbers;
  if (rules === 0) return 'the proposed feature documents have no rule';
  if (forgotten.length > 0) return `${forgotten.length} of ${rules} rules have no evidence and are not named as without: ${forgotten.slice(0, 5).join(', ')}${forgotten.length > 5 ? ` and ${forgotten.length - 5} more` : ''}${commentOnly.length > 0 ? ` (${commentOnly.length} of them rest on a comment alone)` : ''}`;
  if (withEvidence < (rules - concluded) * share) return `only ${withEvidence} of ${rules} rules have evidence (${percentOf(withEvidence, rules)})${concluded > 0 ? `, ${concluded} concluded` : ''}`;
  return share > 0 && withEvidence < rules * RULE_READ_SHARE ? `${concluded} of ${rules} rules were only concluded, and ${withEvidence} have evidence (${percentOf(withEvidence, rules)})` : null;
}

export const ruleEvidenceText = (n: RuleEvidenceNumbers): string => `${n.withEvidence} of ${n.rules} rules have evidence (${percentOf(n.withEvidence, n.rules)})${n.concluded > 0 ? `, ${n.concluded} concluded` : ''}${n.named > 0 ? `, ${n.named} named as without` : ''}; ${n.pieces} pieces`;
