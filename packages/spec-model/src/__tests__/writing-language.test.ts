/**
 * LNG-3: the language an agent writes a document in, and what the prompts say of it. A document's own language wins
 * over the project's, also when its sources are in another one; an answer that leaves the front matter out takes
 * nothing away; and a project and a document in English get the prompts they always had.
 */
import { describe, expect, test } from 'bun:test';
import { buildAnalyzeRequirementsJobPrompt, applyCriterionRewrites, parseAnalyzeRequirementsJobReply } from '../agent-jobs-checks.ts';
import { buildSpecAgentJobPrompt, documentLanguageLines, specAgentGuideFor, type SpecAgentJobPromptInput } from '../agent-jobs.ts';
import { analyzeRequirements } from '../analyze.ts';
import { EARS_LANGUAGES, frontMatterWithLanguage, writtenLanguage, type SpecLanguage } from '../ears-languages.ts';
import { EARS_PROMPT_GUIDE, isStrictEars, requirementsPromptGuide, translatedFormsGuide } from '../ears.ts';
import { BUGFIX_PROMPT_GUIDE } from '../bugfix.ts';
import { DEFAULT_REQUIREMENTS_STANDARD } from '../requirement-ids.ts';
import { buildStarterDocument } from '../starter-documents.ts';
import { starterHeadings } from '../starter-texts.ts';
import { keepLanguageFrontMatter, writingLanguageOf } from '../writing-language.ts';

const starter = (kind: 'requirements' | 'design' | 'tasks' | 'bugfix', language: SpecLanguage) => buildStarterDocument(kind, 'Kasse', undefined, kind === 'bugfix' ? 'bugfix' : 'feature', undefined, undefined, { language });
const GERMAN = '# Kasse\n\n### Anforderung 1: Zahlen\n\n#### Akzeptanzkriterien\n\n1. WENN der Kunde zahlt, MUSS das System die Bestellnummer anzeigen\n';
const ENGLISH = '# Checkout\n\n### Requirement 1: Pay\n\n#### Acceptance Criteria\n\n1. WHEN the customer pays THEN THE system SHALL show the order number\n';

describe('the language a document is written in', () => {
  test("requirements and a bug report: what they say or show, else the project's", () => {
    expect(writingLanguageOf({ kind: 'requirements', markdown: starter('requirements', 'fr') }, [], 'de')).toBe('fr');
    expect(writingLanguageOf({ kind: 'bugfix', markdown: starter('bugfix', 'de') }, [], 'en')).toBe('de');
    expect(writingLanguageOf({ kind: 'requirements', markdown: GERMAN }, [], 'en')).toBe('de');
    expect(writingLanguageOf({ kind: 'requirements', markdown: ENGLISH }, [], 'de')).toBe('en');
    expect(writingLanguageOf({ kind: 'requirements', markdown: '' }, [], 'fr')).toBe('fr');
    // the front matter wins over the text
    expect(writingLanguageOf({ kind: 'requirements', markdown: `---\nlanguage: fr\n---\n\n${GERMAN}` }, [], 'en')).toBe('fr');
  });

  test('a design or a task list: its own sentences, else its spec, else the project', () => {
    const others = [{ kind: 'requirements', markdown: GERMAN }];
    expect(writingLanguageOf({ kind: 'design', markdown: starter('design', 'en') }, others, 'en')).toBe('de');
    expect(writingLanguageOf({ kind: 'design', markdown: starter('design', 'en') }, [], 'fr')).toBe('fr');
    expect(writingLanguageOf({ kind: 'design', markdown: '# Design\n\nThe service reads the order and writes it to the table when the payment is made.\n' }, others, 'de')).toBe('en');
    expect(writingLanguageOf({ kind: 'tasks', markdown: '# Plan\n\n- [ ] 1. Die Tabelle für die Bestellungen anlegen und mit dem Dienst verbinden\n' }, [], 'en')).toBe('de');
    // code says nothing about the language
    expect(writingLanguageOf({ kind: 'design', markdown: '# Entwurf\n\n```ts\n// the order is read when the payment is made and the row is written to the table\n```\n' }, others, 'en')).toBe('de');
  });
});

