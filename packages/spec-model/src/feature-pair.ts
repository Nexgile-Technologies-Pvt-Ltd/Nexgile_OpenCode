/**
 * DPH-7: one page made of two. A project from before a feature had one page has **pairs**: a feature, and a spec of the same name
 * that holds its requirements. When a person joins the two, the text of the spec's requirements goes to the page of the feature:
 *
 * - each requirement in full, with its story, its criteria and every line below it. A requirement that is on the page already
 *   gets the criteria that it does not have there, and its story when it has none;
 * - what stands around the requirements: the introduction in the overview, every other section below its own heading;
 * - nothing of the page is changed, and nothing of the spec is left out: a criterion that both have with other words stands
 *   there twice, for a person decides which one holds. Only the line "the requirements come from its spec" goes.
 *
 * {@link pairedPage} answers with the page and with the number that each requirement and criterion of the spec has there, so
 * that sources, tests, work items and comments go to the right line. Pure and browser-safe.
 */
import { additionsOf, requirementsOfChange, withAdditions, type Addition, type OwnRequirement } from './change-requirements.ts';
import { EARS_LANGUAGES, isTranslatedHeading, plainWords, SPEC_LANGUAGES, type SpecLanguage } from './ears-languages.ts';
import { featureRuleSectionOf, isItalicNote, parseFeatureRules, plainRuleText, requirementBlocksOf, ruleKey, splitRuleRef, type RequirementBlock } from './feature-rules.ts';
import { featurePageSectionOf } from './feature-template.ts';
import { parseRequirements } from './grammar/spec/requirements.ts';
import { hasTemplatePlaceholder } from './placeholders.ts';
import { criterionIdFor } from './requirement-ids.ts';
import { buildStarterDocument, SPEC_STARTERS } from './starter-documents.ts';
import { sourceAnchorsOf } from './source-anchors.ts';
import { STARTER_TEXTS } from './starter-texts.ts';

export interface PairInput {
  /** The page of the feature. */
  page: string;
  /** The requirements document of the spec. */
  requirements: string;
  /** Numbers of requirements that other requirements of the project have or had. */
  taken: ReadonlySet<string>;
  /** Numbers of criteria that were on this page once. */
  given: ReadonlySet<string>;
  /** A second try: where the first one put each of them (`PairedPage.ids`). What it wrote already is then found again and not written twice. */
  ids?: Readonly<Record<string, PlaceNow>>;
}

/** Where a place of the spec stands on the page. */
export interface PlaceNow {
  /** `REQ-MAT-002`, `AC-MAT-002.1`, or the name of a heading (`overview`). */
  id: string;
  /** Of a heading: its words there. */
  text?: string;
  /** Of a requirement that got another number: what it was called in the spec (`Requirement 2`). */
  was?: string;
}

export interface PairPlan {
  page: string;
  /** The text of the spec; of a second try, with the numbers that the first one gave. */
  text: string;
  requirements: readonly OwnRequirement[];
  additions: readonly Addition[];
  /** The requirements of the spec that the platform gives a number to, by their ids in the spec, in order. */
  fresh: string[];
}

export interface PairedPage {
  markdown: string;
  /** Where each requirement, criterion and heading of the spec stands now: `2` → `REQ-MAT-002`, `2.1` → `AC-MAT-002.1`, `introduction` → `overview`. */
  ids: Record<string, PlaceNow>;
}

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(?![ \t])(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const linesOf = (markdown: string): string[] => markdown.replace(/\r\n?/g, '\n').split('\n');

interface Section {
  /** `''`: what stands before the first section. */
  name: string;
  /** The place of its first line in the text. */
  from: number;
  lines: string[];
}

/** The sections of a page: what stands below each heading of the second level, without the title and the front matter. */
function sectionsOf(markdown: string): Section[] {
  const lines = linesOf(markdown);
  const out: Section[] = [];
  let fence: string | null = null;
  let from = 0;
  if (/^\ufeff?---[ \t]*$/.test(lines[0] ?? '')) {
    const end = lines.findIndex((l, i) => i > 0 && /^---[ \t]*$/.test(l));
    if (end > 0) from = end + 1;
  }
  out.push({ name: '', from, lines: [] });
  for (const [i, line] of lines.entries()) {
    if (i < from) continue;
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1]!.startsWith(fence) && line.trim() === f[1]) fence = null;
      out.at(-1)!.lines.push(line);
      continue;
    }
    if (f) fence = f[1]!;
    const h = f ? null : HEADING.exec(line);
    // the title itself is the page's; an empty line keeps the count
    if (h && h[1]!.length === 1) out.at(-1)!.lines.push('');
    else if (h && h[1]!.length === 2) out.push({ name: plainRuleText(h[2] ?? ''), from: i + 1, lines: [] });
    else out.at(-1)!.lines.push(line);
  }
  return out;
}

