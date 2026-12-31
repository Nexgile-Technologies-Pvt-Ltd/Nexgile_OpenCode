/**
 * DPH-1: what a finished change puts on the page of its feature: the requirements of its requirements document as they are
 * written there, with their stories, their criteria and the numbers of these, not a line for each.
 *
 * - What the page says already is not put there again, and neither is what an earlier finish of the change brought: a change
 *   finished twice adds nothing. A criterion that people linked with a rule of a feature changes that rule there
 *   (`FeatureUpdateRule`) and is not repeated.
 * - A requirement that is on the page already (the change brought it before, or both have its number or its title) gets the
 *   criteria that it does not have yet, below the ones it has. Of a criterion that it has with other words, the words change.
 * - Every other requirement is new, below the last one of the page. It keeps a lasting number of its own when no other
 *   requirement ever had it; the platform gives the others theirs. On a page whose template nobody filled in, the first one
 *   takes the place of the example and its number.
 *
 * It says what to do and changes nothing: platform-api makes suggestions of it (`specs/finished-requirements.ts`). Pure and
 * browser-safe.
 */
import { EARS_LANGUAGES, labelled, SPEC_LANGUAGES, type SpecLanguage } from './ears-languages.ts';
import { builtInFeatureTemplate } from './feature-template.ts';
import { featureRuleSectionOf, isNotLiveHeading, matchFeatureRules, parseFeatureRules, plainRuleText, requirementBlocksOf, ruleKey, ruleSimilarity, type FeatureRule, type RequirementBlock, type RuleChangeAction } from './feature-rules.ts';
import { parseRequirements } from './grammar/spec/requirements.ts';
import { hasTemplatePlaceholder } from './placeholders.ts';
import { countedCriteria, splitCriterionId } from './requirement-form.ts';
import { criterionIdFor, isStableRequirementId, parseStableCriterionId } from './requirement-ids.ts';
import { wordsOf } from './source-anchors.ts';
import { STARTER_TEXTS } from './starter-texts.ts';

/** A criterion of the change, as its document has it. */
interface OwnCriterion {
  /** Its id there (`2.3`, `AC-MAT-004.3`; the second one with an id `2.3~2`), and its number below its requirement. */
  id: string;
  number: number;
  text: string;
  /** Its lines within the block, and those that belong to it below its words (a note of how it is measured, a list). */
  from: number;
  to: number;
}

/** A requirement of the change's requirements document. */
export interface OwnRequirement {
  /** Its id there: `2`, `REQ-MAT-004`. */
  id: string;
  title: string;
  /** Its lines, from its heading on. */
  lines: readonly string[];
  criteria: readonly OwnCriterion[];
}

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(?![ \t])(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const linesOf = (markdown: string): string[] => markdown.replace(/\r\n?/g, '\n').split('\n');
const numberOf = (criterionId: string): number => Number(/(\d+)$/.exec(criterionId)?.[1] ?? 0);
/** Tells apart what a document gives one id twice: the second one is `2~2`, as its place is called elsewhere. */
const apart = () => {
  const seen = new Map<string, number>();
  return (id: string): string => {
    const nth = (seen.get(id) ?? 0) + 1;
    seen.set(id, nth);
    return nth === 1 ? id : `${id}~${nth}`;
  };
};

/**
 * The requirements of a requirements document, each with its lines. Its criteria are read as the page of a feature is, so
 * that the words of one are the same in both places; those written without a list (`1.2 WHEN …`) as only this document has them.
 * What the template left there and nobody filled in is none.
 */
export function requirementsOfChange(markdown: string): OwnRequirement[] {
  const lines = linesOf(countedCriteria(markdown));
  const requirementId = apart();
  const criterionId = apart();
  return parseRequirements(markdown).requirements.flatMap((r) => {
    const own = lines.slice(r.line - 1, r.endLine);
    const listed = parseFeatureRules(['## Requirements', ...own].join('\n')).flatMap((rule, i, all) => (rule.kind === 'criterion' && all[rule.of!]!.line === 1 ? [{ rule, from: rule.line - 1, to: (rule.blockEnd ?? rule.endLine) - 1 }] : []));
    const criteria =
      listed.length > 0
        ? listed.map(({ rule, from, to }, i): OwnCriterion => {
            const written = rule.ref && parseStableCriterionId(rule.ref);
            const number = written ? written.item : Number(/^\s*(\d{1,4})[.)]/.exec(own[from]!)?.[1] ?? i + 1);
            return { id: criterionId(written ? rule.ref! : criterionIdFor(r.id, number)), number, text: rule.text, from, to };
          })
        : r.criteria.filter((c) => c.line >= r.line && c.line <= r.endLine).map((c): OwnCriterion => ({ id: criterionId(c.id), number: numberOf(c.id), text: plainRuleText(c.text), from: c.line - r.line, to: c.endLine - r.line + 1 }));
    const id = requirementId(r.id);
    const isWritten = criteria.length > 0 ? criteria.some((c) => !hasTemplatePlaceholder(own.slice(c.from, c.to).join(' '))) : !hasTemplatePlaceholder(r.title);
    return isWritten ? [{ id, title: r.title.trim(), lines: own, criteria }] : [];
  });
}

