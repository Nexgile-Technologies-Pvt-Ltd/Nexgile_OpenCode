/**
 * LNG-3: the starting texts in German and French. Every document has the sections of the English one, in their order;
 * the checks read it as they read the English one (the same criteria, the same tasks, the same rows, no finding the
 * English one does not have); a requirements document and a bug report say their language, and nothing English is left
 * in them but what a program reads.
 */
import { describe, expect, test } from 'bun:test';
import { runSpecChecks, type SpecCheckFile } from '../checks.ts';
import { mappingRows, migrationChecks } from '../data-migration.ts';
import { EARS_LANGUAGES, SPEC_LANGUAGES, writtenLanguage, type SpecLanguage } from '../ears-languages.ts';
import { isStrictEars, parseRequirementsMd } from '../ears.ts';
import { findTemplatePlaceholders } from '../placeholders.ts';
import { decisionFieldsOf, DESIGN_SCOPES, designTemplateSections, newDesignDocMarkdown } from '../project-docs.ts';
import { DEFAULT_REQUIREMENTS_STANDARD } from '../requirement-ids.ts';
import { buildStarterDocument, starterTitleOnly, type StarterOptions } from '../starter-documents.ts';
import { hasOwnText } from '../starter-text.ts';
import { starterHeadings } from '../starter-texts.ts';
import { parseTasksMd } from '../tasks-md.ts';
import { builtInTemplate, TEMPLATE_TYPES } from '../templates.ts';
import type { SpecDocKind, SpecType } from '../types.ts';
import type { DesignLevel } from '../flows.ts';

const OTHERS = SPEC_LANGUAGES.filter((language) => language !== 'en');
const BOTH = { ...DEFAULT_REQUIREMENTS_STANDARD, terminology: true, behaviourRules: true };

/** Every starting document of a spec: a name, and how it is built. */
const DOCUMENTS: ReadonlyArray<{ name: string; kind: SpecDocKind; type?: SpecType; level?: DesignLevel; options?: StarterOptions }> = [
  { name: 'requirements', kind: 'requirements' },
  { name: 'requirements with every section and stable IDs', kind: 'requirements', options: { standard: { ...BOTH, requirementIds: 'stable' } } },
  { name: 'design', kind: 'design' },
  { name: 'high-level design', kind: 'design', level: 'high-level' },
  { name: 'low-level design', kind: 'design', level: 'low-level' },
  { name: 'tasks', kind: 'tasks' },
  { name: 'bug report', kind: 'bugfix', type: 'bugfix' },
  { name: 'fix design', kind: 'design', type: 'bugfix' },
  { name: 'fix tasks', kind: 'tasks', type: 'bugfix' },
  { name: 'migration requirements', kind: 'requirements', options: { starter: 'data_migration', standard: BOTH } },
  { name: 'AI feature requirements', kind: 'requirements', options: { starter: 'ai_feature', standard: BOTH } },
  { name: 'migration design', kind: 'design', options: { starter: 'data_migration' } },
  { name: 'migration tasks', kind: 'tasks', options: { starter: 'data_migration' } },
];
const build = (d: (typeof DOCUMENTS)[number], language: SpecLanguage, title = 'X1') => buildStarterDocument(d.kind, title, undefined, d.type, d.level, undefined, { ...d.options, language });