const trimmed = (lines: readonly string[]): string[] => {
  const out = [...lines];
  while (out.length > 0 && !out.at(-1)!.trim()) out.pop();
  while (out.length > 0 && !out[0]!.trim()) out.shift();
  return out;
};

/** What a section is: one of the five of a page, in whichever language, else its own words. The introduction of a spec is the overview of a page. */
const sectionNamed = (heading: string): string => (heading === '' ? 'overview' : (featurePageSectionOf(heading) ?? `"${plainWords(heading).toLowerCase()}"`));
const isCriteriaHeading = (heading: string): boolean => /^acceptance\s+criteria\b/i.test(heading.trim()) || isTranslatedHeading('criteria', heading);
/** A line of guidance in italics: it says what belongs there, to nobody any more once something does. */
const isGuidance = (line: string): boolean => isItalicNote(line.trim());
/** The lines of our templates for requirements that wait for somebody to fill them in: `- **Model:** <The model with its version, …>`. */
let waiting: ReadonlySet<string> | undefined;
const isWaiting = (line: string): boolean => {
  waiting ??= new Set(
    SPEC_LANGUAGES.flatMap((language) => [undefined, ...SPEC_STARTERS].flatMap((starter) => linesOf(buildStarterDocument('requirements', '', '', 'feature', undefined, undefined, { language, ...(starter ? { starter } : {}) }))))
      .filter((line) => /<[^<>]+>/.test(line))
      .map((line) => line.trim()),
  );
  return hasTemplatePlaceholder(line) || waiting.has(line.trim());
};
/** What a section says: its lines without what a template left for somebody to fill in. Guidance alone says nothing. */
const saidIn = (lines: readonly string[]): string[] => {
  const said = trimmed(lines.filter((line) => !isWaiting(line)));
  return said.every((line) => !line.trim() || isGuidance(line)) ? [] : said;
};

/** "The requirements come from its spec once it is done": what an earlier Get started wrote there, and all that the section says. */
const IS_POINTER = /\bspecs?\b|\bspezifikation|\bspécification|\bespecificaci|\bspecifiche?\b|\bespecifica|仕様|规格|規格|사양/iu;

/** The page without the one line that says where the requirements are, when that is all its section says. */
export function withoutPointer(page: string): string {
  const rules = parseFeatureRules(page).filter((r) => r.section === 'requirements');
  const only = rules.length === 1 && requirementBlocksOf(page).length === 0 ? rules[0]! : null;
  if (!only || only.text.length > 300 || !IS_POINTER.test(only.text)) return page;
  const lines = linesOf(page);
  // a list or a table around it would be somebody's own text
  const others = lines.slice(0, only.line).findLastIndex((line) => featureRuleSectionOf(line) === 'requirements');
  if (lines.slice(others + 1, only.line).some((line) => line.trim())) return page;
  lines.splice(only.line, only.endLine - only.line);
  while (lines[only.line] !== undefined && !lines[only.line]!.trim() && !lines[only.line - 1]?.trim()) lines.splice(only.line, 1);
  return lines.join('\n');
}

