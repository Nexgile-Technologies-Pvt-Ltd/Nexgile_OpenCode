/**
 * TRC-1: what a source of a requirement is attached to (its anchor), and how it follows the text.
 *
 * An anchor names a place of a spec document:
 * - an acceptance criterion by its ID (`1.2`, `AC-CHK-003.1`; `E2` in a bug report);
 * - a requirement by its ID (`3`, `REQ-CHK-003`); in a feature document a rule by the ID its line begins with (RUL-1);
 *   and a requirement in full depth and its criteria as in the page of a change (DPH-1);
 * - any other heading by its slug after a `#` (`#payment-rules`), as GitHub makes it (`-1` after a slug seen before).
 * An ID that is written twice, as happens until a list with a new criterion is numbered again, names its first place;
 * the later ones are `1.2~2`, `1.2~3`.
 *
 * The IDs are what is written, and an editor renumbers a list: a criterion put above `1.2` makes it `1.3`, and one
 * dragged under another requirement becomes `2.4`. `followSourceAnchors` compares two texts of a document and says where
 * each anchor went, so a source stays with its sentence and never moves to a neighbour that took its number. Pure and
 * browser-safe.
 */

import { englishRequirementHeading } from './ears-languages.ts';
import { headingOf, specLines } from './grammar/spec/lines.ts';
import { parseBugfix, parseRequirements } from './grammar/spec/requirements.ts';
import { plainHeading } from './plain-heading.ts';
import { criterionThatSays } from './feature-rules.ts';
import { normalizeCriterionId, parseStableCriterionId, parseStableRequirementId } from './requirement-ids.ts';
import { rulesWithValues } from './rule-values.ts';

export type SourceAnchorKind = 'criterion' | 'requirement' | 'heading';

/** The characters an anchor may have (a heading's slug may be long). */
export const SOURCE_ANCHOR_MAX_CHARS = 200;
/** The words of an anchor's place that are kept to find it again. */
export const SOURCE_ANCHOR_TEXT_MAX_CHARS = 1_000;

export interface SourceAnchor {
  /** `1.2`, `REQ-CHK-003`, `#payment-rules`. */
  id: string;
  kind: SourceAnchorKind;
  /** The criterion's sentence, the requirement's title or the heading's text. */
  text: string;
  /** 1-based lines of the text it stands on (the whole requirement for a requirement). */
  line: number;
  endLine: number;
  /** The text gives this ID to more than one place (each of them says so): the ID alone does not say which one is meant. */
  repeated?: true;
  /** All the words of a rule that has more than `text` keeps: whether it was reworded is asked of these (RUL-2). */
  whole?: string;
  /** DPH-1: a feature's rule of one line, or a criterion that kept the ID of one: `text` is all of it, and no title of a requirement. */
  isLine?: true;
  /** DPH-1: of a criterion that kept the ID of the rule it was: the ID of its requirement. */
  of?: string;
}

/** The end of the ID of the second, third … place that is written with one ID. */
const NTH_PLACE = /~(\d{1,6})$/;

/** The ID as the document writes it, and which of the places with this ID it is (from 1). */
export function writtenAnchorId(id: string): { id: string; nth: number } {
  const nth = id.startsWith('#') ? null : NTH_PLACE.exec(id);
  return nth ? { id: id.slice(0, nth.index), nth: Number(nth[1]) } : { id, nth: 1 };
}

/** The ID that names this place and no other, also the first of several with one number (`1.2~1`). */
export function exactAnchorId(anchor: Pick<SourceAnchor, 'id' | 'repeated'>): string {
  return anchor.repeated && !NTH_PLACE.test(anchor.id) ? `${anchor.id}~1` : anchor.id;
}

/** Whether `written`, which found `anchor`, may as well mean another place with the same number. */
export function isAmbiguousAnchor(written: string, anchor: Pick<SourceAnchor, 'repeated'>): boolean {
  return anchor.repeated === true && !NTH_PLACE.test(written.trim());
}

/** A heading's slug (github-slugger's rule, as `HeadingAnchors` of the editor package makes it), without the `-1` of a repeated one. */
function slugOf(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
    .replace(/ /g, '-');
}