// ── which feature a requirement belongs to ─────────────────────────────────

/** A feature that the change is for. */
export interface ChangedFeature {
  id: string;
  title: string;
  markdown: string;
  /** The requirements of the change that were suggested here before, by their ids there. */
  brought: ReadonlySet<string>;
  /** The criteria of the change that change a rule of this feature. */
  linked: ReadonlySet<string>;
}

const prefixOf = (id: string): string | null => (isStableRequirementId(id) ? id.replace(/^REQ-|-\d+$/gi, '') : null);

/**
 * Of a change for several features, the one that each requirement goes to; every requirement goes to exactly one. In this
 * order: where it was put before; where people linked its criteria with rules; the page that has its number, or its
 * title; the page whose numbers begin with the same letters; else the page that shares the most words with it that the
 * others do not have (`sure` is false then: the person who decides is told). Of two that are alike, the first one.
 */
export function featureOfEach(requirements: readonly OwnRequirement[], features: readonly ChangedFeature[]): Map<string, { feature: string; sure: boolean }> {
  const out = new Map<string, { feature: string; sure: boolean }>();
  if (features.length === 0) return out;
  const pages = features.map((f) => {
    const blocks = requirementBlocksOf(f.markdown);
    return {
      ...f,
      ids: new Set(blocks.flatMap((b) => b.ref ?? [])),
      titles: new Set(blocks.map((b) => ruleKey(b.title))),
      prefixes: new Set(blocks.flatMap((b) => (b.ref && prefixOf(b.ref)) ?? [])),
      titleWords: new Set(wordsOf(f.title)),
      words: new Set(wordsOf(f.markdown)),
    };
  });
  const inPages = (word: string) => pages.filter((p) => p.words.has(word) || p.titleWords.has(word)).length;
  for (const r of requirements) {
    const only = (has: (page: (typeof pages)[number]) => boolean): string | null => pages.find(has)?.id ?? null;
    const links = pages.map((p) => ({ id: p.id, n: r.criteria.filter((c) => p.linked.has(c.id)).length })).reduce((a, b) => (b.n > a.n ? b : a));
    const prefix = prefixOf(r.id);
    const known =
      (pages.length === 1 ? pages[0]!.id : null) ??
      only((p) => p.brought.has(r.id)) ??
      (links.n > 0 ? links.id : null) ??
      only((p) => p.ids.has(r.id) && p.titles.has(ruleKey(r.title))) ??
      only((p) => p.titles.has(ruleKey(r.title))) ??
      (prefix === null ? null : only((p) => p.prefixes.has(prefix)));
    if (known !== null) {
      out.set(r.id, { feature: known, sure: true });
      continue;
    }
    const title = new Set(wordsOf(r.title));
    const words = new Set([...title, ...wordsOf(r.criteria.map((c) => c.text).join(' '))]);
    const score = (p: (typeof pages)[number]) => {
      let sum = 0;
      for (const w of words) {
        // a word of every page says nothing about where it belongs
        const rare = Math.log((pages.length + 1) / (inPages(w) + 0.5));
        if (p.titleWords.has(w)) sum += 4 * Math.max(rare, 0.1) * (title.has(w) ? 2 : 1);
        else if (p.words.has(w)) sum += Math.max(rare, 0) * (title.has(w) ? 2 : 1);
      }
      return sum;
    };
    const best = pages.map((p) => ({ id: p.id, s: score(p) })).reduce((a, b) => (b.s > a.s ? b : a));
    out.set(r.id, { feature: best.id, sure: false });
  }
  return out;
}