/** What joining the two does, before the platform gave numbers to the requirements that need one. */
export function planPair(input: PairInput): PairPlan {
  const page = withoutPointer(input.page);
  const own = linesOf(input.requirements).join('\n');
  const text = input.ids ? withNumbers(own, numbersOf(input.ids)) : own;
  const requirements = requirementsOfChange(text);
  const additions = additionsOf({ page, requirements, links: [], brought: new Map(), said: new Set(), taken: input.taken, given: input.given }).map((a): Addition => {
    // another wording of a criterion never takes the place of the one that is there: both stand on the page
    if (a.changed.length === 0) return a;
    const own = requirements.find((r) => r.id === a.requirement)!;
    const used = [...numbersBelow(page, a.to!), ...a.criteria.map((c) => c.number), ...[...input.given].flatMap((id) => (id.startsWith(`${criterionIdFor(a.to!, 0).slice(0, -1)}`) ? [Number(/(\d+)$/.exec(id)?.[1] ?? 0)] : []))];
    let last = Math.max(0, ...used);
    const more = a.changed.map(({ id }) => ({ id, number: ++last }));
    const order = new Map(own.criteria.map((c, i) => [c.id, i]));
    return { ...a, changed: [], criteria: [...a.criteria, ...more].sort((x, y) => order.get(x.id)! - order.get(y.id)! || x.number - y.number) };
  });
  return { page, text, requirements, additions, fresh: additions.filter((a) => a.to === null && a.keeps === null).map((a) => a.requirement) };
}

const numbersBelow = (page: string, ref: string): number[] =>
  parseFeatureRules(page).flatMap((r) => (r.kind === 'criterion' && r.ref && r.ref.startsWith(criterionIdFor(ref, 0).slice(0, -1)) ? [Number(/(\d+)$/.exec(r.ref)![1])] : []));

/** The page with all that the spec says. `numbers`: what the platform gave to each of `plan.fresh`, in their order. */
export function pairedPage(plan: PairPlan, numbers: readonly string[], language: SpecLanguage): PairedPage {
  const refs = new Map(plan.additions.flatMap((a) => (a.keeps ? [[a.requirement, a.keeps] as const] : [])));
  plan.fresh.forEach((id, i) => refs.set(id, numbers[i]!));
  let markdown = withAdditions(plan.page, plan.requirements, plan.additions, refs, language);
  markdown = withStories(markdown, plan);
  markdown = withSections(markdown, plan, language);
  const ids = idsIn(markdown, plan, refs);
  // the page's own lines meant the page's own numbers
  const own = new Set(linesOf(plan.page));
  markdown = withNumbers(markdown, ids, (line) => own.has(line));
  return { markdown, ids: { ...headingsIn(markdown, plan.text), ...Object.fromEntries([...ids].map(([id, now]) => [id, placeOf(plan, id, now)])) } };
}

// ── what stands around the criteria ────────────────────────────────────────

/** A requirement that both have keeps the page's own words; what the spec says above its criteria goes there when it is not there yet. */
function withStories(markdown: string, plan: PairPlan): string {
  const lines = linesOf(markdown);
  const known = new Set(plan.additions.filter((a) => a.to === null).map((a) => a.requirement));
  const edits: Array<{ line: number; insert: string[] }> = [];
  const blocks = requirementBlocksOf(markdown);
  for (const own of plan.requirements) {
    if (known.has(own.id)) continue;
    const block = blockOf(own, plan, blocks);
    if (!block) continue;
    const here = new Set(lines.slice(block.line, block.end).map((line) => ruleKey(plainRuleText(line))));
    const isOfCriterion = (i: number) => own.criteria.some((c) => i >= c.from && i < c.to);
    const missing = trimmed(
      own.lines.flatMap((line, i) => {
        if (i === 0 || isOfCriterion(i) || hasTemplatePlaceholder(line)) return [];
        const h = HEADING.exec(line);
        if (h) return isCriteriaHeading(plainRuleText(h[2] ?? '')) ? [] : [line];
        return !line.trim() || !here.has(ruleKey(plainRuleText(line))) ? [line] : [];
      }),
    ).filter((line, i, all) => line.trim() || all[i - 1]?.trim());
    if (missing.some((line) => line.trim())) edits.push({ line: block.line + 1, insert: ['', ...missing, ...(lines[block.line + 1]?.trim() ? [''] : [])] });
  }
  for (const e of edits.toSorted((a, b) => b.line - a.line)) lines.splice(e.line, 0, ...e.insert);
  return lines.join('\n');
}

