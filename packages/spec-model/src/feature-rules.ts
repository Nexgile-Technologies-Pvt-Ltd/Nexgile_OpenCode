/**
 * The rules of a feature document (IMP-3): each line of its **Requirements** and **Behaviour and rules** sections, and
 * where each stands: live, changing with an open spec, or retired. The platform keeps a row for every rule
 * (`feature_rules`) so that a rule stays the same rule while its words change; this module reads the lines, matches
 * two readings of a document, and works out a spec's progress and what a change's landing means. Later stories hang
 * evidence, checks and decisions on the same rows (RUL-1 onwards).
 *
 * DPH-1: a requirement may stand there in full depth, as on the page of a change (`requirement-form.ts`): a title with its
 * lasting number, a user story, and numbered criteria. Its title and each of its criteria are rules then, the story is
 * none. Rules of one line stay as they are, on the same page too.
 *
 * Pure and browser-safe: the web app and platform-api share it.
 */
import { plainWords, translatedHeadingSource } from './ears-languages.ts';
import { hasTemplatePlaceholder } from './placeholders.ts';
import { countedCriteria, isWholeCriteriaHeading, isWholeCriteriaLabel, mayHaveRequirementForm, requirementHeadingOf, splitCriterionId, storyLineOf } from './requirement-form.ts';
import { criterionIdFor, isStableRequirementId, STABLE_REQUIREMENT_ID_SOURCE } from './requirement-ids.ts';
import { specFinished, type FinishItemStatus, type FinishWorkflow } from './spec-finish.ts';
import { linksAsWords, replaceCodeSpans, replaceBetween, withoutEnd, withoutMarks } from './text-ends.ts';
import { isVariantLine, LINE_BREAK } from './variant-marks.ts';

/** The two sections of a feature document whose lines are rules. */
export const FEATURE_RULE_SECTIONS = ['requirements', 'behaviour'] as const;
export type FeatureRuleSection = (typeof FEATURE_RULE_SECTIONS)[number];

/** The heading, at any level, for the rules of code that no customer goes through (`feature-flags.ts`): none of them is a rule of today. */
export const NOT_LIVE_HEADING = 'Not live';
export const isNotLiveHeading = (name: string): boolean => name.toLowerCase() === NOT_LIVE_HEADING.toLowerCase();

/** Most rules read of one feature document; the lines after them are not rules (a document of 256 KB holds fewer). */
export const MAX_FEATURE_RULES = 2_000;
/** The longest text kept of a rule. */
export const FEATURE_RULE_MAX_CHARS = 4_000;

/** What a rule is (DPH-1): a line of its own, the title of a requirement in full depth, or one of its criteria. */
export const FEATURE_RULE_KINDS = ['rule', 'requirement', 'criterion'] as const;
export type FeatureRuleKind = (typeof FEATURE_RULE_KINDS)[number];

/** One rule as a document has it. */
export interface FeatureRule {
  /** Its stable id when the line begins with one (`REQ-BIL-014`), or the number of a criterion (`AC-BIL-014.2`), else null. */
  ref: string | null;
  /** The line's words as they read: without the list marker, the id and Markdown marks, on one line. */
  text: string;
  section: FeatureRuleSection;
  /** The heading below the section it is under (`Refunds`), or null directly under the section. */
  heading: string | null;
  /** 0-based first line in the Markdown, and the line after its last. */
  line: number;
  endLine: number;
  /** Absent: a rule of one line, as every rule was before DPH-1. */
  kind?: Exclude<FeatureRuleKind, 'rule'>;
  /** Of a requirement: its user story, without the label. */
  story?: string;
  /** Of a criterion: which of these rules is its requirement (an index in the list). */
  of?: number;
  /** The line after all that belongs to it: the story and the criteria of a requirement; the table, the picture or the code under a criterion. Absent: `endLine`. */
  blockEnd?: number;
}

export const kindOfRule = (rule: Pick<FeatureRule, 'kind'>): FeatureRuleKind => rule.kind ?? 'rule';

/**
 * The rules that say something which can be true or false: all but the titles of requirements that have criteria, whose
 * criteria say it. These are counted, checked, tested and compared with the code.
 */
export function statementsOf<R extends Pick<FeatureRule, 'kind' | 'of'>>(rules: readonly R[]): R[] {
  const withCriteria = new Set(rules.flatMap((r) => (r.of === undefined ? [] : [r.of])));
  return rules.filter((_, i) => !withCriteria.has(i));
}

const SECTION_OF: ReadonlyArray<[FeatureRuleSection, RegExp]> = [
  ['requirements', /^requirements$/i],
  ['behaviour', /^(?:(?:feature\s+)?behaviou?rs?\s+(?:and|&)\s+)?rules$/i],
];
// DPH-2: the template of a feature calls the second section `Rules` (`Regeln`, `Règles`)
/** `Anforderungen` and `Verhalten und Regeln`, and the French ones: whole headings, as the English ones above. */
const TRANSLATED_SECTION_OF: ReadonlyArray<[FeatureRuleSection, RegExp]> = [
  ['requirements', new RegExp(`^(?:${translatedHeadingSource('requirements')})$`, 'iu')],
  ['behaviour', new RegExp(`^(?:${translatedHeadingSource('behaviourRules')}|regeln|r[èe]gles)$`, 'iu')],
];

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}(#{1,6})[ \t]+(?![ \t])(|.*?(?![ \t]).)(?:[ \t]+#+)?[ \t]*$/;
const ITEM = /^(\s*)(?:[-*+]|\d{1,9}[.)])[ \t]+(?![ \t])(?:\[[ xX]\][ \t]+(?![ \t]))?(.*)$/;
const LEADING_ID = new RegExp(`^(?:\\*\\*|__)?(${STABLE_REQUIREMENT_ID_SOURCE})(?![\\w-])(?:\\*\\*|__)?[ \\t]*[:.)\\u2013\\u2014-]?(?:\\*\\*|__)?[ \\t]*`, 'i');

/** The section that a heading's words name, in English, German or French. */
const sectionNamed = (name: string): FeatureRuleSection | null =>
  (SECTION_OF.find(([, re]) => re.test(name)) ?? TRANSLATED_SECTION_OF.find(([, re]) => re.test(plainWords(name))))?.[0] ?? null;