// ── what it adds to a page ─────────────────────────────────────────────────

export interface AdditionInput {
  /** The text of the feature. */
  page: string;
  /** The requirements of the change that go to this page. */
  requirements: readonly OwnRequirement[];
  /** People said that a criterion of the change changes a rule: the id of that rule, or null when it has none or is on another page. */
  links: ReadonlyArray<{ criterionId: string; action: RuleChangeAction; ref: string | null }>;
  /** Requirements of the change that an earlier finish put here: the number each of them got. */
  brought: ReadonlyMap<string, string>;
  /** What an earlier finish of the change said here (`ruleKey` of each criterion and title), whether it is still there or not. */
  said: ReadonlySet<string>;
  /** Numbers of requirements that other requirements of the project have or had. */
  taken: ReadonlySet<string>;
  /** Numbers of criteria (`AC-MAT-004.3`) that were on this page once. */
  given: ReadonlySet<string>;
}

export interface Addition {
  /** The requirement of the change, by its id there, and its title. */
  requirement: string;
  title: string;
  /** The number of the requirement on the page that gets the criteria; null: it is new there. */
  to: string | null;
  /** Of a new one: the lasting number it keeps; null: the platform gives it one. */
  keeps: string | null;
  /** The criteria that it brings, in order: their ids in the change and their numbers on the page. */
  criteria: Array<{ id: string; number: number }>;
  /** Criteria that the page has with other words, which the change says anew. */
  changed: Array<{ id: string; number: number }>;
}

/** Words this alike below one number are the same criterion, said anew. */
const SAME_CRITERION = 0.5;

/** The titles and criteria of a page or a text, as `said` holds them. */
export const sayingsOf = (texts: Iterable<string>): Set<string> => new Set([...texts].map((text) => ruleKey(plainRuleText(text))).filter((key) => key !== ''));

export function additionsOf(input: AdditionInput): Addition[] {
  const rules = parseFeatureRules(input.page);
  const blocks = requirementBlocksOf(input.page);
  const here = new Set(rules.map((r) => ruleKey(r.text)));
  const isUnfilled = unfilledIn(blocks, rules);
  const used = new Set(input.taken);
  for (const b of blocks) if (b.ref && !isUnfilled(b)) used.add(b.ref);
  const out: Addition[] = [];
  for (const own of input.requirements) {
    if (own.criteria.length === 0) {
      const key = ruleKey(own.title);
      if (!key || hasTemplatePlaceholder(own.title) || here.has(key) || input.said.has(key) || input.brought.has(own.id)) continue;
    }
    const at = blockFor(own, blocks.filter((b) => !isUnfilled(b)), rules, input.brought);
    const target = at?.ref ?? null;
    const criteriaOf = at ? rules.filter((r) => r.kind === 'criterion' && r.line > at.line && r.line < at.end) : [];
    const has = new Map(criteriaOf.flatMap((r) => (r.ref && parseStableCriterionId(r.ref) ? [[parseStableCriterionId(r.ref)!.item, r] as const] : [])));
    const numbers = new Set(has.keys());
    if (target) for (const id of input.given) if (parseStableCriterionId(id)?.requirementId === target) numbers.add(parseStableCriterionId(id)!.item);
    const addition: Addition = { requirement: own.id, title: own.title, to: target, keeps: null, criteria: [], changed: [] };
    const late: OwnCriterion[] = [];
    for (const c of own.criteria) {
      const key = ruleKey(c.text);
      const now = target ? has.get(c.number) : undefined;
      if (!key || here.has(key) || input.said.has(key) || hasTemplatePlaceholder(own.lines.slice(c.from, c.to).join(' '))) continue;
      const links = input.links.filter((l) => l.criterionId === c.id && l.action !== 'replace');
      if (links.some((l) => l.action === 'remove' || !l.ref || !now || l.ref !== now.ref)) continue;
      if (now && (links.length > 0 || input.brought.get(own.id) === target || ruleSimilarity(now.text, c.text) >= SAME_CRITERION)) addition.changed.push({ id: c.id, number: c.number });
      else if (c.number > 0 && !numbers.has(c.number)) {
        numbers.add(c.number);
        addition.criteria.push({ id: c.id, number: c.number });
      } else late.push(c);
    }
    for (const c of late) {
      const number = Math.max(0, ...numbers) + 1;
      numbers.add(number);
      addition.criteria.push({ id: c.id, number });
    }
    if (own.criteria.length > 0 && addition.criteria.length + addition.changed.length === 0) continue;
    if (own.criteria.length === 0 && target) continue;
    if (!target) {
      const before = input.brought.get(own.id);
      const keeps = before ?? (isStableRequirementId(own.id) ? own.id.toUpperCase() : null);
      if (keeps && (before ? !blocks.some((b) => b.ref === keeps) : !used.has(keeps))) {
        addition.keeps = keeps;
        used.add(keeps);
      }
    }
    out.push(addition);
  }
  // the example of the template goes, and its number is the first one that is free
  const example = blocks.find((b) => b.ref && isUnfilled(b));
  const first = out.find((a) => a.to === null);
  if (example && first && first.keeps === null && !used.has(example.ref!)) first.keeps = example.ref;
  return out;
}