/** The requirement of the page that `own` went to, or that says the same already. */
function blockOf(own: OwnRequirement, plan: PairPlan, blocks: readonly RequirementBlock[]): RequirementBlock | undefined {
  const addition = plan.additions.find((a) => a.requirement === own.id);
  if (addition) return blocks.find((b) => b.ref !== null && b.ref === addition.to);
  return blocks.find((b) => b.ref === own.id.toUpperCase()) ?? blocks.find((b) => own.title !== '' && ruleKey(b.title) === ruleKey(own.title));
}

/** The other sections of the spec: its introduction goes into the overview, each other one below its heading, at the end when the page has none of its name. */
function withSections(markdown: string, plan: PairPlan, language: SpecLanguage): string {
  const { text } = plan;
  const lines = linesOf(markdown);
  // an empty page has no title yet
  const title = plan.page.trim() ? undefined : linesOf(text).find((line) => HEADING.exec(line)?.[1]!.length === 1);
  if (title) lines.unshift(title, '');
  const said = new Set(lines.map((line) => ruleKey(plainRuleText(line))).filter(Boolean));
  const requirements = parseRequirements(text).requirements;
  const isOfRequirement = (i: number) => requirements.some((r) => i >= r.line - 1 && i < r.endLine);
  for (const section of sectionsOf(text)) {
    const name = sectionNamed(section.name);
    // the requirements themselves went before; what stands around them comes along
    const body = saidIn(section.lines.filter((_, i) => !isOfRequirement(section.from + i)));
    if (body.every((line) => !line.trim() || said.has(ruleKey(plainRuleText(line))))) continue;
    place(lines, name, name === 'overview' ? STARTER_TEXTS[language].featurePage.sections.overview[0] : section.name, body);
  }
  return `${trimmed(lines).join('\n')}\n`;
}

/** Puts `body` at the end of the section of this name, of the requirements above the first one; a page without the section gets it, with `title`. */
function place(lines: string[], name: string, title: string, body: readonly string[]): void {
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
    if (h) headings.push({ line: i, level: h[1]!.length, name: h[1]!.length === 2 ? sectionNamed(plainRuleText(h[2] ?? '')) : '' });
  });
  const sections = headings.filter((h) => h.level === 2);
  const at = sections.find((h) => h.name === name);
  if (!at) {
    const block = [`## ${title}`, '', ...body];
    if (name === 'overview' && sections[0]) lines.splice(sections[0].line, 0, ...block, '');
    else {
      while (lines.length > 0 && !lines.at(-1)!.trim()) lines.pop();
      lines.push(...(lines.length > 0 ? [''] : []), ...block, '');
    }
    return;
  }
  const end = headings.find((h) => h.line > at.line && (h.level <= 2 || name === 'requirements'))?.line ?? lines.length;
  // guidance that waits for somebody to write goes for what is written now
  const own = trimmed(lines.slice(at.line + 1, end));
  const kept = own.every((line) => !line.trim() || isGuidance(line)) ? [] : own;
  lines.splice(at.line + 1, end - at.line - 1, '', ...kept, ...(kept.length > 0 ? [''] : []), ...body, ...(end < lines.length ? [''] : []));
}

// ── where each line is now ─────────────────────────────────────────────────

function idsIn(markdown: string, plan: PairPlan, refs: ReadonlyMap<string, string>): Map<string, string> {
  const rules = parseFeatureRules(markdown);
  const blocks = requirementBlocksOf(markdown);
  const ids = new Map<string, string>();
  for (const own of plan.requirements) {
    const addition = plan.additions.find((a) => a.requirement === own.id);
    const ref = addition ? (addition.to ?? refs.get(own.id) ?? null) : (blockOf(own, plan, blocks)?.ref ?? null);
    const byWords = (text: string) => rules.find((r) => r.ref !== null && r.ref !== ref && ruleKey(r.text) === ruleKey(text))?.ref ?? null;
    const requirement = ref ?? byWords(own.title);
    if (requirement) ids.set(own.id, requirement);
    const block = ref ? blocks.find((b) => b.ref === ref) : undefined;
    const here = block ? rules.filter((r) => r.kind === 'criterion' && r.line > block.line && r.line < block.end) : [];
    for (const c of own.criteria) {
      const number = addition?.criteria.find((x) => x.id === c.id)?.number;
      const now = (ref && number !== undefined ? criterionIdFor(ref, number) : null) ?? here.find((r) => ruleKey(r.text) === ruleKey(c.text))?.ref ?? byWords(c.text);
      if (now) ids.set(c.id, now);
    }
  }
  return ids;
}