/** The shape of a document: the level of each heading, and for every other line what it starts with. */
const shape = (markdown: string) =>
  markdown
    .replace(/^---\nlanguage: \w+\n---\n\n/, '')
    .split('\n')
    .map((line) => /^(#+|- \[ \]|-|\d+\.|\||_(?:Requirements|Depends):|_|<|\*\*)/.exec(line.trim())?.[0] ?? (line.trim() ? 'text' : ''));

describe('the starting text of every document', () => {
  for (const document of DOCUMENTS) {
    test(`${document.name}: the same sections, lines and blanks as in English`, () => {
      const english = shape(build(document, 'en'));
      for (const language of OTHERS) expect({ language, shape: shape(build(document, language)) }).toEqual({ language, shape: english });
    });

    test(`${document.name}: read with the same criteria and tasks, and no finding the English one does not have`, () => {
      const run = (language: SpecLanguage) => {
        const files: SpecCheckFile[] = [{ kind: document.kind, markdown: build(document, language) }];
        const result = runSpecChecks(files, { type: document.type ?? 'feature' });
        return { codes: result.findings.map((f) => f.code).sort(), criteria: result.traceability?.criteria.map((c) => c.id) ?? [], tasks: result.traceability?.tasks ?? 0 };
      };
      for (const language of OTHERS) expect({ language, ...run(language) }).toEqual({ language, ...run('en') });
    });
  }

  test('the title names the feature, and the text of the person goes into the introduction or the summary', () => {
    for (const language of OTHERS) {
      const requirements = buildStarterDocument('requirements', 'Kasse $& {{title}}', 'Zahlen in einem Schritt.', 'feature', undefined, undefined, { language });
      expect(requirements).toContain('Kasse $& {{title}}');
      expect(requirements).toContain(`## ${EARS_LANGUAGES[language].headings.introduction.text}\n\nZahlen in einem Schritt.\n`);
      expect(buildStarterDocument('bugfix', 'Absturz', 'Es stürzt ab.', 'bugfix', undefined, undefined, { language })).toContain('\n\nEs stürzt ab.\n');
    }
  });

  test('a requirements document and a bug report say their language; a design and a task list do not', () => {
    for (const language of OTHERS) {
      for (const document of DOCUMENTS) {
        const says = document.kind === 'requirements' || document.kind === 'bugfix';
        expect({ name: document.name, language: writtenLanguage(build(document, language))?.value }).toEqual({ name: document.name, language: says ? language : undefined });
      }
    }
    for (const document of DOCUMENTS) expect(writtenLanguage(build(document, 'en'))).toBeNull();
  });

  test('no English heading is left, and a starting text is not text of the team', () => {
    const english = new Set(starterHeadings('en'));
    // words that are the same in both languages
    const same = new Set(['User Story:', 'Introduction', 'Architecture', 'Interfaces']);
    for (const language of OTHERS) {
      for (const heading of starterHeadings(language)) if (english.has(heading)) expect(same.has(heading) ? null : heading).toBeNull();
      for (const document of DOCUMENTS.filter((d) => d.kind === 'design' && !d.options)) expect({ name: document.name, own: hasOwnText(build(document, language), [build(document, language)]) }).toEqual({ name: document.name, own: false });
    }
  });

  test('a migration: its criteria are in EARS form and its tables are read', () => {
    for (const language of OTHERS) {
      const requirements = build(DOCUMENTS.find((d) => d.name === 'migration requirements')!, language);
      const criteria = parseRequirementsMd(requirements).requirements.flatMap((r) => r.criteria);
      expect(criteria.length).toBeGreaterThan(2);
      for (const c of criteria) if (!c.text.includes('<')) expect({ text: c.text, strict: isStrictEars(c.text, language) }).toEqual({ text: c.text, strict: true });
      // the tables are found by their columns, which are the same in every language
      const of = (name: string, l: SpecLanguage) => build(DOCUMENTS.find((d) => d.name === name)!, l);
      expect(migrationChecks(requirements)).toHaveLength(migrationChecks(of('migration requirements', 'en'))!.length);
      expect(mappingRows(of('migration design', language))).toHaveLength(mappingRows(of('migration design', 'en'))!.length);
    }
  });

  test('every task is read, with the criteria it covers', () => {
    for (const document of DOCUMENTS.filter((d) => d.kind === 'tasks')) {
      const read = (language: SpecLanguage) => parseTasksMd(build(document, language)).tasks.map((task) => ({ id: task.id, requirements: task.requirements }));
      for (const language of OTHERS) expect(read(language)).toEqual(read('en'));
    }
  });

  test('a document with its title only keeps the front matter that says its language', () => {
    expect(starterTitleOnly('requirements', 'Kasse', 'feature', 'de')).toBe('---\nlanguage: de\n---\n\n# Anforderungsdokument: Kasse\n');
    expect(starterTitleOnly('design', 'Caisse', 'feature', 'fr')).toBe('# Document de conception : Caisse\n');
    expect(starterTitleOnly('requirements', 'Checkout', 'feature', 'en')).toBe('# Requirements Document: Checkout\n');
  });
});

describe('the built-in templates and the system design documents', () => {
  test('spec, system design and feature templates are in the language; steering, product and work item templates stay in English', () => {
    for (const language of OTHERS) {
      for (const type of TEMPLATE_TYPES) {
        const same = builtInTemplate(type, { ...DEFAULT_REQUIREMENTS_STANDARD, language }) === builtInTemplate(type);
        expect({ type, same }).toEqual({ type, same: !type.startsWith('spec-') && !type.startsWith('system-design-') && type !== 'feature' });
      }
    }
  });

  test("an own template's {{prefix}} is the prefix the built-in documents beside it have: the small words of the project's language are left out", () => {
    const own = builtInTemplate('spec-migration-requirements', { ...DEFAULT_REQUIREMENTS_STANDARD, requirementIds: 'stable', language: 'de' });
    expect(own).toContain('REQ-{{prefix}}-001');
    for (const [title, language, prefix] of [['Umzug der alten Cluster', 'de', 'UAC'], ['Reprise de la facturation', 'fr', 'RF'], ['Move of the old clusters', 'en', 'MOC']] as const) {
      const options = { language, starter: 'data_migration', standard: { ...DEFAULT_REQUIREMENTS_STANDARD, requirementIds: 'stable', language } } as const;
      const requirements = buildStarterDocument('requirements', title, undefined, 'feature', undefined, own, options);
      expect(requirements).toContain(`### REQ-${prefix}-001:`);
      // the tasks are the built-in ones, and what they cite is in the requirements
      expect(buildStarterDocument('tasks', title, undefined, 'feature', undefined, undefined, options)).toContain(`_Requirements: AC-${prefix}-001.1, AC-${prefix}-001.2_`);
    }
    expect(buildStarterDocument('design', 'Umzug der alten Cluster', undefined, 'feature', undefined, '{{prefix}}', { language: 'de', idPrefix: 'OLD' })).toBe('OLD');
  });

  test('a system design document has the sections of the English one, and a decision its status and date', () => {
    for (const scope of DESIGN_SCOPES) {
      for (const language of OTHERS) {
        expect(designTemplateSections(scope, language)).toHaveLength(designTemplateSections(scope).length);
        const markdown = newDesignDocMarkdown(scope, 'Zahlung', { language });
        expect(shape(markdown).filter((s) => s.startsWith('#'))).toEqual(shape(newDesignDocMarkdown(scope, 'Zahlung')).filter((s) => s.startsWith('#')));
        expect(findTemplatePlaceholders(markdown)).toEqual(findTemplatePlaceholders(newDesignDocMarkdown(scope, 'Zahlung')));
      }
    }
    expect(decisionFieldsOf(newDesignDocMarkdown('decision', 'Zahlung', { language: 'de' })).status).toBe('Vorgeschlagen');
    expect(decisionFieldsOf('## Status\n\nAngenommen\n\n## Datum\n\n2026-12-22\n')).toEqual({ status: 'Angenommen', date: '2026-12-22' });
    expect(decisionFieldsOf('## Statut\n\nAcceptée\n\n## Date\n\n2026-12-22\n')).toEqual({ status: 'Acceptée', date: '2026-12-22' });
  });
});