/** Whether nobody filled in a requirement yet: its title is the template's, and so is all that stands below it. */
const unfilledIn = (blocks: readonly RequirementBlock[], rules: readonly FeatureRule[]) => {
  const empty = new Set(blocks.filter((b) => hasTemplatePlaceholder(b.title) && !rules.some((r) => r.line >= b.line && r.line < b.end)));
  return (b: RequirementBlock) => empty.has(b);
};

/** The requirement of the page that `own` is: the one it was put there as, else one with its number and like words, else one with its title. */
function blockFor(own: OwnRequirement, blocks: readonly RequirementBlock[], rules: readonly FeatureRule[], brought: ReadonlyMap<string, string>): RequirementBlock | null {
  const numbered = blocks.filter((b) => b.ref !== null);
  const before = brought.get(own.id);
  const put = before === undefined ? undefined : numbered.find((b) => b.ref === before);
  if (put) return put;
  const words = new Set(own.criteria.map((c) => ruleKey(c.text)));
  const isLike = (b: RequirementBlock) => ruleSimilarity(b.title, own.title) >= SAME_CRITERION || rules.some((r) => r.line > b.line && r.line < b.end && words.has(ruleKey(r.text)));
  return numbered.find((b) => b.ref === own.id.toUpperCase() && isLike(b)) ?? (own.title ? numbered.find((b) => ruleKey(b.title) === ruleKey(own.title)) : undefined) ?? null;
}

// ── the page with it ───────────────────────────────────────────────────────

/** The lines that our starting texts have below the heading of the requirements: they say what belongs there, to nobody any more once something does. */
const GUIDANCE: ReadonlySet<string> = new Set(
  SPEC_LANGUAGES.flatMap((language) => [
    ...STARTER_TEXTS[language].feature.sections.map(([, line]) => plainRuleText(line)),
    ...linesOf(builtInFeatureTemplate(language)).filter((line) => /^_.+_$/.test(line.trim())).map((line) => plainRuleText(line)),
  ]),
);
const isGuidance = (line: string): boolean => /^\s*_.+_\s*$/.test(line) && GUIDANCE.has(plainRuleText(line));

/** A criterion as an item of a numbered list. */
function itemLines(lines: readonly string[], number: number): string[] {
  const m = /^(\s*)(?:([-*+]|\d{1,9}[.)])([ \t]+))?(.*)$/.exec(lines[0]!)!;
  const words = m[4]!;
  const { rest } = splitCriterionId(words);
  // `1.2 WHEN …`, the way design.md names it
  const said = rest === words ? words.replace(/^(?:\*\*|__)?\d+(?:\.\d+)+(?:\*\*|__)?[.:)]?(?:\*\*|__)?[ \t]+/, '') : rest;
  const lead = `${number}. `;
  const was = m[1]!.length + (m[2] ? m[2].length + m[3]!.length : 0);
  return [
    `${lead}${said}`,
    ...lines.slice(1).map((line) => {
      if (!line.trim()) return '';
      const indent = /^[ \t]*/.exec(line)![0].replace(/\t/g, '    ').length;
      return `${' '.repeat(Math.max(0, indent - was) + (indent === 0 && was === 0 ? 0 : lead.length))}${line.trimStart()}`;
    }),
  ];
}

/** Without empty lines at its end. */
function trimEnd(lines: readonly string[]): string[] {
  const out = [...lines];
  while (out.length > 0 && !out.at(-1)!.trim()) out.pop();
  return out;
}