/** A heading's text without any of the marks, the underscores of a name included: what an anchor's slug has always been made of. */
const withoutMarks = (text: string) => text.replace(/[*_`]{1,3}(?=\S)|(?<=\S)[*_`]{1,3}/g, '').replace(/\s+/g, ' ').trim();

const cut = (text: string) => (text.length <= SOURCE_ANCHOR_TEXT_MAX_CHARS ? text : Array.from(text).slice(0, SOURCE_ANCHOR_TEXT_MAX_CHARS).join(''));

/**
 * Every place of a document a source can be attached to, in the order of the text. `kind` is the document's kind;
 * requirements and bug reports have criteria, feature documents the rules that have an ID, every kind has headings. The places that share an ID are all marked
 * `repeated`; from the second on their number is added to it (`1.2~2`).
 */
export function sourceAnchorsOf(markdown: string, kind: string): SourceAnchor[] {
  // DSI-1: an API contract is YAML or JSON: a comment there is no heading
  if (kind === 'contract') return [];
  const out: SourceAnchor[] = [];
  const seen = new Map<string, { first: SourceAnchor; count: number }>();
  const add = (a: SourceAnchor) => {
    const same = seen.get(a.id);
    const id = same ? `${a.id}~${same.count + 1}` : a.id;
    if (id.length > SOURCE_ANCHOR_MAX_CHARS) return;
    const text = cut(a.text);
    const anchor: SourceAnchor = { ...a, id, text, ...(same ? { repeated: true as const } : {}), ...(kind === 'feature' && a.kind !== 'heading' && text !== a.text ? { whole: a.text } : {}) };
    if (same) {
      same.first.repeated = true;
      same.count++;
    } else seen.set(a.id, { first: anchor, count: 1 });
    out.push(anchor);
  };
  const requirementLines = new Set<number>();
  if (kind === 'requirements') {
    const parsed = parseRequirements(markdown);
    for (const r of parsed.requirements) {
      requirementLines.add(r.line);
      add({ id: r.id, kind: 'requirement', text: r.title, line: r.line, endLine: r.endLine });
      for (const c of r.criteria) add({ id: normalizeCriterionId(c.id), kind: 'criterion', text: c.text, line: c.line, endLine: c.endLine });
    }
  } else if (kind === 'bugfix') {
    for (const c of parseBugfix(markdown).criteria) add({ id: c.id, kind: 'criterion', text: c.text, line: c.line, endLine: c.endLine });
  } else if (kind === 'feature') {
    const rules = rulesWithValues(markdown);
    for (const r of rules) {
      if (!r.ref) continue;
      requirementLines.add(r.line + 1);
      const isRequirement = parseStableRequirementId(r.ref) !== null;
      add({
        id: r.ref,
        kind: isRequirement ? 'requirement' : 'criterion',
        text: r.text,
        line: r.line + 1,
        endLine: r.blockEnd ?? r.endLine,
        ...(isRequirement && r.kind !== 'requirement' ? { isLine: true as const } : {}),
        ...(isRequirement && r.of !== undefined && rules[r.of]!.ref ? { of: rules[r.of]!.ref! } : {}),
      });
    }
  }
  const slugs = new Map<string, number>();
  for (const line of specLines(markdown)) {
    const heading = headingOf(line);
    if (!heading) continue;
    const text = plainHeading(heading.text);
    const base = slugOf(withoutMarks(heading.text));
    if (!base) continue;
    let slug = base;
    while (slugs.has(slug)) {
      const count = slugs.get(base)! + 1;
      slugs.set(base, count);
      slug = `${base}-${count}`;
    }
    slugs.set(slug, 0);
    // a requirement's own heading is the requirement
    if (requirementLines.has(line.number)) continue;
    add({ id: `#${slug}`, kind: 'heading', text, line: line.number, endLine: line.number });
  }
  return out.sort((a, b) => a.line - b.line);
}

/**
 * The anchor a person or an agent means by `written`: an ID in any case (`ac-chk-003.1`), `Requirement 3`, a heading's
 * slug with or without its `#`, or a heading's own words; `1.2~2` is the second place with the number 1.2, and `1.2~1`
 * the first one, said so. A requirement is named in any language a document can be in
 * (`Anforderung 3`, `#exigence-3-paiement`). Null when the document has no such place. A number that is written twice without this end
 * finds the first (`isAmbiguousAnchor`).
 */