describe('the front matter of an answer', () => {
  const base = starter('requirements', 'de');

  test('is put back when the answer left it out, as the document has it', () => {
    expect(keepLanguageFrontMatter(base, '# Anforderungsdokument: Kasse\n')).toBe('---\nlanguage: de\n---\n\n# Anforderungsdokument: Kasse\n');
    expect(keepLanguageFrontMatter(base, '\n\n# Anforderungsdokument: Kasse\n')).toBe('---\nlanguage: de\n---\n\n# Anforderungsdokument: Kasse\n');
    expect(keepLanguageFrontMatter('---\r\nlanguage: de\r\nowner: Kai\r\n---\r\n# A\r\n', '# B\n')).toBe('---\r\nlanguage: de\r\nowner: Kai\r\n---\r\n# B\n');
  });

  test('is never what the answer writes: it takes no suggestion, and the language is a person\'s choice', () => {
    const french = '---\nlanguage: fr\n---\n\n# Document\n';
    expect(keepLanguageFrontMatter(base, french)).toBe('---\nlanguage: de\n---\n\n# Document\n');
    expect(keepLanguageFrontMatter(ENGLISH, french)).toBe('# Document\n');
    expect(keepLanguageFrontMatter(base, base)).toBe(base);
    expect(keepLanguageFrontMatter(base, '')).toBe('---\nlanguage: de\n---\n\n');
    expect(keepLanguageFrontMatter(ENGLISH, GERMAN)).toBe(GERMAN);
    expect(keepLanguageFrontMatter('---\n\nA rule first.\n', '# B\n')).toBe('# B\n');
  });

  test('a language chosen for a document changes its line only', () => {
    expect(frontMatterWithLanguage('', 'de')).toBe('language: de');
    expect(frontMatterWithLanguage('language: de', 'fr')).toBe('language: fr');
    expect(frontMatterWithLanguage('# note\nowner: Kai\nlanguage: "Deutsch" # ours\nversion: 2', 'en')).toBe('# note\nowner: Kai\nlanguage: en\nversion: 2');
    expect(frontMatterWithLanguage('owner: Kai', 'de')).toBe('language: de\nowner: Kai');
    expect(writtenLanguage(`---\n${frontMatterWithLanguage('owner: Kai', 'de')}\n---\n`)?.value).toBe('de');
  });
});

