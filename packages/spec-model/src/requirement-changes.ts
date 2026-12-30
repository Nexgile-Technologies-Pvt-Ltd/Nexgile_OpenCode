/**
 * SCP-4: which requirements of a document were added, removed and changed between two of its texts, by their IDs.
 *
 * A requirement is what its ID names, never a position: `REQ-CHK-003` is the same requirement wherever it stands. A
 * numbered one (`Requirement 3`) usually keeps its number too, but a person may number a document again after taking one
 * out: a requirement whose words are found under another number is the same one, `renumbered`, and only one whose words
 * are nowhere counts as changed under its number. Criteria are paired inside their requirement the same way
 * (`followSourceAnchors`), because an editor numbers a list anew.
 *
 * In a bug report every line with an ID (`C1`, `E2`, `U1`) is a requirement of its own, and in a feature every rule with
 * an ID (`REQ-CHK-029: …`); a requirement in full depth there has its story and its criteria, as in a change (DPH-1). Other
 * kinds of document have none. Pure and browser-safe.
 */

import { parseBugfix, parseRequirements } from './grammar/spec/requirements.ts';
import { isStableRequirementId, normalizeCriterionId } from './requirement-ids.ts';
import { rulesWithValues } from './rule-values.ts';
import { followSourceAnchors, wordOverlap, wordsOf, type SourceAnchor } from './source-anchors.ts';

export interface RequirementItem {
  /** `3`, `REQ-CHK-003`; `E2` in a bug report. */
  id: string;
  /** Empty in a bug report and for a feature's rule of one line: it has no title. */
  title: string;
  /** What the requirement says besides its title and its criteria (the user story, notes); the whole line where there is no title. */
  text: string;
  criteria: Array<{ id: string; text: string }>;
}

export type RequirementChangeKind = 'added' | 'removed' | 'changed' | 'renumbered';

export interface CriterionChange {
  change: RequirementChangeKind;
  /** Its ID in the newer text; in the older one when it was removed. */
  id: string;
  /** Its ID in the older text; null when it was added. */
  fromId: string | null;
  /** Its words before and after; null on the side that does not have it. */
  from: string | null;
  to: string | null;
}

export interface RequirementChange {
  change: RequirementChangeKind;
  id: string;
  fromId: string | null;
  title: string;
  /** The title before, when it was another one. */
  fromTitle: string | null;
  /** Whether the user story or another text of it that is not a criterion changed. */
  textChanged: boolean;
  criteria: CriterionChange[];
}

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The requirements of a document, in the order of its text; an ID written twice counts once, the first. */
export function requirementItemsOf(markdown: string, kind: string): RequirementItem[] {
  const out = new Map<string, RequirementItem>();
  if (kind === 'requirements') {
    const lines = markdown.split(/\r\n|\r|\n/);
    for (const r of parseRequirements(markdown).requirements) {
      if (out.has(r.id)) continue;
      const seen = new Set<string>();
      const criteria = r.criteria.map((c) => ({ id: normalizeCriterionId(c.id), text: flat(c.text), line: c.line, endLine: c.endLine }));
      const taken = new Set<number>([r.line]);
      for (const c of criteria) for (let n = c.line; n <= c.endLine; n++) taken.add(n);
      const rest: string[] = [];
      for (let n = r.line; n <= r.endLine; n++) if (!taken.has(n)) rest.push(lines[n - 1] ?? '');
      out.set(r.id, { id: r.id, title: flat(r.title), text: flat(rest.join(' ')), criteria: criteria.flatMap(({ id, text }) => (seen.has(id) ? [] : (seen.add(id), [{ id, text }]))) });
    }
  } else if (kind === 'bugfix') {
    for (const c of parseBugfix(markdown).criteria) if (!out.has(c.id)) out.set(c.id, { id: c.id, title: '', text: flat(c.text), criteria: [] });
  } else if (kind === 'feature') {
    const rules = rulesWithValues(markdown);
    const lines = markdown.split(/\r?\n/);
    const seen = new Set<string>();
    rules.forEach((r, i) => {
      if (!r.ref || (r.kind !== 'criterion' && out.has(r.ref))) return;
      if (r.kind === 'criterion') {
        const own = rules[r.of!]?.ref;
        // of the first requirement with its number, as on the page of a change
        if (own && !seen.has(r.ref) && rules.findIndex((one) => one.ref === own) === r.of) out.get(own)?.criteria.push({ id: r.ref, text: flat(r.text) });
        seen.add(r.ref);
        return;
      }
      if (r.kind !== 'requirement') {
        out.set(r.ref, { id: r.ref, title: '', text: flat(r.text), criteria: [] });
        return;
      }
      const taken = new Set<number>([r.line]);
      for (const c of rules) if (c.line > r.line && c.line < (r.blockEnd ?? r.endLine)) for (let n = c.line; n < c.endLine; n++) taken.add(n);
      const rest = lines.slice(r.line, r.blockEnd ?? r.endLine).filter((_, n) => !taken.has(r.line + n));
      out.set(r.ref, { id: r.ref, title: flat(r.text), text: flat(rest.join(' ')), criteria: [] });
    });
  }
  return [...out.values()];
}