/** The section of rules a heading line opens (`## Requirements`, `## Anforderungen`), or null for any other line. */
export function featureRuleSectionOf(line: string): FeatureRuleSection | null {
  const h = HEADING.exec(line);
  if (!h || h[1]!.length > 2) return null;
  return sectionNamed(plainRuleText(h[2]!));
}

const ESCAPED = /\\([\\`*_{}[\]()#+\-.!|~<>])/g;
const HELD = /\ue010(\d+)\ue011/g;

/** The words of a Markdown line as they read: links and images as their text, no marks, one line. Code and escaped signs keep theirs. */
export function plainRuleText(markdown: string): string {
  // code and escaped signs are not read as marks, so they are taken out first: `__init__` is a name and no bold word
  const held: string[] = [];
  const hold = (text: string): string => `\ue010${held.push(text) - 1}\ue011`;
  const words = replaceCodeSpans(replaceBetween(markdown, [['<!--', '-->']], () => ' '), hold, 'first', true).replace(ESCAPED, (_whole, sign: string) => hold(sign));
  return withoutMarks(withoutMarks(linksAsWords(linksAsWords(words, 'only'), 'no'), ['**', '__']), ['~~'])
    .replace(/(^|[^\p{L}\p{N}*])\*(?=\S)([^*]*?\S)\*(?![\p{L}\p{N}*])/gu, '$1$2')
    .replace(/(^|[^\p{L}\p{N}_])_(?=\S)([^_]*?\S)_(?![\p{L}\p{N}_])/gu, '$1$2')
    .replace(HELD, (_whole, n: string) => held[Number(n)]!)
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * What stands before the words of a rule in its line and is none of them: the id, the number that a criterion writes out, and in
 * the heading of a requirement `Requirement 3:`. `source` is the line without its list marker or its `#`.
 */
export function ruleLead(source: string, kind?: FeatureRule['kind']): string {
  if (kind === 'criterion') return splitCriterionId(source).lead || splitRuleRef(source).lead;
  const { lead } = splitRuleRef(source);
  if (lead || kind !== 'requirement') return lead;
  const title = requirementHeadingOf(source.trimEnd())?.title;
  return title && source.trimEnd().endsWith(title) ? source.slice(0, source.trimEnd().length - title.length) : '';
}

/** What two wordings of the same rule share when only spaces and case differ. */
export function ruleKey(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** A whole line in italics: a section's guidance, or the note the agent left for a removed requirement (DOC-1.2). */
export const isItalicNote = (line: string): boolean => /^_[^_](?:.*[^_])?_\.?$/s.test(line) || /^\*[^*](?:.*[^*])?\*\.?$/s.test(line);

/**
 * `REQ-BIL-014: Refunds …` as its id and the rest, with what stands before the rest (`lead`). Of `**REQ-BIL-014: Refunds.**
 * They …` the rest is bold up to where it was, and the lead is bold on its own.
 */
export function splitRuleRef(source: string): { ref: string | null; lead: string; rest: string } {
  const m = LEADING_ID.exec(source);
  if (!m) return { ref: null, lead: '', rest: source };
  const ref = m[1]!.toUpperCase();
  const [lead, rest] = [m[0], source.slice(m[0].length)];
  const bold = /^(?:\*\*|__)/.exec(source)?.[0];
  if (bold === undefined || lead.slice(bold.length).includes(bold) || !rest.includes(bold)) return { ref, lead, rest };
  return { ref, lead: `${lead.trimEnd()}${bold} `, rest: bold + rest };
}

/**
 * The rules of a feature document, in its order: every list item (a nested one is a rule of its own) and every
 * paragraph of the two sections, and a heading that begins with a stable id. Not rules: a line of guidance or a note
 * in italics, a line with a part of our templates that nobody filled in (`<trigger>`), a paragraph that only introduces
 * the list after it (it ends with a colon), other headings, tables, code, quotes and pictures, and what stands under a
 * heading **Not live**.
 *
 * Of a requirement in full depth (`formOf`) its heading is a rule, and each item of its criteria with all that
 * belongs to the item. The story is none, and neither is another line of it without an id of its own: a note.
 */
export function parseFeatureRules(markdown: string): FeatureRule[] {
  const lines = countedCriteria(markdown).split(/\r?\n/);
  const out: FeatureRule[] = [];
  let section: FeatureRuleSection | null = null;
  let heading: string | null = null;
  /** The level of the heading **Not live** we are under, or null. */
  let notLive: number | null = null;
  let fence: string | null = null;
  const start = afterFrontMatter(lines);
  const form = mayHaveRequirementForm(markdown) ? formOf(lines, start) : null;
  /** The requirement in full depth we are in, and its place in `out` (-1: over the limit). */
  let deep: { of: DeepRequirement; at: number; name: string } | null = null;
  /** The title of a requirement that nobody filled in yet: it is a rule once one of its criteria is. */
  let unfilled: FeatureRule | null = null;

  const push = (source: string, line: number, endLine: number, kind: 'item' | 'paragraph' | 'heading') => {
    if (!section || notLive !== null || out.length >= MAX_FEATURE_RULES) return;
    const whole = source.replace(/\s+/g, ' ').trim();
    // DPH-2: a line of a template that nobody filled in (`WHEN <trigger> THEN …`) says nothing yet
    if (hasTemplatePlaceholder(whole)) return;
    const { ref, rest } = splitRuleRef(whole);
    if (!ref && isItalicNote(whole)) return;
    if (kind === 'paragraph' && !ref && withoutEnd(whole, '*_').endsWith(':')) return;
    if (/^!\[[^\]]*\]\([^)]*\)$/.test(whole)) return;
    const text = plainRuleText(rest).slice(0, FEATURE_RULE_MAX_CHARS).trim();
    if (!text && !ref) return;
    out.push({ ref, text, section, heading, line, endLine });
  };

  for (let i = start; i < lines.length; ) {
    const line = lines[i]!;
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && line.trim() === f[1]) fence = null;
      i++;
      continue;
    }
    if (f) {
      fence = f[1]!;
      i++;
      continue;
    }
    if (deep && i >= deep.of.end) deep = null;
    const h = HEADING.exec(line);
    const opened = h ? form?.requirements.get(i) : undefined;
    if (opened && section) {
      notLive = null;
      const { ref, title, story, heading: group, end } = opened;
      const isKept = out.length < MAX_FEATURE_RULES;
      const own: FeatureRule = { ref, text: title.slice(0, FEATURE_RULE_MAX_CHARS).trim(), section, heading: group, line: i, endLine: i + 1, kind: 'requirement', ...(story ? { story } : {}), ...(end > i + 1 ? { blockEnd: end } : {}) };
      unfilled = isKept && hasTemplatePlaceholder(h![2]!) ? own : null;
      if (isKept && !unfilled) out.push(own);
      heading = plainRuleText(h![2]!).slice(0, 200) || null;
      deep = { of: opened, at: !isKept ? -1 : unfilled ? out.length : out.length - 1, name: heading ?? '' };
      i++;
      continue;
    }
    if (h) {
      const level = h[1]!.length;
      const name = plainRuleText(h[2]!);
      if (notLive !== null && level <= notLive) notLive = null;
      if (level > 2 && notLive === null && isNotLiveHeading(name)) notLive = level;
      if (level <= 2) {
        section = sectionNamed(name);
        heading = null;
      } else if (section) {
        if (splitRuleRef(h[2]!.trim()).ref) push(h[2]!, i, i + 1, 'heading');
        heading = name.slice(0, 200) || null;
      }
      i++;
      continue;
    }
    if (!section || !line.trim()) {
      i++;
      continue;
    }
    const part = form?.parts.get(i);
    if (part === 'story' || part === 'label') {
      i++;
      continue;
    }
    if (part === 'criterion' && deep && notLive === null) {
      const { rule, end } = criterionAt(lines, i, deep.of);
      const isWritten = rule !== null && !hasTemplatePlaceholder(lines.slice(rule.line, rule.endLine).join(' '));
      if (isWritten && unfilled) out.push(unfilled);
      if (isWritten) unfilled = null;
      if (isWritten && deep.at >= 0 && out.length < MAX_FEATURE_RULES) out.push({ ...rule, section, heading: deep.name || null, kind: 'criterion', of: deep.at });
      i = end;
      continue;
    }
    if (/^\s*(?:>|\||<!--|<\/?[a-z])/i.test(line) || /^\s{0,3}(?:[-*_][ \t]*){3,}$/.test(line)) {
      i++;
      continue;
    }
    // a list item or a paragraph, with the lines that go on with it
    const item = ITEM.exec(line);
    if (!item && (isItalicNote(line.trim()) || isVariantLine(line))) {
      i++;
      continue;
    }
    const parts = [item ? item[2]! : line.trim()];
    let j = i + 1;
    while (j < lines.length) {
      const next = lines[j]!;
      if (isVariantLine(next)) {
        parts.push(parts.pop()!.replace(LINE_BREAK, '$1'));
        break;
      }
      if (!next.trim() || HEADING.test(next) || FENCE.test(next) || ITEM.test(next) || /^\s*(?:>|\|)/.test(next) || isItalicNote(next.trim())) break;
      // the editor writes a line break inside a rule as a backslash at the end of the line
      parts.push(parts.pop()!.replace(LINE_BREAK, '$1'), next.trim());
      j++;
    }
    // in a requirement with criteria a line without an id of its own is a note
    if (part !== 'note' || splitRuleRef(parts.join(' ').trim()).ref) push(parts.join(' '), i, j, item ? 'item' : 'paragraph');
    i = j;
  }
  return out;
}

