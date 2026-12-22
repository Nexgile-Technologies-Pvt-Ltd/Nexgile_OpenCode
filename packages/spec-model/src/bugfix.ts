/**
 * Bugfix specs (E5-5, KR-71).
 *
 * A bug spec's first document is `bugfix.md` instead of `requirements.md`. It
 * pins down the bug before anyone touches code:
 *
 *   ## Current Behaviour     what happens now, with steps to reproduce
 *   ## Expected Behaviour    what should happen (EARS criteria)
 *   ## Unchanged Behaviour   what must keep working exactly as today
 *   ## Root Cause           why it happens: where, and the faulty logic
 *
 * Like a feature spec it then has `design.md` (the fix design) and `tasks.md`
 * (reproduce with a failing test, fix, guard the unchanged behaviour). This
 * module holds the templates, a parser and a completeness check for bugfix.md.
 * LNG-3: the headings are read in German and French too (`ears-languages.ts`).
 * Pure: no filesystem access.
 */
import { parseEarsStatement, renderEars } from './ears.ts';
import { criterionLanguage, documentLanguage, EARS_LANGUAGES, isTranslatedHeading, labelled, languageFrontMatter, systemWord, type SpecLanguage } from './ears-languages.ts';
import { STARTER_TEXTS } from './starter-texts.ts';

export type BugfixSectionId = 'current' | 'expected' | 'unchanged' | 'rootCause';

export const BUGFIX_SECTIONS: ReadonlyArray<{ id: BugfixSectionId; heading: string; aliases: RegExp; placeholder: string }> = [
  {
    id: 'current',
    heading: 'Current Behaviour',
    aliases: /^(current|actual|observed)\s+behaviou?r$/i,
    placeholder: '<What happens today, with exact steps to reproduce, the environment, and any error output.>',
  },
  {
    id: 'expected',
    heading: 'Expected Behaviour',
    aliases: /^(expected|desired|correct)\s+behaviou?r$/i,
    placeholder: 'WHEN <the steps above are followed> THEN THE system SHALL <correct response>',
  },
  {
    id: 'unchanged',
    heading: 'Unchanged Behaviour',
    aliases: /^(unchanged|preserved|existing|regression)\s+behaviou?r$/i,
    placeholder: '<Behaviour that must keep working exactly as it does now, so the fix does not cause regressions.>',
  },
  {
    id: 'rootCause',
    heading: 'Root Cause',
    aliases: /^root\s*cause(\s+analysis)?$/i,
    placeholder: '<Why the bug happens: the file and function, and the faulty logic or assumption.>',
  },
];

/** The section a `##` heading opens, in any language, or undefined. */
export function bugfixSectionOfHeading(text: string): BugfixSectionId | undefined {
  return BUGFIX_SECTIONS.find((s) => s.aliases.test(text) || isTranslatedHeading(s.id, text))?.id;
}

export interface BugfixDocument {
  title?: string;
  /** Text of each section (trimmed), keyed by section id; missing sections are absent. */
  sections: Partial<Record<BugfixSectionId, string>>;
  /** Numbered steps found under Current Behavior (`1. …`). */
  reproductionSteps: string[];
  /** Expected-behaviour lines that are EARS statements. */
  expectedCriteria: string[];
}

export function parseBugfixMd(markdown: string): BugfixDocument {
  const doc: BugfixDocument = { sections: {}, reproductionSteps: [], expectedCriteria: [] };
  let current: BugfixSectionId | undefined;
  const buf: Partial<Record<BugfixSectionId, string[]>> = {};
  for (const line of markdown.split(/\r?\n/)) {
    const h1 = /^#\s+(.+)$/.exec(line);
    if (h1) {
      doc.title ??= h1[1]!.trim();
      continue;
    }
    const h = /^#{2}\s+(.+?)\s*$/.exec(line);
    if (h) {
      current = bugfixSectionOfHeading(h[1]!.trim());
      if (current) buf[current] ??= [];
      continue;
    }
    if (current) buf[current]!.push(line);
  }
  for (const [id, lines] of Object.entries(buf) as Array<[BugfixSectionId, string[]]>) {
    doc.sections[id] = lines.join('\n').trim();
  }
  for (const line of (buf.current ?? [])) {
    const m = /^\s*\d+[.)]\s+(.+)$/.exec(line);
    if (m) doc.reproductionSteps.push(m[1]!.trim());
  }
  for (const line of (buf.expected ?? [])) {
    const text = line.replace(/^\s*(?:\d+[.)]|[-*+])\s+/, '').trim();
    if (text && parseEarsStatement(text, criterionLanguage(text) ?? 'en')) doc.expectedCriteria.push(text);
  }
  return doc;
}

export interface BugfixIssue {
  section: BugfixSectionId;
  severity: 'error' | 'warning';
  message: string;
}

