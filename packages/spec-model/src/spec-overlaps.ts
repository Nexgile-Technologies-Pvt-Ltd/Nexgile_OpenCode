/**
 * Two open specs that change the same thing (IMP-6): what their changes of one rule of a feature say about each other,
 * and the files a design's **Modules and Files** section names, by which specs of different features (and of other
 * projects on the same repository) are compared.
 *
 * Pure and browser-safe.
 */
import { compareCriteria } from './analyze.ts';
import { CODE_REFERENCE_PATTERN, repositoryReferenceOf } from './code-reference.ts';
import type { SpecLanguage } from './ears-languages.ts';
import { ruleKey, type RuleChangeAction } from './feature-rules.ts';
import { sectionsOf } from './markdown-sections.ts';
import { STARTER_TEXTS } from './starter-texts.ts';

/** Whether two changes of one rule contradict each other, differ, or ask for the same; the one to look at first is first. */
export const RULE_CHANGE_VERDICTS = ['contradict', 'differ', 'agree'] as const;
export type RuleChangeVerdict = (typeof RULE_CHANGE_VERDICTS)[number];

/** What one criterion does to the rule, with its words. */
export interface PlannedRuleChange {
  action: RuleChangeAction;
  wording: string;
}

/** The words of a sentence, without marks and punctuation. */
const sameWords = (a: string, b: string): boolean => {
  const words = (text: string) => (ruleKey(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).join(' ');
  return words(a) === words(b);
};

const NUMBER = /\p{N}+(?:[.,]\p{N}+)*/gu;
/** `1,000` as `1000`. */
const plainNumbers = (text: string) => text.replace(/(?<=\p{N})[.,'’\u00a0\u202f](?=\p{N}{3}(?!\p{N}))/gu, '');
/** One sentence with other numbers: `more than 50 items` and `more than 60 items`, wherever in the sentence they stand. */
function otherNumbers(a: string, b: string): boolean {
  const [x, y] = [plainNumbers(a), plainNumbers(b)];
  return (x.match(NUMBER) ?? []).join(' ') !== (y.match(NUMBER) ?? []).join(' ') && sameWords(x.replace(NUMBER, 'x0'), y.replace(NUMBER, 'x0'));
}

/**
 * What two specs' changes of the same rule say about each other. One that removes it contradicts one that keeps it in
 * other words. Two wordings are compared as two criteria of one document are (`compareCriteria`, the contradiction
 * check): SHALL against SHALL NOT, or two limits for one behaviour, contradict; the same words, or a criterion that says
 * almost the same under the same condition, agree; everything else differs, and a person looks. Two criteria of one
 * document may stand with a limit each in their conditions; as two wordings of one rule only one of them can hold.
 */
export function compareRuleChanges(a: PlannedRuleChange, b: PlannedRuleChange, language: SpecLanguage = 'en'): RuleChangeVerdict {
  if (a.action === 'remove' || b.action === 'remove') return a.action === b.action ? 'agree' : 'contradict';
  if (!a.wording.trim() || !b.wording.trim()) return 'differ';
  if (sameWords(a.wording, b.wording)) return 'agree';
  if (otherNumbers(a.wording, b.wording)) return 'contradict';
  const relation = compareCriteria(a.wording, b.wording, language);
  if (relation === 'contradiction' || relation === 'limits') return 'contradict';
  return relation === 'merge' ? 'agree' : 'differ';
}

/** The worst of several verdicts; `agree` for none. */
export const worstVerdict = (verdicts: readonly RuleChangeVerdict[]): RuleChangeVerdict => RULE_CHANGE_VERDICTS.find((v) => verdicts.includes(v)) ?? 'agree';

// ── the files of a design ──────────────────────────────────────────────────

/** Files read of one design. */
export const DESIGN_FILES_MAX = 500;
const PATH_MAX_CHARS = 400;

export interface DesignFile {
  /** The repository a reference names (`#[[file:owner/name//src/a.ts]]`), as written; null for the project's own. */
  repository: string | null;
  /** From the repository's root, without a leading slash. */
  path: string;
}

/** "Modules and Files" in every language a design can be written in. */
const FILES_HEADINGS: ReadonlySet<string> = new Set(Object.values(STARTER_TEXTS).map((texts) => headingKey(texts.design['low-level'].sections[1]![0])));

function headingKey(heading: string): string {
  return ruleKey(heading.replace(/[*_`]/g, '').replace(/^\d+(?:\.\d+)*[.)]?\s+/, ''));
}

const ADDRESS = /\b[a-z][a-z0-9+.-]{0,30}:\/\/\S+/gi;
const LINK = /\]\(\s*<?((?:(?!\]\()[^)\s>])+)(?![^)\s>])(?:(?!\]\()[^)])*\)/g;
/** What can hold a path: a run of characters between spaces, quotes, bars, brackets and commas. Longer ones are no path. */
const RUN = /[^\s`'"“”„«»|<>,;:]+/gu;
const RUN_MAX_CHARS = PATH_MAX_CHARS + 20;
/** Folders and a file name with an ending that has a letter, as it stands in a sentence, a list, a table's cell or a code block. */
const PATH = /(?<![\p{L}\p{N}_@./\\-])\/?(?:(?:[\p{L}\p{N}_@.+~$-]|\[[\p{L}\p{N}_.-]+\]|\([\p{L}\p{N}_.-]+\))+\/)+(?:[\p{L}\p{N}_@.+~$-]|\[[\p{L}\p{N}_.-]+\])*\.(?=\p{N}*\p{L})[\p{L}\p{N}]{1,12}(?![\p{L}\p{N}_/])/gu;

/** `./src//a.ts` and `../../../src/a.ts` as `src/a.ts`; null when no file is left. */
function cleanPath(raw: string): string | null {
  const segments: string[] = [];
  for (const s of raw.replace(/[#?].*$/s, '').split('/')) {
    if (s === '' || s === '.') continue;
    // a link climbs from the design's own folder to the repository's root
    if (s === '..') segments.pop();
    else segments.push(s);
  }
  const path = segments.join('/');
  return path && path.length <= PATH_MAX_CHARS ? path : null;
}

/**
 * The files that a design's **Modules and Files** section names, each once, in their order: `#[[file:…]]` references,
 * links into the repository, and paths with a folder and an ending (`src/refunds.ts`) in the text, in code or in a
 * table. Not a folder, and not a name alone: `order.total` reads like a file and is none.
 *
 * Only a low-level design is written with that section. In a design without it, the files are those of its `#[[file:…]]`
 * references, wherever they stand: what **Link to code** and the agent put beside the parts that the spec changes.
 */
export function filesOfDesign(markdown: string): DesignFile[] {
  const files = new Map<string, DesignFile>();
  const add = (repository: string | null, raw: string) => {
    const path = cleanPath(raw);
    if (path && files.size < DESIGN_FILES_MAX) files.set(`${repository?.toLowerCase() ?? ''}\u0000${path}`, { repository, path });
  };
  const references = (text: string) =>
    text.replace(CODE_REFERENCE_PATTERN, (_, kind: string, target: string) => {
      const named = repositoryReferenceOf(target);
      if (kind === 'file') add(named?.repository ?? null, named?.path ?? target.trim());
      return ' ';
    });
  const sections = sectionsOf(markdown).filter((section) => section.path.some((h) => FILES_HEADINGS.has(headingKey(h))));
  if (sections.length === 0) references(markdown);
  for (const section of sections) {
    let text = references([section.path.at(-1)!, ...section.lines].join('\n'));
    text = text.replace(LINK, (_, href: string) => {
      if (!/^[a-z][a-z0-9+.-]*:|^\/\/|^#/i.test(href) && /\.[\p{L}\p{N}]{1,12}(?:[#?].*)?$/u.test(href)) add(null, safeDecode(href));
      return '] ';
    });
    for (const [run] of text.replace(ADDRESS, ' ').matchAll(RUN)) {
      if (run.length <= RUN_MAX_CHARS && run.includes('/')) for (const [path] of run.matchAll(PATH)) add(null, path);
    }
  }
  return [...files.values()];
}

function safeDecode(href: string): string {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}