// ── a requirement in full depth (DPH-1) ────────────────────────────────────

interface DeepRequirement {
  /** Its lasting number, or null while it has none (`### Requirement 2: …` has none on the page of a feature). */
  ref: string | null;
  title: string;
  story: string;
  level: number;
  /** The heading of the group it stands in, or null. */
  heading: string | null;
  /** The line after its last one that is not empty. */
  end: number;
  hasCriteria: boolean;
}

interface RequirementForm {
  /** By the line of their headings. */
  requirements: ReadonlyMap<number, DeepRequirement>;
  /** What the lines below them are; a line that is not there is read as anywhere else. */
  parts: ReadonlyMap<number, 'story' | 'label' | 'criterion' | 'note'>;
}

/** A requirement in full depth as its page has it, also one that nobody filled in yet: its heading and what stands below it. */
export interface RequirementBlock {
  /** The line of its heading, and the line after all that belongs to it. */
  line: number;
  end: number;
  ref: string | null;
  title: string;
}

/** The first line after the front matter of a page. */
function afterFrontMatter(lines: readonly string[]): number {
  if (!/^\ufeff?---[ \t]*$/.test(lines[0] ?? '')) return 0;
  const end = lines.findIndex((l, i) => i > 0 && /^---[ \t]*$/.test(l));
  return end > 0 ? end + 1 : 0;
}

/** The requirements in full depth of a feature document, in its order. */
export function requirementBlocksOf(markdown: string): RequirementBlock[] {
  if (!mayHaveRequirementForm(markdown)) return [];
  const lines = markdown.split(/\r?\n/);
  return [...formOf(lines, afterFrontMatter(lines)).requirements].map(([line, { ref, title, end }]) => ({ line, end, ref, title })).sort((a, b) => a.line - b.line);
}