/** A new requirement of the page: its own lines, with the heading that the page has for one, and without the criteria that do not come along. */
function newRequirement(own: OwnRequirement, addition: Addition, ref: string, level: number, language: SpecLanguage): string[] {
  const title = own.title;
  const heading = `${'#'.repeat(level)} ${title ? labelled(language, ref, title) : ref}`;
  const shift = level - (HEADING.exec(own.lines[0]!)?.[1]!.length ?? level);
  const numbers = new Map(addition.criteria.map((c) => [c.id, c.number]));
  const startsAt = new Map(own.criteria.map((c) => [c.from, c]));
  const out: string[] = [heading];
  let fence: string | null = null;
  for (let i = 1; i < own.lines.length; i++) {
    const line = own.lines[i]!;
    const criterion = fence ? undefined : startsAt.get(i);
    if (criterion) {
      const number = numbers.get(criterion.id);
      if (number !== undefined) out.push(...itemLines(own.lines.slice(criterion.from, criterion.to), number));
      else while (out.length > 1 && !out.at(-1)!.trim() && !own.lines[criterion.to]?.trim()) out.pop();
      i = criterion.to - 1;
      continue;
    }
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1]!.startsWith(fence) && line.trim() === f[1]) fence = null;
    } else if (f) fence = f[1]!;
    const h = fence || f ? null : HEADING.exec(line);
    if (h) out.push(`${'#'.repeat(Math.min(6, Math.max(level + 1, h[1]!.length + shift)))} ${h[2] ?? ''}`.trimEnd());
    // a line of the template that nobody filled in says nothing
    else if (fence || !hasTemplatePlaceholder(line)) out.push(line);
  }
  return trimEnd(out);
}

/** The page with these additions. `refs`: the number of each new requirement, by its id in the change. */
export function withAdditions(page: string, requirements: readonly OwnRequirement[], additions: readonly Addition[], refs: ReadonlyMap<string, string>, language: SpecLanguage): string {
  const eol = page.includes('\r\n') ? '\r\n' : '\n';
  const lines = linesOf(page);
  const rules = parseFeatureRules(lines.join('\n'));
  const blocks = requirementBlocksOf(lines.join('\n'));
  const ownOf = new Map(requirements.map((r) => [r.id, r]));
  /** What to do at a line of the page: `remove` lines from there, then `insert` these. */
  const edits: Array<{ line: number; remove: number; insert: string[] }> = [];

  for (const a of additions) {
    const block = a.to === null ? undefined : blocks.find((b) => b.ref === a.to);
    const own = ownOf.get(a.requirement);
    if (!block || !own) continue;
    const criteria = rules.filter((r) => r.kind === 'criterion' && r.line > block.line && r.line < block.end);
    const linesOfOwn = (id: string, number: number) => {
      const c = own.criteria.find((x) => x.id === id)!;
      return itemLines(own.lines.slice(c.from, c.to), number);
    };
    for (const c of a.changed) {
      const now = criteria.find((r) => r.ref === criterionIdFor(a.to!, c.number));
      if (now) edits.push({ line: now.line, remove: (now.blockEnd ?? now.endLine) - now.line, insert: linesOfOwn(c.id, c.number) });
    }
    if (a.criteria.length === 0) continue;
    const last = criteria.at(-1);
    const isLoose = criteria.length > 1 && !lines[last!.line - 1]!.trim();
    const items = a.criteria.map((c) => linesOfOwn(c.id, c.number));
    if (last) edits.push({ line: last.blockEnd ?? last.endLine, remove: 0, insert: items.flatMap((item) => (isLoose ? ['', ...item] : item)) });
    else {
      const level = HEADING.exec(lines[block.line]!)![1]!.length;
      edits.push({ line: block.end, remove: 0, insert: ['', `${'#'.repeat(Math.min(6, level + 1))} ${EARS_LANGUAGES[language].headings.criteria.text}`, '', ...items.flat()] });
    }
  }

  const fresh = additions.filter((a) => a.to === null && ownOf.has(a.requirement) && refs.has(a.requirement));
  if (fresh.length > 0) {
    const place = placeForNew(lines, blocks, rules);
    const texts = fresh.map((a) => newRequirement(ownOf.get(a.requirement)!, a, refs.get(a.requirement)!, place.level, language));
    const heading = place.isWithSection ? [] : [`## ${EARS_LANGUAGES[language].headings.requirements.text}`, ''];
    const text = [...heading, ...texts.flatMap((t, i) => (i === 0 ? t : ['', ...t]))];
    const after = lines[place.line + place.remove];
    edits.push({ line: place.line, remove: place.remove, insert: [...(place.line > 0 && lines[place.line - 1]!.trim() ? [''] : []), ...text, ...(after === undefined || after.trim() ? [''] : [])] });
  }
  // from the end, so that the earlier lines stay where they are; of two at one line the later one goes in first
  edits.map((e, order) => ({ ...e, order })).sort((x, y) => y.line - x.line || y.order - x.order).forEach((e) => lines.splice(e.line, e.remove, ...e.insert));
  const text = lines.join('\n');
  return (page.trim() && /\n$/.test(page) ? `${text.replace(/\s+$/, '')}\n` : text.replace(/^\n+/, '')).replace(/\n/g, eol);
}