function isPlaceholder(text: string | undefined): boolean {
  if (!text) return true;
  const stripped = text.replace(/<[^>]*>/g, '').replace(/[#>*_`\-\d.)\s]/g, '');
  return stripped.length === 0;
}

/** `<placeholder>` text outside inline code. */
function hasPlaceholders(text: string): boolean {
  return /<[a-z][^<>\n`]*>/i.test(text.replace(/`[^`]*`/g, ''));
}

/**
 * What is missing before bugfix.md can be approved. LNG-3: `language` is the one its messages name headings and the
 * form of a criterion in; absent: the document's own.
 */
export function validateBugfixMd(markdown: string | BugfixDocument, language?: SpecLanguage): BugfixIssue[] {
  const doc = typeof markdown === 'string' ? parseBugfixMd(markdown) : markdown;
  const own = language ?? (typeof markdown === 'string' ? documentLanguage(markdown, [...doc.expectedCriteria, ...Object.values(doc.sections)]).language : 'en');
  const { headings, patterns } = EARS_LANGUAGES[own];
  const issues: BugfixIssue[] = [];
  for (const s of BUGFIX_SECTIONS) {
    const text = doc.sections[s.id];
    if (text === undefined) issues.push({ section: s.id, severity: 'error', message: `Missing "## ${headings[s.id].text}" section.` });
    else if (isPlaceholder(text)) issues.push({ section: s.id, severity: 'error', message: `"${headings[s.id].text}" is still empty.` });
    else if (hasPlaceholders(text)) issues.push({ section: s.id, severity: 'error', message: `"${headings[s.id].text}" still has template placeholders (<…>).` });
  }
  if (doc.sections.current && !isPlaceholder(doc.sections.current) && doc.reproductionSteps.length === 0) {
    issues.push({ section: 'current', severity: 'warning', message: `${headings.current.text} has no numbered steps to reproduce.` });
  }
  if (doc.sections.expected && !isPlaceholder(doc.sections.expected) && doc.expectedCriteria.length === 0) {
    issues.push({ section: 'expected', severity: 'warning', message: `${headings.expected.text} has no EARS criterion ("${own === 'en' ? 'WHEN … THEN THE system SHALL …' : patterns.event.template.replace(/<[^>]*>/g, '…')}").` });
  }
  return issues;
}

export interface BugfixTemplateInput {
  /** Short bug title. */
  title: string;
  /** What the user reported: the Summary. */
  report?: string;
}

/** A `bugfix.md` skeleton: a Summary, then the four sections. */
export function buildBugfixTemplate(input: BugfixTemplateInput, language: SpecLanguage = 'en'): string {
  const { headings } = EARS_LANGUAGES[language];
  const texts = STARTER_TEXTS[language].bugfix;
  const [summary, summaryHint] = texts.summary;
  const out = [`${languageFrontMatter(language)}# ${labelled(language, headings.bugfixDocument.text, input.title)}`, '', `## ${summary}`, '', input.report?.trim() || summaryHint, ''];
  for (const { id } of BUGFIX_SECTIONS) {
    out.push(`## ${headings[id].text}`, '');
    if (id === 'current') out.push(`### ${texts.steps}`, '', `1. ${texts.step}`, `2. ${texts.step}`, '', texts.current);
    else out.push(id === 'expected' ? renderEars('event', { ...texts.expected, system: systemWord(language) }, language) : texts[id]);
    out.push('');
  }
  return out.join('\n');
}

/** `design.md` skeleton for a bug spec: the fix design. */
export function buildBugfixDesignTemplate(title: string, language: SpecLanguage = 'en'): string {
  const texts = STARTER_TEXTS[language].fixDesign;
  return [
    `# ${labelled(language, texts.title, title)}`,
    '',
    ...texts.sections.flatMap(([heading, hint]) => [`## ${heading}`, '', hint, '']),
    `## ${texts.testPlan}`,
    '',
    ...texts.tests.map((test) => `- ${test}`),
    '',
  ].join('\n');
}

/** `tasks.md` skeleton for a bug spec. */
export function buildBugfixTasksTemplate(language: SpecLanguage = 'en'): string {
  const texts = STARTER_TEXTS[language].fixTasks;
  return [
    `# ${STARTER_TEXTS[language].tasks.title}`,
    '',
    `- [ ] 1. ${texts.reproduce}`,
    `  - ${texts.steps}`,
    `- [ ] 2. ${texts.fix}`,
    '  - _Depends: 1_',
    `- [ ] 3. ${texts.guard}`,
    '  - _Depends: 1_',
    `- [ ] 4. ${texts.run}`,
    '  - _Depends: 2, 3_',
    '',
  ].join('\n');
}

/** Guidance for the agent while it writes bugfix.md, with the headings and the EARS form of its language. */
export function bugfixPromptGuide(language: SpecLanguage = 'en'): string {
  const { headings, patterns } = EARS_LANGUAGES[language];
  const { summary, steps } = STARTER_TEXTS[language].bugfix;
  return [
    `Write bugfix.md with a short "## ${summary[0]}", then exactly these sections:`,
    `- "## ${headings.current.text}": what happens now, with a "### ${steps}" numbered list, the environment and any error output. Investigate the code and reproduce the bug if you can.`,
    `- "## ${headings.expected.text}": the correct behaviour as EARS criteria ("${language === 'en' ? 'WHEN <steps> THEN THE system SHALL <response>' : patterns.event.template}").`,
    `- "## ${headings.unchanged.text}": what must keep working exactly as today, so the fix causes no regression.`,
    `- "## ${headings.rootCause.text}": the file and function at fault and why, from reading the code (say how sure you are).`,
    'Do not change any code while writing the spec.',
  ].join('\n');
}

/** The guide of a bug report in English. */
export const BUGFIX_PROMPT_GUIDE = bugfixPromptGuide();