const indentOf = (line: string): number => /^\s*/.exec(line)![0].replace(/\t/g, '    ').length;
/** A line that belongs to the paragraph above it: nothing else begins there. */
const goesOn = (line: string | undefined): line is string =>
  line !== undefined && line.trim() !== '' && !HEADING.test(line) && !FENCE.test(line) && !ITEM.test(line) && !/^\s*(?:>|\||<!--|<\/?[a-z]|!\[)/i.test(line) && !isItalicNote(line.trim()) && !isVariantLine(line);

/** The lines of a requirement's story, from its label to its last line, or null. */
function storyLinesOf(lines: readonly string[], rule: FeatureRule): { line: number; end: number } | null {
  const end = rule.blockEnd ?? rule.endLine;
  const line = lines.findIndex((l, i) => i > rule.line && i < end && storyLineOf(l) !== null);
  if (line < 0) return null;
  let to = line + 1;
  if (storyLineOf(lines[line]!) === '') while (to < end && !lines[to]!.trim()) to++;
  while (to < end && goesOn(lines[to])) to++;
  return { line, end: to };
}

/**
 * Where a feature document has requirements in full depth. A heading below one of the two sections is one when a user
 * story or **Acceptance Criteria** follows it before the next heading that is not below it: the heading with an id we are
 * in, else the nearest one. It ends at the next requirement, or at a heading that is not below it.
 */
function formOf(lines: readonly string[], start: number): RequirementForm {
  const requirements = new Map<number, DeepRequirement>();
  const parts = new Map<number, 'story' | 'label' | 'criterion' | 'note'>();
  let isIn = false;
  let notLive: number | null = null;
  let fence: string | null = null;
  /** The headings above this line, outermost first. */
  let above: Array<{ line: number; level: number; name: string }> = [];
  /** The requirement we are in: one in full depth, or a heading with an id that may turn out to be one. */
  let open: { line: number; level: number } | null = null;
  let zone: 'criteria' | 'other' = 'other';
  /** Whether the criteria of this zone have the numbers of a list. */
  let isNumbered = false;
  let last = -1;

  const close = () => {
    const own = open && requirements.get(open.line);
    if (own) own.end = Math.max(last, open!.line) + 1;
    open = null;
    zone = 'other';
  };
  /** The requirement that a story or the criteria on this line belong to; it is one in full depth from here on. */
  const ownerAt = (level: number | null): DeepRequirement | null => {
    let at = open;
    if (!at) {
      const own = (level === null ? undefined : above.findLast((h) => h.level < level)) ?? above.at(-1);
      if (!own?.name) return null;
      at = { line: own.line, level: own.level };
      open = at;
    }
    const known = requirements.get(at.line);
    if (known) return known;
    const words = HEADING.exec(lines[at.line]!)![2]!.trim();
    const { ref, rest } = splitRuleRef(words);
    const named = ref ? null : requirementHeadingOf(plainRuleText(words));
    const own: DeepRequirement = {
      ref: ref ?? (named && isStableRequirementId(named.id) ? named.id : null),
      title: named ? named.title : plainRuleText(rest),
      story: '',
      level: at.level,
      heading: above.findLast((h) => h.level < at.level)?.name.slice(0, 200) || null,
      end: at.line + 1,
      hasCriteria: false,
    };
    requirements.set(at.line, own);
    return own;
  };

  for (let i = start; i < lines.length; i++) {
    const line = lines[i]!;
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && line.trim() === f[1]) fence = null;
      last = i;
      continue;
    }
    if (f) {
      fence = f[1]!;
      last = i;
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      const level = h[1]!.length;
      const name = plainRuleText(h[2]!);
      if (level <= 2) {
        close();
        isIn = sectionNamed(name) !== null;
        above = [];
        notLive = null;
        continue;
      }
      if (!isIn) continue;
      if (notLive !== null && level <= notLive) notLive = null;
      if (notLive === null && isNotLiveHeading(name)) notLive = level;
      if (notLive !== null) {
        if (open && level <= open.level) close();
        zone = 'other';
        last = i;
        continue;
      }
      if (isWholeCriteriaHeading(name)) {
        const own = ownerAt(level);
        if (own) {
          own.hasCriteria = true;
          zone = 'criteria';
          isNumbered = false;
          last = i;
        }
        continue;
      }
      if (splitRuleRef(h[2]!.trim()).ref || isStableRequirementId(requirementHeadingOf(name)?.id ?? '')) {
        close();
        open = { line: i, level };
      } else if (open && level <= open.level) close();
      else zone = 'other';
      above = [...above.filter((a) => a.level < level), { line: i, level, name }];
      last = i;
      continue;
    }
    if (!isIn || notLive !== null || !line.trim()) continue;
    last = i;
    const said = storyLineOf(line);
    if (said !== null) {
      const own = ownerAt(null);
      const story = [said];
      parts.set(i, 'story');
      let j = i + 1;
      // a label alone: the story is the paragraph after it
      if (!said) while (j < lines.length && !lines[j]!.trim()) j++;
      for (; goesOn(lines[j]) && storyLineOf(lines[j]!) === null && !isWholeCriteriaLabel(lines[j]!); j++) {
        story.push(story.pop()!.replace(LINE_BREAK, '$1'), lines[j]!.trim());
        parts.set(j, 'story');
      }
      if (own && !hasTemplatePlaceholder(story.join(' '))) own.story ||= plainRuleText(story.join(' ')).slice(0, FEATURE_RULE_MAX_CHARS).trim();
      i = last = j - 1;
      zone = 'other';
      continue;
    }
    if (isWholeCriteriaLabel(line)) {
      const own = ownerAt(null);
      if (own) {
        own.hasCriteria = true;
        zone = 'criteria';
        isNumbered = false;
        parts.set(i, 'label');
      }
      continue;
    }
    if (!open) continue;
    const item = zone === 'criteria' ? ITEM.exec(line) : null;
    const hasNumber = /^\s*\d/.test(line);
    // a bullet with an id of its own, below criteria that are numbered, is a rule of one line that somebody wrote there
    parts.set(i, item && (hasNumber || !isNumbered || !splitRuleRef(item[2]!).ref) ? 'criterion' : 'note');
    if (item && hasNumber) isNumbered = true;
  }
  close();
  // without criteria its other lines are what they were: rules of one line
  for (const [line, own] of requirements) {
    if (own.hasCriteria) continue;
    for (let i = line; i < own.end; i++) if (parts.get(i) === 'note') parts.delete(i);
  }
  // and so they are below a heading with an id that is none in full depth
  const inside = new Set([...requirements].flatMap(([line, own]) => Array.from({ length: own.end - line }, (_, n) => line + n)));
  for (const [line, part] of parts) if (part === 'note' && !inside.has(line)) parts.delete(line);
  return { requirements, parts };
}

/**
 * One item of a requirement's criteria, with the line after all that belongs to it. Its text is the item up to the first
 * table, picture, code or line in italics below it, the lists inside it too, as the page of a change is read.
 */