describe('what the prompts say', () => {
  const input = (target: SpecAgentJobPromptInput['target'], more: Partial<SpecAgentJobPromptInput> = {}): SpecAgentJobPromptInput => ({
    kind: 'draft',
    flow: 'requirements-first',
    target,
    specName: 'Kasse',
    specType: target === 'bugfix' ? 'bugfix' : 'feature',
    documents: [],
    repositoryAvailable: false,
    ...more,
  });

  test('in English: the guides and the prompts are what they were', () => {
    expect(requirementsPromptGuide(DEFAULT_REQUIREMENTS_STANDARD)).toBe(EARS_PROMPT_GUIDE);
    expect(EARS_PROMPT_GUIDE).toContain('- Use SHALL (never should, must or will). One behaviour per criterion.');
    expect(specAgentGuideFor('bugfix', 'bugfix')).toBe(BUGFIX_PROMPT_GUIDE);
    for (const target of ['requirements', 'design', 'tasks', 'bugfix'] as const) expect(buildSpecAgentJobPrompt(input(target))).not.toContain('Write all of it in');
  });

  test('a German project that keeps an English document says so, with the English guide', () => {
    const prompt = buildSpecAgentJobPrompt(input('requirements', { language: 'en' }));
    expect(prompt).toContain('Write all of it in English, also where a source');
    expect(prompt).toContain(EARS_PROMPT_GUIDE);
  });

  test('in German and French: the headings, the keywords and the six patterns of the language, and none of the English ones', () => {
    for (const language of ['de', 'fr'] as const) {
      const { headings, patterns, englishName } = EARS_LANGUAGES[language];
      const prompt = buildSpecAgentJobPrompt(input('requirements', { language, requirementsStandard: { ...DEFAULT_REQUIREMENTS_STANDARD, terminology: true, behaviourRules: true, language: 'en' } }));
      for (const id of ['introduction', 'terminology', 'requirements', 'criteria', 'behaviourRules'] as const) expect(prompt).toContain(headings[id].text);
      for (const { template, example } of Object.values(patterns)) {
        expect(prompt).toContain(template);
        expect(isStrictEars(example, language)).toBe(true);
      }
      expect(prompt).toContain(`Write all of it in ${englishName}`);
      expect(prompt).toContain('Quote a source in the language it is in.');
      expect(prompt).toContain("Where the team's writing rules or a skill name the English headings or keywords");
      for (const english of ['Acceptance Criteria', 'SHALL', 'WHEN ', 'WHILE ']) expect({ english, there: prompt.includes(english) }).toEqual({ english, there: false });
    }
  });

  test('a design, a fix design, a bug report and a task list are asked for with the headings of their starting text', () => {
    for (const language of ['de', 'fr'] as const) {
      const known = new Set(starterHeadings(language));
      const named = (guide: string) => [...guide.split('\n').at(-1)!.matchAll(/"## ([^"]+)"/g)].map((m) => m[1]!);
      const design = specAgentGuideFor('design', 'feature', 'low-level', undefined, language);
      expect(named(design)).toHaveLength(7);
      expect(named(design).every((heading) => known.has(heading))).toBe(true);
      expect(named(specAgentGuideFor('design', 'bugfix', undefined, undefined, language))).toHaveLength(5);
      expect(specAgentGuideFor('bugfix', 'bugfix', undefined, undefined, language)).toContain(`"## ${EARS_LANGUAGES[language].headings.expected.text}"`);
      // the keys of a task list are read by programs: the same in every language
      const tasks = specAgentGuideFor('tasks', 'feature', undefined, undefined, language);
      expect(tasks).toContain('_Requirements: 1.1, 2.3_');
      expect(tasks.split('\n').at(-1)).toMatch(/^Its title is "# /);
      expect(documentLanguageLines(language).join('\n')).toContain('_Requirements: 1.1_');
    }
  });

  test('for a chat: the English names a skill uses, each with the one of the document', () => {
    const lines = translatedFormsGuide('de').join('\n');
    expect(lines).toContain('"Acceptance Criteria" is "Akzeptanzkriterien"');
    expect(lines).toContain('WENN <Auslöser>, MUSS <das System> <Reaktion> (for WHEN <trigger> THEN THE <system> SHALL <response>)');
    expect(lines).not.toContain('DÜRFEN');
  });
});

describe('an analysis of a German document', () => {
  const analysis = analyzeRequirements(GERMAN);
  const known = { criterionIds: new Set(['1.1']), requirementIds: new Set(['1']) };
  const reply = (rewrite: string) => `\`\`\`json\n${JSON.stringify({ findings: [{ category: 'ambiguity', severity: 'warning', criterionId: '1.1', message: 'x', rewrite }] })}\n\`\`\``;

  test('is asked for in German, with the German forms', () => {
    const prompt = buildAnalyzeRequirementsJobPrompt({ specName: 'Kasse', requirementsMarkdown: GERMAN, analysis, repositoryAvailable: false });
    expect(prompt).toContain('The document is in German: write each rewrite and each message in it.');
    expect(prompt).toContain(EARS_LANGUAGES.de.patterns.event.template);
    const english = buildAnalyzeRequirementsJobPrompt({ specName: 'Checkout', requirementsMarkdown: ENGLISH, analysis: analyzeRequirements(ENGLISH), repositoryAvailable: false });
    expect(english).not.toContain('The document is in');
    expect(english).toContain(EARS_PROMPT_GUIDE);
  });

  test('a rewrite is kept in the language of the document, and dropped when it is in another', () => {
    const german = 'WENN der Kunde zahlt, MUSS das System innerhalb von 2 Sekunden die Bestellnummer anzeigen';
    expect(parseAnalyzeRequirementsJobReply(reply(german), { ...known, language: 'de' })![0]).toMatchObject({ rewrite: german });
    expect(parseAnalyzeRequirementsJobReply(reply(german), known)![0]!.rewriteDropped).toBe('not_ears');
    expect(parseAnalyzeRequirementsJobReply(reply('WHEN the customer pays THEN THE system SHALL show it'), { ...known, language: 'de' })![0]!.rewriteDropped).toBe('not_ears');
  });

  test('a rewrite goes into its line, and a user story under it stays', () => {
    const markdown = '### Anforderung 1: A\n\n#### Akzeptanzkriterien\n\n1. Das System sollte\n   schnell sein\n   **User Story:** Als Kunde möchte ich A, damit B\n';
    expect(applyCriterionRewrites(markdown, new Map([['1.1', 'Das System MUSS in 2 Sekunden antworten']])).markdown).toBe('### Anforderung 1: A\n\n#### Akzeptanzkriterien\n\n1. Das System MUSS in 2 Sekunden antworten\n   **User Story:** Als Kunde möchte ich A, damit B\n');
  });
});