/** Requirements that share this much of their words are the same one, edited and renumbered at once. */
const SAME_REQUIREMENT = 0.5;
/** Pairs compared word by word at most; a document rewritten from end to end is compared by its numbers. */
const COMPARED_PAIRS_MAX = 10_000;

/** The words of the form itself, a user story's and an EARS criterion's: they say nothing about which requirement it is. */
const FORM_WORDS = new Set('a an and as be can for i if in is it may must not of on or our shall should so story system that the their then they this to user want we when where while will with'.split(' '));

/** The words that tell the requirements of these texts apart: not the form's, and not one that more than half of them have. */
function tellingWords(all: readonly Worded[]): void {
  const having = new Map<string, number>();
  for (const w of all) for (const word of new Set(w.words)) having.set(word, (having.get(word) ?? 0) + 1);
  const common = all.length >= 6 ? all.length / 2 : Infinity;
  for (const w of all) w.words = w.words.filter((word) => !FORM_WORDS.has(word) && having.get(word)! <= common);
}

/** A requirement with its words, for finding it under another number. */
interface Worded {
  item: RequirementItem;
  /** What it asks for, to find it again when it was edited and renumbered at once. */
  words: string[];
  /** Everything it says, and its title alone. */
  all: string;
  title: string;
  /** Null: found by its ID only (a stable ID is a requirement's name for good). Lines of a bug report keep to their letter. */
  group: string | null;
}

const worded = (item: RequirementItem): Worded => {
  const criteria = item.criteria.map((c) => c.text);
  // many requirements of a project have nearly the same user story: what one asks for is in its title and its criteria
  const words = wordsOf([item.title, ...(criteria.length > 0 ? criteria : [item.text])].join(' '));
  return { item, words, all: wordsOf([item.title, item.text, ...criteria].join(' ')).join(' '), title: wordsOf(item.title).join(' '), group: isStableRequirementId(item.id) ? null : /^\d+$/.test(item.id) ? '' : item.id.charAt(0) };
};

/** Pairs each requirement of `from` with the same one in `to`; without a pair it is gone. */
function pairRequirements(from: readonly RequirementItem[], to: readonly RequirementItem[]): Map<RequirementItem, RequirementItem> {
  const pairs = new Map<RequirementItem, RequirementItem>();
  const taken = new Set<RequirementItem>();
  const before = from.map(worded);
  const after = to.map(worded);
  const byId = new Map(after.map((b) => [b.item.id, b]));
  const take = (a: Worded, b: Worded) => {
    pairs.set(a.item, b.item);
    taken.add(b.item);
  };
  for (const a of before) {
    const b = byId.get(a.item.id);
    if (b && (a.group === null || a.all === b.all || (a.title !== '' && a.title === b.title))) take(a, b);
  }
  const left = () => before.filter((a) => a.group !== null && !pairs.has(a.item));
  const free = () => after.filter((b) => b.group !== null && !taken.has(b.item));
  // the same words, then the same title, under another number
  for (const key of ['all', 'title'] as const) {
    const found = new Map<string, Worded[]>();
    for (const b of free()) if (b[key]) found.set(`${b.group}:${b[key]}`, [...(found.get(`${b.group}:${b[key]}`) ?? []), b]);
    for (const a of left()) {
      const b = a[key] ? found.get(`${a.group}:${a[key]}`)?.shift() : undefined;
      if (b) take(a, b);
    }
  }
  const lost = left();
  const open = free();
  if (lost.length > 0 && open.length > 0 && lost.length * open.length <= COMPARED_PAIRS_MAX) {
    tellingWords([...before, ...after]);
    const close: Array<{ a: Worded; b: Worded; score: number }> = [];
    for (const a of lost) {
      for (const b of open) {
        const score = a.group === b.group ? wordOverlap(a.words, b.words) : 0;
        if (score >= SAME_REQUIREMENT) close.push({ a, b, score: score + (a.item.id === b.item.id ? 0.25 : 0) });
      }
    }
    close.sort((x, y) => y.score - x.score);
    for (const { a, b } of close) if (!pairs.has(a.item) && !taken.has(b.item)) take(a, b);
  }
  // the same number with other words: written anew
  for (const a of left()) {
    const b = byId.get(a.item.id);
    if (b && !taken.has(b.item)) take(a, b);
  }
  return pairs;
}