function criterionAt(lines: readonly string[], at: number, of: DeepRequirement): { rule: Omit<FeatureRule, 'section' | 'heading'> | null; end: number } {
  const item = ITEM.exec(lines[at]!)!;
  const base = indentOf(lines[at]!);
  const words = [item[2]!];
  let endLine = at + 1;
  let end = at + 1;
  let isText = true;
  let isBlank = false;
  let fence: string | null = null;
  for (let i = at + 1; i < of.end; i++) {
    const line = lines[i]!;
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && line.trim() === f[1]) fence = null;
      end = i + 1;
      continue;
    }
    if (!line.trim()) {
      isBlank = true;
      continue;
    }
    if (HEADING.test(line)) break;
    if (indentOf(line) < base + 2 && (isBlank || ITEM.test(line) || f || /^\s*(?:>|\||<!--|<\/?[a-z])/i.test(line))) break;
    if (f) fence = f[1]!;
    end = i + 1;
    if (isText && !f && !/^\s*(?:>|\||<!--|<\/?[a-z]|!\[)/i.test(line) && !isItalicNote(line.trim()) && !isVariantLine(line)) {
      words.push(words.pop()!.replace(LINE_BREAK, '$1'), line.trim());
      endLine = i + 1;
    } else {
      isText = false;
      words.push(words.pop()!.replace(LINE_BREAK, '$1'));
    }
    isBlank = false;
  }
  const whole = words.join(' ').replace(/\s+/g, ' ').trim();
  const written = splitCriterionId(whole);
  const kept = written.id ? { ref: written.id, rest: written.rest } : splitRuleRef(whole);
  if (!kept.ref && isItalicNote(whole)) return { rule: null, end };
  const text = plainRuleText(kept.rest).slice(0, FEATURE_RULE_MAX_CHARS).trim();
  const number = /^\s*(\d{1,4})[.)]/.exec(lines[at]!)?.[1];
  const ref = kept.ref ?? (of.ref && number ? criterionIdFor(of.ref, Number(number)) : null);
  if (!text && !kept.ref) return { rule: null, end };
  return { rule: { ref, text, line: at, endLine, ...(end > endLine ? { blockEnd: end } : {}) }, end };
}

// ── two wordings ───────────────────────────────────────────────────────────

const words = (text: string): string[] => ruleKey(text).match(/[\p{L}\p{N}]+/gu) ?? [];

function dice(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const left = new Map<string, number>();
  for (const w of a) left.set(w, (left.get(w) ?? 0) + 1);
  let shared = 0;
  for (const w of b) {
    const n = left.get(w) ?? 0;
    if (n === 0) continue;
    left.set(w, n - 1);
    shared++;
  }
  return (2 * shared) / (a.length + b.length);
}

function pairsOf(text: string): string[] {
  const chars = [...words(text).join(' ')];
  const out: string[] = [];
  for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i]! + chars[i + 1]!);
  return out;
}

/** How alike two wordings are, 0 to 1: the words they share, or the pairs of letters (scripts written without spaces). */
export function ruleSimilarity(a: string, b: string): number {
  if (ruleKey(a) === ruleKey(b)) return 1;
  return Math.max(dice(words(a), words(b)), 0.9 * dice(pairsOf(a), pairsOf(b)));
}

const numbersOf = (text: string): string => (text.match(/\p{N}+(?:[.,]\p{N}+)*/gu) ?? []).join(' ');

/** Whether an edit only touched up the words: the same numbers, and nearly the same words (a typing error, a comma). */
export function isTouchUp(before: string, after: string): boolean {
  return numbersOf(before) === numbersOf(after) && ruleSimilarity(before, after) >= 0.85;
}

/** Two readings that share this much are the same rule in other words. */
const SAME_RULE = 0.5;
/** The one rule left between the same two neighbours is the same rule, when it shares at least this much. */
const SAME_PLACE = 0.2;
/** Most unmatched rules of each side compared word by word. */
const COMPARE_MAX = 300;

export interface RuleMatchInput {
  ref: string | null;
  text: string;
  section: FeatureRuleSection;
  kind?: FeatureRule['kind'];
  /** Of a criterion: its requirement, by its index in the same list. */
  of?: number;
}

/** The words that nearly every criterion has, in every language of the specs: two that share only these have nothing in common. */
const FORM_WORDS = new Set(
  ('a an and are as at be by for has have if in is it its of on or shall system than that the then there this to when where which while with not '
    + 'als am an auf bei das dass dem den der die ein eine einen einer es für im ist mit muss müssen oder sein sich sie sind und von während wenn wird zu system '
    + 'alors au avec ce de des doit du en est et la le les lorsque lorsqu il pour quand que qui sa se si son sur système un une').split(' '),
);
/** The words of a text that say what it is about: without those that nearly every criterion has. */
export const tellingWordsOf = (text: string): string[] => words(text).filter((w) => !FORM_WORDS.has(w));
const tellingOf = (text: string): string => {
  return tellingWordsOf(text).join(' ') || text;
};

/** How alike two rules are when one is a criterion, whose form alone makes any two half the same (`WHEN … THEN THE system SHALL …`). */
const criterionLikeness = (a: string, b: string): number => (ruleKey(a) === ruleKey(b) ? 1 : ruleSimilarity(tellingOf(a), tellingOf(b)));

/** Whether a rule's number is the one of a criterion (`AC-MAT-001.2`): it is counted in a list, so it can move to another line. */
const isCriterionNumber = (ref: string | null): boolean => ref !== null && ref.startsWith('AC-');

/** The criteria of each requirement of a list, by the index of the requirement. */
function criteriaByRequirement(rules: readonly RuleMatchInput[]): Map<number, number[]> {
  const out = new Map<number, number[]>();
  rules.forEach((r, i) => {
    if (r.of === undefined) return;
    const list = out.get(r.of);
    if (list) list.push(i);
    else out.set(r.of, [i]);
  });
  return out;
}

/**
 * Of a rule of one line that became a requirement in full depth with its number, or the other way round: the criterion
 * that says what the line says. What hangs on a rule (evidence, a check, a test) was said of its words, so it goes with
 * them and not with the title that has the number now. Its place in `criteria`, or null when the title says it itself.
 */
export function criterionThatSays(line: { text: string }, title: { text: string }, criteria: ReadonlyArray<{ text: string }>): number | null {
  let best: { at: number; alike: number } | null = null;
  criteria.slice(0, COMPARE_MAX).forEach((criterion, at) => {
    const alike = criterionLikeness(line.text, criterion.text);
    if (!best || alike > best.alike) best = { at, alike };
  });
  const { at, alike } = best ?? { at: -1, alike: 0 };
  return alike >= SAME_RULE || (alike >= SAME_PLACE && alike >= criterionLikeness(line.text, title.text)) ? at : null;
}

/**
 * Which rule of `before` each rule of `after` is: its index, or -1 for a new one. By stable id, then by the same words
 * (in order, so two equal lines keep their places), then by likeness: the most alike pairs first, never two rules with
 * different ids, and none of `gone` (rules a finished spec removes or replaces: what now stands there is another rule).
 *
 * The criteria of one requirement are matched among themselves first: by their words, by likeness, and then by their
 * number, because a list can be numbered anew.
 */