export function resolveSourceAnchor(written: string, anchors: readonly SourceAnchor[]): SourceAnchor | null {
  const text = written.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const byId = (id: string) => anchors.find((a) => a.id === id) ?? null;
  const id = normalizeCriterionId(text.replace(/^(?:criterion|requirement)\s+(?=\S)/i, '').replace(/[.:]$/, '').replace(/~1$/, ''));
  const stable = parseStableRequirementId(id);
  const exact = byId(stable ? id.toUpperCase() : id) ?? byId(id.toUpperCase());
  if (exact) return exact;
  // a requirement named by its whole heading, `Requirement 3: Payment` or `#requirement-3-payment`
  const named = englishRequirementHeading(text.replace(/^#+\s*/, '').replace(/^(\p{L}+)-(?=\d|req-)/iu, '$1 '));
  const heading = /^requirement[\s-]+(\d+|req-[a-z0-9-]+-\d+)(?![\w.])/i.exec(named) ?? /^#?(req-[a-z0-9-]*?-\d{1,6})(?![\w.])/i.exec(text);
  const requirement = heading ? byId(heading[1]!.toUpperCase()) : null;
  if (requirement) return requirement;
  const bare = withoutMarks(text.replace(/^#+\s*/, ''));
  return byId(text.toLowerCase()) ?? byId(`#${bare.toLowerCase()}`) ?? byId(`#${slugOf(bare)}`) ?? null;
}

/** The words of a place, for comparing: lower case, without Markdown marks, punctuation kept inside numbers. */
export function wordsOf(text: string): string[] {
  return text.normalize('NFKC').toLowerCase().match(/\p{N}+(?:[.,:/-]\p{N}+)*|[\p{L}\p{M}]+/gu) ?? [];
}

const sameWords = (a: string) => wordsOf(a).join(' ');

/** How much two lists of words share, from 0 to 1 (Dice, counting repeated words). */
export function wordOverlap(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const w of a) counts.set(w, (counts.get(w) ?? 0) + 1);
  let shared = 0;
  for (const w of b) {
    const n = counts.get(w) ?? 0;
    if (n > 0) {
      shared++;
      counts.set(w, n - 1);
    }
  }
  return (2 * shared) / (a.length + b.length);
}

/** Whether two places have one ID that is written twice in one of the two texts only: the ID is no sign of the same place then. */
const doubled = (a: SourceAnchor, b: SourceAnchor) => a.id === b.id && (a.repeated === true) !== (b.repeated === true);

/** Two places that share this much of their words are the same one, edited. */
const SAME_PLACE = 0.5;
/** Pairs of places compared word by word at most (a document rewritten from end to end keeps its IDs instead). */
const COMPARED_PAIRS_MAX = 40_000;

/**
 * Where each place of `before` is in `after`: its new anchor, or null when its text is gone. In order: the same ID with
 * the same words; a requirement's own stable ID, whatever its words are now, unless they are another place's words
 * (`REQ-CHK-003` is written by a person and never renumbered); the same words under another ID (moved or renumbered); a place that shares half of its words or more
 * (moved and edited at once), the closest first, the same ID before another; then the same ID with other words (written
 * anew). A place of `after` is given to one place of `before` only, so a deleted `1.2` is gone although the old `1.3`
 * now has its number. An ID that one of the two texts has twice and the other once is no sign of the same place: a
 * second `1.1` written above the first one does not take what belongs to it, nor does it when the first one is deleted.
 */
export function followSourceAnchors(before: readonly SourceAnchor[], after: readonly SourceAnchor[]): Map<string, SourceAnchor | null> {
  const found = new Map<string, SourceAnchor | null>();
  const across = followBetweenForms(before, after);
  for (const [from, to] of across) found.set(from.id, to);
  const reached = new Set(across.values());
  for (const kind of ['criterion', 'requirement', 'heading'] as const) {
    const old = before.filter((a) => a.kind === kind && !across.has(a));
    const now = after.filter((a) => a.kind === kind && !reached.has(a));
    const taken = new Set<string>();
    const take = (from: SourceAnchor, to: SourceAnchor) => {
      found.set(from.id, to);
      taken.add(to.id);
    };
    const nowById = new Map(now.map((a) => [a.id, a]));
    const words = new Map<SourceAnchor, string>();
    const key = (a: SourceAnchor) => {
      let k = words.get(a);
      if (k === undefined) words.set(a, (k = sameWords(a.text)));
      return k;
    };
    for (const a of old) {
      const b = nowById.get(a.id);
      if (b && key(a) === key(b)) take(a, b);
    }
    // a stable ID stays with its requirement when it is written anew; two that swapped their words follow the words
    const wasWords = new Set(old.map(key));
    for (const a of old) {
      const b = nowById.get(a.id);
      if (b && !found.has(a.id) && !a.repeated && !b.repeated && parseStableRequirementId(a.id) && !wasWords.has(key(b))) take(a, b);
    }
    const byWords = new Map<string, SourceAnchor[]>();
    for (const b of now) if (!taken.has(b.id) && key(b)) byWords.set(key(b), [...(byWords.get(key(b)) ?? []), b]);
    for (const a of old) {
      if (found.has(a.id)) continue;
      const same = (byWords.get(key(a)) ?? []).filter((b) => !taken.has(b.id));
      if (same[0]) take(a, same[0]);
    }
    const lost = old.filter((a) => !found.has(a.id));
    const free = now.filter((b) => !taken.has(b.id));
    if (lost.length * free.length <= COMPARED_PAIRS_MAX) {
      const freeWords = free.map((b) => wordsOf(b.text));
      const pairs: Array<{ a: SourceAnchor; b: SourceAnchor; score: number }> = [];
      for (const a of lost) {
        const own = wordsOf(a.text);
        free.forEach((b, i) => {
          const score = wordOverlap(own, freeWords[i]!);
          if (score >= SAME_PLACE) pairs.push({ a, b, score: score + (a.id === b.id && !doubled(a, b) ? 0.25 : 0) });
        });
      }
      pairs.sort((x, y) => y.score - x.score);
      for (const { a, b } of pairs) if (!found.has(a.id) && !taken.has(b.id)) take(a, b);
    }
    for (const a of lost) {
      if (found.has(a.id)) continue;
      const b = nowById.get(a.id);
      if (b && !taken.has(b.id) && !doubled(a, b)) take(a, b);
      else found.set(a.id, null);
    }
  }
  return found;
}

/**
 * DPH-1: the places of a feature that changed between the two forms of a rule: a line (`REQ-MAT-003: …`) that is a criterion
 * now, below the requirement that has its number or below another one, and the other way round. A source was said of the
 * words, so it goes with them and not with the title that has the number, as the rule's row does (`matchFeatureRules`).
 */
function followBetweenForms(before: readonly SourceAnchor[], after: readonly SourceAnchor[]): Map<SourceAnchor, SourceAnchor> {
  const found = new Map<SourceAnchor, SourceAnchor>();
  const between = (lines: readonly SourceAnchor[], others: readonly SourceAnchor[], take: (line: SourceAnchor, criterion: SourceAnchor) => void) => {
    const one = lines.filter((a) => a.isLine);
    const criteria = others.filter((a) => a.kind === 'criterion');
    if (one.length === 0 || criteria.length === 0) return;
    const byId = new Map(others.map((a) => [a.id, a]));
    const below = Map.groupBy(criteria, (c) => parseStableCriterionId(writtenAnchorId(c.id).id)?.requirementId ?? '');
    const known = new Set(lines.filter((a) => a.kind === 'criterion').map((a) => sameWords(a.text)));
    const byWords = new Map(criteria.filter((c) => !known.has(sameWords(c.text))).map((c) => [sameWords(c.text), c]));
    const used = new Set<SourceAnchor>();
    for (const line of one) {
      const title = byId.get(line.id);
      if (title?.isLine) continue;
      const own = title ? (below.get(line.id) ?? []) : [];
      const criterion = title ? own[criterionThatSays(line, title, own) ?? -1] : byWords.get(sameWords(line.text));
      if (!criterion || used.has(criterion)) continue;
      used.add(criterion);
      take(line, criterion);
    }
  };
  between(before, after, (line, criterion) => found.set(line, criterion));
  between(after, before, (line, criterion) => {
    if (!found.has(criterion)) found.set(criterion, line);
  });
  return found;
}

/** Words that nearly every criterion has: two that share only these have nothing in common. */
const FORM_WORDS = new Set('a an and are as at be by each for has have if in is it its of on or shall system than that the then there this to when where which while with'.split(' '));
/** Of what a place lost, so much must stand in the new ones beside it; and of the words of each new one, so much must be from the old place. */
const SPLIT_SHARE = 0.5;

/**
 * The criteria of `before` that became two or more in `after` (Enter pressed in the middle, or written anew as two): for each its old
 * ID and the new places that have what it lost, besides the place it is at now (`followSourceAnchors`). They stand right beside it, and
 * nothing of `before` is at them.
 */
export function splitSourceAnchors(before: readonly SourceAnchor[], after: readonly SourceAnchor[]): Map<string, SourceAnchor[]> {
  const found = new Map<string, SourceAnchor[]>();
  const moved = followSourceAnchors(before, after);
  const taken = new Set([...moved.values()].flatMap((a) => (a ? [a.id] : [])));
  const now = after.filter((a) => a.kind === 'criterion');
  const telling = (text: string) => new Set(wordsOf(text).filter((word) => !FORM_WORDS.has(word)));
  for (const old of before) {
    const kept = moved.get(old.id);
    if (old.kind !== 'criterion' || !kept || sameWords(kept.text) === sameWords(old.text)) continue;
    const had = telling(old.text);
    const has = telling(kept.text);
    const lost = new Set([...had].filter((word) => !has.has(word)));
    const isPiece = (place: SourceAnchor) => {
      const own = [...telling(place.text)];
      return !taken.has(place.id) && own.some((word) => lost.has(word)) && own.filter((word) => had.has(word)).length >= own.length * SPLIT_SHARE;
    };
    const at = now.indexOf(kept);
    let [from, to] = [at, at];
    while (from > 0 && isPiece(now[from - 1]!)) from--;
    while (to < now.length - 1 && isPiece(now[to + 1]!)) to++;
    const pieces = now.slice(from, to + 1).filter((place) => place !== kept);
    const again = new Set(pieces.flatMap((place) => [...telling(place.text)].filter((word) => lost.has(word))));
    if (pieces.length > 0 && again.size >= lost.size * SPLIT_SHARE) found.set(old.id, pieces);
  }
  return found;
}

/**
 * Where one remembered place (`id` and the words it had) is in `anchors`: the place with the same words, its own ID
 * first; else the ID as it is now, when its words are close or nothing else is; null when the document has neither. For
 * a place that was not in the document before: a new criterion of an accepted suggestion, one that comes back.
 */
export function findSourceAnchor(id: string, text: string, anchors: readonly SourceAnchor[]): SourceAnchor | null {
  const own = anchors.find((a) => a.id === id) ?? null;
  const want = sameWords(text);
  if (want) {
    if (own && sameWords(own.text) === want) return own;
    const kind = own?.kind ?? kindOfAnchorId(id);
    const same = anchors.find((a) => a.kind === kind && sameWords(a.text) === want);
    if (same) return same;
  }
  return own;
}

/** The kind an anchor's ID is written as. */
export function kindOfAnchorId(anchorId: string): SourceAnchorKind {
  const { id } = writtenAnchorId(anchorId);
  if (id.startsWith('#')) return 'heading';
  return /^\d+$/.test(id) || parseStableRequirementId(id) ? 'requirement' : 'criterion';
}

/** Anchors in the order of a document: by numbers inside the ID (`1.2` before `1.10`), headings last. */
export function compareAnchorIds(a: string, b: string): number {
  const ha = a.startsWith('#') ? 1 : 0;
  const hb = b.startsWith('#') ? 1 : 0;
  if (ha !== hb) return ha - hb;
  const parts = (s: string) => s.split(/(\d+)/);
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '';
    const y = pb[i] ?? '';
    if (x === y) continue;
    if (/^\d+$/.test(x) && /^\d+$/.test(y)) {
      const n = Number(x) - Number(y);
      if (n !== 0) return n;
      continue;
    }
    return x < y ? -1 : 1;
  }
  return 0;
}

/** A place a source remembers: its ID and words when they were last read, and whether the document had lost it by then. */
export interface RememberedAnchor {
  anchor: string;
  text: string;
  gone: boolean;
}

/**
 * Where remembered places are after a document changed from `before` to `after` (`followSourceAnchors`, for the places
 * rows keep). A place whose words `before` does not have (named in a newer text than the stored one) is looked for by
 * its words. A place that was lost comes back only with the same words (an undo, a cut and paste), never as the
 * neighbour that took its number. A lost place keeps its last ID and words.
 */
export function followRememberedAnchors(remembered: readonly RememberedAnchor[], before: readonly SourceAnchor[], after: readonly SourceAnchor[]): RememberedAnchor[] {
  const beforeById = new Map(before.map((a) => [a.id, a]));
  const moved = followSourceAnchors(before, after);
  return remembered.map((r) => {
    const own = beforeById.get(r.anchor);
    const words = sameWords(r.text);
    let now: SourceAnchor | null;
    if (r.gone) now = words ? (after.find((a) => a.kind === kindOfAnchorId(r.anchor) && sameWords(a.text) === words) ?? null) : null;
    else if (own && sameWords(own.text) === words) now = moved.get(own.id) ?? null;
    else now = findSourceAnchor(r.anchor, r.text, after);
    return now ? { anchor: now.id, text: now.text, gone: false } : { ...r, gone: true };
  });
}

/**
 * The place of a source once the suggestion it was named with is accepted: `before` is the text without the
 * suggestion, `after` the one with it, and `id` and `text` the place as it was when the source was named. In order: the
 * same words; its own stable ID (`REQ-CHK-003`); of the places the suggestion wrote, the one that shares most words, else its own ID; its own ID when half
 * of its words are still there. Null when the text has no such place (never a neighbour that took its number).
 */
export function placeAcceptedSource(id: string, text: string, before: readonly SourceAnchor[], after: readonly SourceAnchor[]): SourceAnchor | null {
  const want = sameWords(text);
  const found = findSourceAnchor(id, text, after);
  if (found && sameWords(found.text) === want) return found;
  // a stable ID names its requirement, however a reviewer worded it before accepting
  if (found && found.id === id && !found.repeated && parseStableRequirementId(id)) return found;
  const kind = kindOfAnchorId(id);
  const known = new Set(before.filter((a) => a.kind === kind).map((a) => sameWords(a.text)));
  const written = after.filter((a) => a.kind === kind && !known.has(sameWords(a.text)));
  const words = wordsOf(text);
  let best: { anchor: SourceAnchor; score: number } | null = null;
  for (const anchor of written) {
    const score = wordOverlap(words, wordsOf(anchor.text)) + (anchor.id === id ? 0.25 : 0);
    if (!best || score > best.score) best = { anchor, score };
  }
  if (best && best.score > 0) return best.anchor;
  const own = after.find((a) => a.id === id) ?? null;
  return own && wordOverlap(words, wordsOf(own.text)) >= SAME_PLACE ? own : null;
}

/**
 * Which of `parts` (pieces of a document's Markdown, each a suggestion of its own) holds a place of the whole text, or
 * -1 for none. A piece may be a list without the heading that numbers it, so a criterion is found by its words when no
 * piece has it by its ID.
 */
export function partWithAnchor(anchor: Pick<SourceAnchor, 'id' | 'kind' | 'text'>, parts: readonly string[], kind: string): number {
  const want = sameWords(anchor.text);
  const same = parts.map((part) => sourceAnchorsOf(part, kind).filter((a) => a.kind === anchor.kind && sameWords(a.text) === want));
  const byId = same.findIndex((found) => found.some((a) => a.id === anchor.id));
  if (byId >= 0) return byId;
  const byWords = same.findIndex((found) => found.length > 0);
  if (byWords >= 0 || anchor.kind === 'heading' || !want) return byWords;
  return parts.findIndex((part) => ` ${sameWords(part)} `.includes(` ${want} `));
}

/**
 * Which of `anchors` (places of `after`) a change from `before` to `after` wrote or changed: a criterion or a feature's
 * rule by its sentence, a requirement or a heading by everything under it. A place that only got another number is as it was.
 */
export function changedPlaces(before: string, after: string, kind: string, anchors: readonly SourceAnchor[]): Set<string> {
  const read = (markdown: string) => {
    const text = markdown.replace(/\r\n?/g, '\n').split('\n');
    const headings = specLines(markdown).flatMap((line) => {
      const heading = headingOf(line);
      return heading ? [{ line: line.number, level: heading.level }] : [];
    });
    /** The words of a place, without the number they stand under. */
    return (a: SourceAnchor) => {
      const own = headings.find((h) => h.line === a.line);
      if (a.kind === 'criterion' || !own) return a.text.replace(/\s+/g, ' ').trim();
      const next = headings.find((h) => h.line > a.line && h.level <= own.level);
      return `${a.text}\n${text.slice(a.line, next ? next.line - 1 : undefined).join('\n')}`.replace(/\s+/g, ' ').trim();
    };
  };
  const [was, is] = [read(before), read(after)];
  const count = (list: readonly SourceAnchor[], of: (a: SourceAnchor) => string, a: SourceAnchor, want: string) => list.filter((b) => b.kind === a.kind && of(b) === want).length;
  const [old, now] = [sourceAnchorsOf(before, kind), sourceAnchorsOf(after, kind)];
  const changed = new Set<string>();
  for (const a of anchors) {
    const want = is(a);
    if (count(now, is, a, want) > count(old, was, a, want)) changed.add(a.id);
  }
  return changed;
}

/** Whether two texts of a place have the same words (capitals, spaces and Markdown's marks aside). */
export function sameAnchorWords(a: string, b: string): boolean {
  return sameWords(a) === sameWords(b);
}

/** A citation as the agent wrote it before it could name its sources: `(Source: Brand guide (2026).pdf, Colours)`. */
const CITATIONS = /\((?:source|knowledge):(?:[^()\n]|\([^()\n]*\))*\)/gi;
/** A list item's or a quote's marks before its words. */
const LINE_MARKS = /^\s*(?:>\s*)*(?:(?:[-*+]|\d{1,9}[.)])\s+)?(?:\[[ xX]\]\s+)?/;

/**
 * The places of a document that rest on a source an old suggestion cited in its text (`citation`, one citation with its
 * brackets; `written`: what the suggestion proposed): the criterion the citation stood at the end of, else the
 * requirement or the heading above it. A line counts when it still has the words it was written with, with or without
 * the citation; when they were all rewritten, the one line of the document that has the citation does. Empty when
 * nothing of it is left.
 */
export function citedPlaces(markdown: string, kind: string, citation: string, written: string): SourceAnchor[] {
  const want = sameWords(citation);
  if (!want) return [];
  const plain = (line: string) => line.replace(/\\([!-/:-@[-`{-~])/g, '$1');
  const cites = (line: string) => (plain(line).match(CITATIONS) ?? []).some((c) => sameWords(c) === want);
  const bare = (line: string) => sameWords(plain(line).replace(CITATIONS, ' ').replace(LINE_MARKS, ''));
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const own = written.split('\n').filter(cites).map((line) => ({ bare: bare(line), all: sameWords(plain(line).replace(LINE_MARKS, '')) }));
  // the whole line, or a line of which the suggestion wrote a part
  const wrote = (line: string) => own.some((o) => (o.bare !== '' && o.bare === bare(line)) || ` ${sameWords(plain(line))} `.includes(` ${o.all} `));
  let at = lines.flatMap((line, i) => (wrote(line) ? [i + 1] : []));
  if (at.length === 0) {
    at = lines.flatMap((line, i) => (cites(line) ? [i + 1] : []));
    if (at.length > 1) return [];
  }
  const anchors = sourceAnchorsOf(markdown, kind);
  const found = new Set<SourceAnchor>();
  for (const line of at) {
    const place = anchors.find((a) => a.kind === 'criterion' && a.line <= line && line <= a.endLine) ?? anchors.filter((a) => a.kind !== 'criterion' && a.line <= line).at(-1);
    if (place) found.add(place);
  }
  return [...found];
}