const COUNTED = /^\d+(?:\.\d+)?$/;
const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const REQUIREMENT_WORD = [...new Set([...SPEC_LANGUAGES.map((language) => EARS_LANGUAGES[language].headings.requirement.text), 'Criterion', 'Acceptance criterion'])].map(literally).join('|');
/** `Requirement 2`, `Anforderung 1.3`: a number that was counted in the spec, in words. */
const NAMED = new RegExp(`(?<![\\p{L}\\p{N}])(${REQUIREMENT_WORD})[ \\u00a0](\\d{1,4}(?:\\.\\d{1,4})?)(?![\\p{L}\\p{N}]|[.-]\\d)`, 'giu');
const numbersOf = (ids: Readonly<Record<string, PlaceNow>>): Map<string, string> => new Map(Object.entries(ids).flatMap(([id, now]) => (COUNTED.test(id) ? [[id, now.id] as const] : [])));

/** "See Requirement 2" and "Requirement 1.3" name the numbers of now, outside code and outside `except`. The heading of a requirement keeps its own. */
function withNumbers(markdown: string, ids: ReadonlyMap<string, string>, except: (line: string) => boolean = () => false): string {
  if (![...ids.keys()].some((id) => COUNTED.test(id))) return markdown;
  let fence: string | null = null;
  return linesOf(markdown)
    .map((line) => {
      const f = FENCE.exec(line);
      if (fence) {
        if (f && f[1]!.startsWith(fence) && line.trim() === f[1]) fence = null;
        return line;
      }
      if (f) fence = f[1]!;
      if (f || except(line) || splitRuleRef(line).ref !== null) return line;
      const lead = HEADING.exec(line) ? line.search(/[^#\s]/) : -1;
      return line.replace(NAMED, (all, _word, id: string, at: number) => (at === lead ? all : (ids.get(id) ?? all)));
    })
    .join('\n');
}

function placeOf(plan: PairPlan, id: string, now: string): PlaceNow {
  const heading = /^\d+$/.test(id) ? plan.requirements.find((r) => r.id === id)?.lines[0] : undefined;
  const was = heading === undefined ? undefined : /^\p{L}+[ \u00a0]\d{1,4}/u.exec(plainRuleText(HEADING.exec(heading)?.[2] ?? ''))?.[0];
  return { id: now, ...(was === undefined ? {} : { was }) };
}

/** Where the headings of the spec went: to the one of the same words, or to the section of the page that is the same. */
function headingsIn(markdown: string, text: string): Record<string, PlaceNow> {
  const headings = (page: string, kind: string) => sourceAnchorsOf(page, kind).filter((a) => a.kind === 'heading');
  const now = headings(markdown, 'feature');
  return Object.fromEntries(
    headings(text, 'requirements').flatMap((h) => {
      const at = now.find((a) => plainWords(a.text).toLowerCase() === plainWords(h.text).toLowerCase()) ?? now.find((a) => sectionNamed(a.text) === sectionNamed(h.text));
      return at ? [[h.id, { id: at.id, text: at.text }]] : [];
    }),
  );
}

/** The words that a comment was made on, as they stand on the page (`isBack`: as they stood in the spec): a requirement has another number there. */
export function quoteThere(quote: string, ids: Readonly<Record<string, PlaceNow>>, isBack = false): string {
  let out = quote;
  for (const { id, was } of Object.values(ids)) {
    if (was === undefined) continue;
    const [from, to] = isBack ? [id, was] : [was, id];
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}-])${literally(from)}(?![\\p{L}\\p{N}]|[.-]\\d)`, 'gu'), to);
  }
  return out;
}