export function matchFeatureRules(before: readonly RuleMatchInput[], after: readonly RuleMatchInput[], gone: ReadonlySet<number> = new Set()): number[] {
  const out = after.map(() => -1);
  const taken = new Set<number>();
  const take = (a: number, b: number) => {
    out[a] = b;
    taken.add(b);
  };
  const byRef = new Map<string, number>();
  before.forEach((r, i) => {
    if (r.ref && !isCriterionNumber(r.ref) && !byRef.has(r.ref)) byRef.set(r.ref, i);
  });
  const [oldCriteria, newCriteria] = [criteriaByRequirement(before), criteriaByRequirement(after)];
  const telling = new Map<RuleMatchInput, string>();
  const tellingWords = (r: RuleMatchInput): string => telling.get(r) ?? telling.set(r, tellingOf(r.text)).get(r)!;
  after.forEach((r, a) => {
    const b = r.ref ? byRef.get(r.ref) : undefined;
    if (b === undefined || taken.has(b) || out[a] !== -1) return;
    const [isTitle, wasTitle] = [r.kind === 'requirement', before[b]!.kind === 'requirement'];
    const says = (line: RuleMatchInput, title: RuleMatchInput, criteria: readonly number[] = [], rules: readonly RuleMatchInput[]): number | undefined =>
      criteria[criterionThatSays(line, title, criteria.map((i) => rules[i]!)) ?? -1];
    if (isTitle && !wasTitle) take(says(before[b]!, r, newCriteria.get(a), after) ?? a, b);
    else if (!isTitle && wasTitle) take(a, says(r, before[b]!, oldCriteria.get(b), before) ?? b);
    else take(a, b);
  });
  if (oldCriteria.size > 0 && newCriteria.size > 0) matchCriteria();
  const isNumbered = (ref: string | null) => ref !== null && !isCriterionNumber(ref);
  const mayPair = (a: number, b: number) => !(isNumbered(after[a]!.ref) && isNumbered(before[b]!.ref) && after[a]!.ref !== before[b]!.ref);
  // the same words: in the same section first, then anywhere (a rule moved to the other section); where a requirement and one of
  // its criteria say the same, a line was the criterion and a title the title
  const isTitleToo = (a: number, b: number) => (after[a]!.kind === 'requirement') === (before[b]!.kind === 'requirement');
  for (const [sameSection, sameKind] of [[true, true], [true, false], [false, true], [false, false]] as const) {
    const byKey = new Map<string, number[]>();
    before.forEach((r, i) => {
      if (taken.has(i)) return;
      const key = `${sameSection ? r.section : ''}\u0000${ruleKey(r.text)}`;
      const list = byKey.get(key);
      if (list) list.push(i);
      else byKey.set(key, [i]);
    });
    after.forEach((r, a) => {
      if (out[a] !== -1) return;
      const list = byKey.get(`${sameSection ? r.section : ''}\u0000${ruleKey(r.text)}`);
      const at = list?.findIndex((b) => !taken.has(b) && mayPair(a, b) && (!sameKind || isTitleToo(a, b))) ?? -1;
      if (at >= 0) take(a, list![at]!);
    });
  }
  // the rest by likeness
  const newOnes = after.map((_, a) => a).filter((a) => out[a] === -1).slice(0, COMPARE_MAX);
  const oldOnes = before.map((_, b) => b).filter((b) => !taken.has(b) && !gone.has(b)).slice(0, COMPARE_MAX);
  const pairs: Array<{ a: number; b: number; s: number }> = [];
  const alikeOf = (a: number, b: number): number =>
    after[a]!.of === undefined && before[b]!.of === undefined ? ruleSimilarity(before[b]!.text, after[a]!.text) : ruleSimilarity(tellingWords(before[b]!), tellingWords(after[a]!));
  for (const a of newOnes) {
    for (const b of oldOnes) {
      if (!mayPair(a, b)) continue;
      const s = alikeOf(a, b);
      if (s >= SAME_RULE) pairs.push({ a, b, s: s + (isTitleToo(a, b) ? 0.25 : 0) });
    }
  }
  pairs.sort((x, y) => y.s - x.s || Math.abs(x.a - x.b) - Math.abs(y.a - y.b) || x.a - y.a || x.b - y.b);
  for (const { a, b } of pairs) if (out[a] === -1 && !taken.has(b)) take(a, b);
  // alone between the same neighbours: rewritten in place
  for (const a of newOnes) {
    if (out[a] !== -1) continue;
    const prev = a === 0 ? -1 : out[a - 1]!;
    const next = a === after.length - 1 ? before.length : out[a + 1]!;
    if ((a > 0 && prev === -1) || next === -1 || next - prev !== 2) continue;
    const b = prev + 1;
    if (taken.has(b) || gone.has(b) || !mayPair(a, b) || before[b]!.section !== after[a]!.section) continue;
    if (alikeOf(a, b) >= SAME_PLACE) take(a, b);
  }
  return out;

  /** The criteria of each requirement that is in both. */
  function matchCriteria(): void {
    const titles = new Map<string, number>();
    before.forEach((r, i) => {
      if (r.kind === 'requirement' && !titles.has(ruleKey(r.text))) titles.set(ruleKey(r.text), i);
    });
    for (const [title, criteria] of newCriteria) {
      const own = after[title]!;
      const was = out[title] !== -1 ? out[title]! : own.ref ? (byRef.get(own.ref) ?? -1) : (titles.get(ruleKey(own.text)) ?? -1);
      const free = () => (oldCriteria.get(was) ?? []).filter((b) => !taken.has(b));
      const waiting = () => criteria.filter((a) => out[a] === -1);
      if (free().length === 0) continue;
      const byWords = new Map<string, number[]>();
      for (const b of free()) byWords.set(ruleKey(before[b]!.text), [...(byWords.get(ruleKey(before[b]!.text)) ?? []), b]);
      // two with the same words: each the one with its own number first
      const sameRef = (a: number, list: readonly number[]) => list.find((b) => !taken.has(b) && before[b]!.ref === after[a]!.ref);
      for (const isOwnNumber of [true, false]) {
        for (const a of waiting()) {
          const list = byWords.get(ruleKey(after[a]!.text)) ?? [];
          const b = isOwnNumber ? sameRef(a, list) : list.find((one) => !taken.has(one));
          if (b !== undefined) take(a, b);
        }
      }
      const alike: Array<{ a: number; b: number; s: number }> = [];
      const left = free().filter((b) => !gone.has(b)).slice(0, COMPARE_MAX);
      for (const a of waiting().slice(0, COMPARE_MAX)) {
        for (const b of left) {
          const isSame = after[a]!.ref !== null && after[a]!.ref === before[b]!.ref;
          const s = ruleSimilarity(tellingWords(before[b]!), tellingWords(after[a]!));
          if (s >= SAME_RULE) alike.push({ a, b, s: s + (isSame ? 0.25 : 0) });
        }
      }
      alike.sort((x, y) => y.s - x.s || x.a - y.a || x.b - y.b);
      for (const { a, b } of alike) if (out[a] === -1 && !taken.has(b)) take(a, b);
      for (const a of waiting()) {
        const b = after[a]!.ref === null ? undefined : sameRef(a, free());
        if (b !== undefined && !gone.has(b)) take(a, b);
      }
    }
  }
}