const anchorsOf = (r: RequirementItem): SourceAnchor[] => r.criteria.map((c, i) => ({ id: c.id.replace(/^.*\./, ''), kind: 'criterion', text: c.text, line: i + 1, endLine: i + 1 }));

function compareCriteria(from: RequirementItem, to: RequirementItem): CriterionChange[] {
  // by the number inside the requirement, so a requirement with another number does not renumber its criteria too
  const before = anchorsOf(from);
  const after = anchorsOf(to);
  const moved = followSourceAnchors(before, after);
  const out: CriterionChange[] = [];
  const known = new Set<SourceAnchor>();
  const at = new Map<SourceAnchor, CriterionChange>();
  for (const a of before) {
    const b = moved.get(a.id);
    const was = from.criteria[a.line - 1]!;
    if (!b) {
      out.push({ change: 'removed', id: was.id, fromId: was.id, from: was.text, to: null });
      continue;
    }
    known.add(b);
    const now = to.criteria[b.line - 1]!;
    if (was.text !== now.text) at.set(b, { change: 'changed', id: now.id, fromId: was.id, from: was.text, to: now.text });
    else if (a.id !== b.id) at.set(b, { change: 'renumbered', id: now.id, fromId: was.id, from: was.text, to: now.text });
  }
  for (const b of after) {
    if (!known.has(b)) at.set(b, { change: 'added', id: to.criteria[b.line - 1]!.id, fromId: null, from: null, to: b.text });
    const change = at.get(b);
    if (change) out.push(change);
  }
  return out;
}

const whole = (change: 'added' | 'removed', r: RequirementItem): RequirementChange => ({
  change,
  id: r.id,
  fromId: change === 'removed' ? r.id : null,
  title: r.title || r.text,
  fromTitle: null,
  textChanged: false,
  criteria: r.criteria.map((c) => ({ change, id: c.id, fromId: change === 'removed' ? c.id : null, from: change === 'removed' ? c.text : null, to: change === 'removed' ? null : c.text })),
});

/**
 * What changed from `from` to `to`: the requirements of the older text that are gone, in its order, then those of the
 * newer text that are new, changed or have another number, in its order. A requirement that is the same is not listed.
 */
export function compareRequirements(from: readonly RequirementItem[], to: readonly RequirementItem[]): RequirementChange[] {
  const pairs = pairRequirements(from, to);
  const out: RequirementChange[] = [];
  const before = new Map<RequirementItem, RequirementItem>();
  for (const a of from) {
    const b = pairs.get(a);
    if (b) before.set(b, a);
    else out.push(whole('removed', a));
  }
  for (const b of to) {
    const a = before.get(b);
    if (!a) {
      out.push(whole('added', b));
      continue;
    }
    const criteria = compareCriteria(a, b);
    const bug = b.title === '' && a.title === '';
    const textChanged = !bug && a.text !== b.text;
    const words = textChanged || a.title !== b.title || (bug && a.text !== b.text) || criteria.some((c) => c.change !== 'renumbered');
    if (!words && a.id === b.id && criteria.length === 0) continue;
    out.push({
      change: words ? 'changed' : 'renumbered',
      id: b.id,
      fromId: a.id,
      title: b.title || b.text,
      fromTitle: (a.title || a.text) === (b.title || b.text) ? null : a.title || a.text,
      textChanged,
      criteria,
    });
  }
  return out;
}