/** Where new requirements go on a page (as `featureRequirementPlace` of the editor), and what goes for them: an example of the template, a line of guidance. */
function placeForNew(lines: readonly string[], blocks: readonly RequirementBlock[], rules: readonly FeatureRule[]): { line: number; remove: number; level: number; isWithSection: boolean } {
  const headings: Array<{ line: number; level: number; name: string }> = [];
  let fence: string | null = null;
  lines.forEach((line, i) => {
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1]!.startsWith(fence) && line.trim() === f[1]) fence = null;
      return;
    }
    if (f) fence = f[1]!;
    const h = f ? null : HEADING.exec(line);
    if (h) headings.push({ line: i, level: h[1]!.length, name: h[2] ?? '' });
  });
  const sections = headings.filter((h) => h.level <= 2);
  const isRules = (h: { level: number; name: string }) => featureRuleSectionOf(`## ${h.name}`);
  const at = sections.find((h) => isRules(h) === 'requirements');
  const endBefore = (line: number) => {
    let end = line;
    while (end > 0 && !lines[end - 1]!.trim()) end--;
    return end;
  };
  if (!at) {
    const next = sections.find((h) => isRules(h) !== null);
    return { line: next?.line ?? endBefore(lines.length), remove: 0, level: 3, isWithSection: false };
  }
  const isUnfilled = unfilledIn(blocks, rules);
  const sectionEnd = sections.find((h) => h.line > at.line)?.line ?? lines.length;
  const own = blocks.filter((b) => b.line > at.line && b.line < sectionEnd);
  const filled = own.filter((b) => !isUnfilled(b));
  const last = filled.at(-1);
  if (last) return { line: last.end, remove: 0, level: HEADING.exec(lines[last.line]!)![1]!.length, isWithSection: true };
  const example = own[0];
  const guidance = lines.findIndex((line, i) => i > at.line && i < (example?.line ?? sectionEnd) && isGuidance(line));
  if (example) {
    const from = guidance >= 0 && endBefore(example.line) === guidance + 1 ? guidance : example.line;
    return { line: from, remove: own.at(-1)!.end - from, level: HEADING.exec(lines[example.line]!)![1]!.length, isWithSection: true };
  }
  const notLive = headings.find((h) => h.line > at.line && h.line < sectionEnd && h.level > 2 && isNotLiveHeading(plainRuleText(h.name)));
  const end = endBefore(notLive?.line ?? sectionEnd);
  if (guidance >= 0 && guidance + 1 === end) return { line: guidance, remove: 1, level: 3, isWithSection: true };
  return { line: end, remove: 0, level: 3, isWithSection: true };
}

// ── the agent ──────────────────────────────────────────────────────────────

/**
 * An agent's new text of a page (`base`: the one it was given) without the requirements, criteria and rules that it added:
 * those of the change come from its document, word for word. What it said anew of a rule, or took out, stays as it answered.
 */
export function withoutNewRules(base: string, reply: string): { markdown: string; removed: number } {
  const lines = linesOf(reply);
  const after = parseFeatureRules(lines.join('\n'));
  const matched = matchFeatureRules(parseFeatureRules(base), after);
  const gone = after.filter((r, i) => matched[i]! < 0 && !(r.of !== undefined && matched[r.of]! < 0));
  for (const rule of gone.toReversed()) {
    const end = rule.blockEnd ?? rule.endLine;
    const isApart = !lines[rule.line - 1]?.trim() && !lines[end]?.trim();
    lines.splice(rule.line, end - rule.line + (isApart && end < lines.length ? 1 : 0));
  }
  return { markdown: lines.join('\n'), removed: gone.length };
}