// ── where a change stands ──────────────────────────────────────────────────

/** What a spec's criterion does to a rule of a feature: new words, another rule in its place, or nothing any more. */
export const RULE_CHANGE_ACTIONS = ['change', 'replace', 'remove'] as const;
export type RuleChangeAction = (typeof RULE_CHANGE_ACTIONS)[number];

/** Where a spec's rules stand: `planned` (open), `in_work` (its work items started), `finished`, `canceled`. */
export const SPEC_RULE_STATES = ['planned', 'in_work', 'finished', 'canceled'] as const;
export type SpecRuleState = (typeof SPEC_RULE_STATES)[number];

const STARTED: ReadonlySet<FinishItemStatus> = new Set(['in_progress', 'in_review', 'done']);

/**
 * Where the rules of a spec stand, from its workflow and work items, never typed: finished as {@link specFinished};
 * canceled when it was deleted, or when it has work items and all of them are Canceled; in work once one of them was
 * started, or when it was finished before and opened again; else planned. `items` may hold each status once.
 */
export function specRuleState(spec: { workflow: FinishWorkflow; items: readonly { status: FinishItemStatus }[]; deleted: boolean; finishCount?: number }): SpecRuleState {
  if (spec.deleted) return 'canceled';
  if (specFinished(spec.workflow, spec.items)) return 'finished';
  if (spec.items.length > 0 && spec.items.every((i) => i.status === 'canceled')) return 'canceled';
  if ((spec.finishCount ?? 0) > 0 || spec.items.some((i) => STARTED.has(i.status))) return 'in_work';
  return 'planned';
}

/**
 * Whether new words of a rule are the words a finished spec asked for, not a typing error put right while the spec's
 * suggestion still waits: another number, other words, or closer to the criterion than before.
 */
export function wordingLanded(input: { before: string; after: string; wording: string | null }): boolean {
  if (ruleKey(input.before) === ruleKey(input.after)) return false;
  if (!isTouchUp(input.before, input.after)) return true;
  return input.wording !== null && ruleSimilarity(input.after, input.wording) > ruleSimilarity(input.before, input.wording);
}

/** Whether a rule already says what a criterion asks (someone wrote it before the spec was finished). */
export function saysWording(text: string, wording: string | null): boolean {
  return wording !== null && isTouchUp(wording, text);
}

// ── the agent ──────────────────────────────────────────────────────────────

/** One line of a feature a finished spec changes, as the feature update's prompt names it. */
export interface FeatureUpdateRule {
  ref: string | null;
  text: string;
  action: RuleChangeAction;
  criterionId: string;
  reason: string | null;
}

/**
 * A feature update's answer without the changes of rules nobody linked (IMP-3 step 5): when a person said which rules a
 * spec changes, every other rule of the feature comes back word for word. A rule the agent reworded gets its own lines
 * again and one it dropped is put back after the rule before it; rules it added, and everything outside the two
 * sections, stay as it answered. `linked` holds the texts of the rules the spec may change: with a requirement in full
 * depth its criteria too.
 */
export function keepUnlinkedRules(base: string, reply: string, linked: readonly { ref: string | null; text: string }[]): { markdown: string; kept: number } {
  const before = parseFeatureRules(base);
  const may = before.map((r) => linked.some((l) => (l.ref && r.ref ? l.ref === r.ref : ruleKey(l.text) === ruleKey(r.text))));
  // who may change a requirement may change its criteria
  before.forEach((r, i) => {
    if (r.of !== undefined && may[r.of]) may[i] = true;
  });
  const baseLines = base.replace(/\r\n?/g, '\n').split('\n');
  const lines = reply.replace(/\r\n?/g, '\n').split('\n');
  const after = parseFeatureRules(lines.join('\n'));
  const matched = matchFeatureRules(before, after);
  const at = new Map<number, number>();
  matched.forEach((b, a) => {
    if (b >= 0) at.set(b, a);
  });
  /** What to do at a line of the answer: `remove` lines from there, then `insert` these. */
  const edits: Array<{ line: number; remove: number; insert: string[]; order: number }> = [];
  const endOf = (rule: FeatureRule): number => rule.blockEnd ?? rule.endLine;
  /** The lines of a rule as they were, in place of what the answer made of them. */
  const linesBack = (rule: FeatureRule, now: FeatureRule, order: number) => {
    const own = (r: FeatureRule) => ({ line: r.line, remove: (r.kind === 'requirement' ? r.endLine : endOf(r)) - r.line });
    const back = [{ ...own(now), insert: baseLines.slice(rule.line, rule.line + own(rule).remove), order }];
    const was = rule.kind === 'requirement' && rule.story !== now.story ? storyLinesOf(baseLines, rule) : null;
    if (!was) return back;
    const is = storyLinesOf(lines, now);
    const story = baseLines.slice(was.line, was.end);
    return [...back, is ? { line: is.line, remove: is.end - is.line, insert: story, order } : { line: now.endLine, remove: 0, insert: ['', ...story], order }];
  };
  let kept = 0;
  before.forEach((rule, b) => {
    if (may[b]) return;
    const a = at.get(b);
    if (a !== undefined) {
      const now = after[a]!;
      if (now.text === rule.text && now.ref === rule.ref && (!rule.story || now.story === rule.story)) return;
      edits.push(...linesBack(rule, now, b));
      kept++;
      return;
    }
    // with its requirement, when that comes back as well
    if (rule.of !== undefined && !at.has(rule.of)) return;
    const own = baseLines.slice(rule.line, endOf(rule));
    // dropped: back after the nearest rule before it that is still there, else before the nearest one after it
    let place: number | null = null;
    const isBeside = (other: number) => before[other]!.section === rule.section && before[other]!.of === rule.of && at.has(other);
    for (let p = b - 1; p >= 0 && place === null; p--) if (isBeside(p)) place = endOf(after[at.get(p)!]!);
    for (let n = b + 1; n < before.length && place === null; n++) if (isBeside(n)) place = after[at.get(n)!]!.line;
    // the only criterion of its requirement that is left: at the end of it
    if (place === null && rule.of !== undefined && at.has(rule.of)) place = endOf(after[at.get(rule.of)!]!);
    if (place === null) {
      const heading = lines.findIndex((l) => {
        const h = HEADING.exec(l);
        return h !== null && h[1]!.length <= 2 && SECTION_OF.some(([id, re]) => id === rule.section && re.test(plainRuleText(h[2]!)));
      });
      if (heading < 0) return;
      place = heading + 1;
      own.unshift('');
    }
    // a paragraph stands alone; a list item joins the list
    const insert = ITEM.test(own.find((l) => l.trim()) ?? '') ? own : ['', ...own.filter((l, i) => i > 0 || l.trim()), ''];
    if (rule.kind === 'requirement') {
      if (!lines[place - 1]?.trim()) insert.shift();
      if (!lines[place]?.trim()) insert.pop();
    }
    edits.push({ line: place, remove: 0, insert, order: b });
    kept++;
  });
  edits.sort((x, y) => y.line - x.line || y.order - x.order);
  for (const e of edits) lines.splice(e.line, e.remove, ...e.insert);
  return { markdown: lines.join('\n'), kept };
}

/**
 * What a prompt calls each rule it lists, and what the agent answers with: the rule's own id where no other listed rule
 * has it, else `#` and its place. An id ends with a number of its own (REQ-LIF-009), so a list that numbered its rules
 * as well got back 9 for the rule in place 23: the change went to another rule.
 */
export function ruleNames(rules: ReadonlyArray<{ ref?: string | null }>): string[] {
  const times = new Map<string, number>();
  for (const { ref } of rules) if (ref) times.set(ref.toUpperCase(), (times.get(ref.toUpperCase()) ?? 0) + 1);
  return rules.map(({ ref }, i) => (ref && times.get(ref.toUpperCase()) === 1 ? ref : `#${i + 1}`));
}

/** A rule as a prompt lists it: its name, and its id where the name does not say it. */
export const namedRuleLine = (name: string, ref: string | null | undefined, text: string): string => `${name}: ${ref && ref !== name ? `${ref}: ` : ''}${text}`;

/** What every such prompt says of the names. */
export const RULE_NAMES_PROMPT = 'Each rule starts with its name: its id, or # and a number. Name a rule by exactly that, never by its place in the list.';
/** The same, and with requirements in full depth among the rules (DPH-1) what belongs to what. */
export const ruleNamesPrompt = (rules: ReadonlyArray<Pick<FeatureRule, 'kind'>>): string =>
  rules.some((r) => r.kind === 'criterion')
    ? `${RULE_NAMES_PROMPT} A rule such as AC-ABC-001.2 is a criterion of the requirement listed above it, REQ-ABC-001: the title of a requirement says only what its criteria are about, so name the criterion and not the title.`
    : RULE_NAMES_PROMPT;

/**
 * The place of the rule an answer names, or null when it names none of them. A number alone is the end of an id or a
 * place without one, and counts only when it can be one rule.
 */
export function ruleNamed(names: readonly string[], said: unknown): number | null {
  const at = (is: (name: string) => boolean): number | null => {
    const found = names.flatMap((name, i) => (is(name) ? [i] : []));
    return found.length === 1 ? found[0]! : null;
  };
  const words = typeof said === 'number' ? String(said) : typeof said === 'string' ? said.trim().replace(/[:.]$/, '') : '';
  if (!words) return null;
  const exact = at((name) => name.toUpperCase() === words.toUpperCase());
  if (exact !== null || !/^\d{1,6}$/.test(words)) return exact;
  return at((name) => Number(/(?<!\d)\d+$/.exec(name)?.[0] ?? Number.NaN) === Number(words));
}

/** Most rules a drafting prompt lists for the agent to name (the others have no name, so none can be proposed). */
export const RULE_CHANGES_PROMPT_RULES = 200;
/** Most changes one draft may propose. */
export const RULE_CHANGES_MAX = 50;
/** The tag of the fenced block they are in. */
export const RULE_CHANGES_LANGUAGE = 'rule-changes';

/** What a drafting answer says a criterion does to the rule at that place in the prompt's list. */
export interface DraftedRuleChange {
  criterion: string;
  /** Its place in the prompt's list, the first is 1. */
  rule: number;
  action: RuleChangeAction;
  reason: string | null;
}

/**
 * The changes of rules in an answer: the last fenced block tagged `rule-changes`, one JSON object a line. Lines that are
 * not such an object, a rule the prompt did not list, a removal without a reason and the same pair again are left out.
 * `names`: what the prompt called its rules (`ruleNames`).
 */
export function parseRuleChanges(body: string | null, names: readonly string[]): DraftedRuleChange[] {
  if (body === null) return [];
  const out: DraftedRuleChange[] = [];
  const seen = new Set<string>();
  for (const line of body.split('\n')) {
    if (out.length >= RULE_CHANGES_MAX) break;
    const l = line.trim().replace(/,$/, '');
    if (!l.startsWith('{')) continue;
    let item: Record<string, unknown>;
    try {
      item = JSON.parse(l) as Record<string, unknown>;
    } catch {
      continue;
    }
    const { criterion, action, reason } = item;
    const rule = (ruleNamed(names, item.rule) ?? -1) + 1;
    if (typeof criterion !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,31}$/.test(criterion)) continue;
    if (rule === 0) continue;
    if (typeof action !== 'string' || !(RULE_CHANGE_ACTIONS as readonly string[]).includes(action)) continue;
    const why = typeof reason === 'string' ? reason.replace(/\s+/g, ' ').trim().slice(0, 1_000) : '';
    if (action === 'remove' && !why) continue;
    const key = `${criterion}\u0000${rule}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ criterion, rule, action: action as RuleChangeAction, reason: why || null });
  }
  return out;
}
