/**
 * DOC-5: the template catalogue. Each type's built-in text, filled in, is byte for byte what the code writes without a
 * template (so Reset to built-in gives the code's text back); a project template replaces it; the placeholders are
 * filled in literally.
 */
import { describe, expect, test } from 'bun:test';
import { DESIGN_SCOPES, newDesignDocMarkdown, newProjectDocMarkdown, STARTER_PROJECT_DOCS } from '../project-docs.ts';
import { buildStarterDocument, type SpecStarter } from '../starter-documents.ts';
import {
  builtInTemplate,
  DESCRIPTION_PLACEHOLDER,
  designTemplateType,
  isTemplateType,
  renderedTemplateBytes,
  renderTemplate,
  specTemplateType,
  starterOfTemplateType,
  starterTemplateType,
  TEMPLATE_TYPES,
  templateGroup,
  TITLE_PLACEHOLDER,
  type TemplateType,
} from '../templates.ts';
import type { DesignLevel } from '../flows.ts';
import type { SpecDocKind, SpecType } from '../types.ts';

const SPEC_CASES: Array<{ kind: SpecDocKind; type: SpecType; level?: DesignLevel; starter?: SpecStarter; expected: TemplateType }> = [
  { kind: 'requirements', type: 'feature', expected: 'spec-requirements' },
  { kind: 'design', type: 'feature', expected: 'spec-design' },
  { kind: 'design', type: 'feature', level: 'high-level', expected: 'spec-design-high-level' },
  { kind: 'design', type: 'feature', level: 'low-level', expected: 'spec-design-low-level' },
  { kind: 'tasks', type: 'feature', expected: 'spec-tasks' },
  { kind: 'tasks', type: 'feature', level: 'low-level', expected: 'spec-tasks' },
  { kind: 'bugfix', type: 'bugfix', expected: 'spec-bugfix' },
  { kind: 'design', type: 'bugfix', expected: 'spec-bugfix-design' },
  { kind: 'tasks', type: 'bugfix', expected: 'spec-bugfix-tasks' },
  { kind: 'requirements', type: 'feature', starter: 'data_migration', expected: 'spec-migration-requirements' },
  { kind: 'design', type: 'feature', starter: 'data_migration', expected: 'spec-migration-design' },
  { kind: 'tasks', type: 'feature', starter: 'data_migration', expected: 'spec-migration-tasks' },
  { kind: 'requirements', type: 'feature', starter: 'ai_feature', expected: 'spec-ai-requirements' },
  { kind: 'design', type: 'feature', starter: 'ai_feature', expected: 'spec-design' },
  { kind: 'design', type: 'feature', level: 'high-level', starter: 'ai_feature', expected: 'spec-design-high-level' },
  { kind: 'tasks', type: 'feature', starter: 'ai_feature', expected: 'spec-tasks' },
];

describe('the catalogue', () => {
  test('26 types, unique, each a short lower-case name in one group', () => {
    expect(TEMPLATE_TYPES).toHaveLength(26);
    expect(new Set(TEMPLATE_TYPES).size).toBe(TEMPLATE_TYPES.length);
    for (const t of TEMPLATE_TYPES) {
      expect(t).toMatch(/^[a-z][a-z-]{0,63}$/);
      expect(isTemplateType(t)).toBe(true);
    }
    expect(isTemplateType('spec-nothing')).toBe(false);
    expect(isTemplateType(3)).toBe(false);
    expect(TEMPLATE_TYPES.map(templateGroup)).toEqual([
      ...Array(12).fill('spec'),
      ...Array(7).fill('product'),
      ...Array(5).fill('design'),
      'work_item',
      'feature',
    ]);
  });

  test('every starter document and every design scope has its type', () => {
    for (const doc of STARTER_PROJECT_DOCS) {
      const type = starterTemplateType(doc.name);
      expect(type).toBe(`${doc.kind}-${doc.name}` as TemplateType);
      expect(starterOfTemplateType(type!)).toEqual({ kind: doc.kind, name: doc.name });
    }
    expect(starterTemplateType('readme')).toBeNull();
    expect(starterOfTemplateType('spec-tasks')).toBeNull();
    // DOC-3: a decision has a template; a category starts from its own starting text
    expect(DESIGN_SCOPES.map(designTemplateType)).toEqual(['system-design-overview', 'system-design-service', 'system-design-module', 'system-design-decision', null, 'system-design-feature']);
  });

  test('a spec document picks the type of the branch buildStarterDocument takes', () => {
    for (const c of SPEC_CASES) expect(specTemplateType(c.kind, c.type, c.level, c.starter)).toBe(c.expected);
  });
});

describe('the built-in text is the code text', () => {
  test('spec documents: filled in with a title and a description, it is buildStarterDocument with them', () => {
    for (const c of SPEC_CASES) {
      const text = builtInTemplate(c.expected);
      // every spec template names its title, except the bugfix tasks (`# Implementation Plan` alone)
      if (c.expected !== 'spec-bugfix-tasks') expect(text).toContain(TITLE_PLACEHOLDER);
      expect(renderTemplate(text, { title: 'Checkout', description: '  Pay in one step.  ' })).toBe(buildStarterDocument(c.kind, 'Checkout', 'Pay in one step.', c.type, c.level, undefined, c.starter ? { starter: c.starter } : {}));
    }
    // the description goes where the code puts it: the introduction and the bug report
    expect(builtInTemplate('spec-requirements')).toContain(`## Introduction\n\n${DESCRIPTION_PLACEHOLDER}\n`);
    expect(builtInTemplate('spec-bugfix')).toContain(`## Summary\n\n${DESCRIPTION_PLACEHOLDER}\n`);
  });

  test('starter product and steering documents: their starter text, unchanged', () => {
    for (const doc of STARTER_PROJECT_DOCS) expect(builtInTemplate(starterTemplateType(doc.name)!)).toBe(doc.markdown);
  });

  test('system design documents: newDesignDocMarkdown with the title', () => {
    for (const scope of ['overview', 'service', 'module'] as const) expect(renderTemplate(builtInTemplate(designTemplateType(scope)!), { title: 'Billing' })).toBe(newDesignDocMarkdown(scope, 'Billing'));
    // a decision's day stays a placeholder in the template, and a document made from it gets the day
    const decision = builtInTemplate('system-design-decision');
    expect(decision).toContain('## Date\n\n{{today}}\n');
    expect(newDesignDocMarkdown('decision', 'Use Postgres', { projectTemplate: decision, today: '2026-12-19' })).toBe(newDesignDocMarkdown('decision', 'Use Postgres', { today: '2026-12-19' }));
    // another scope's template keeps a literal {{today}}, as DOC-5 fills in only its two placeholders there
    expect(newDesignDocMarkdown('service', 'Billing', { projectTemplate: '# {{title}} {{today}}\n', today: '2026-12-19' })).toBe('# Billing {{today}}\n');
  });

  test('a work item description starts empty', () => {
    expect(builtInTemplate('work-item')).toBe('');
  });
});

describe('renderTemplate', () => {
  test('fills every placeholder, literally', () => {
    expect(renderTemplate('# {{title}}\n{{description}}\n{{title}}', { title: 'A $& b', description: '$1 c' })).toBe('# A $& b\n$1 c\nA $& b');
  });

  test('a value that holds a placeholder is not filled in again; no description is empty', () => {
    expect(renderTemplate('{{title}}|{{description}}', { title: '{{description}}', description: '{{title}}' })).toBe('{{description}}|{{title}}');
    expect(renderTemplate('[{{description}}]', { title: 't' })).toBe('[]');
    expect(renderTemplate('[{{description}}]', { title: 't', description: null })).toBe('[]');
    expect(renderTemplate('no placeholders', { title: 't' })).toBe('no placeholders');
  });

  test('renderedTemplateBytes is the UTF-8 size of the filled-in text, without building it', () => {
    const bytes = (text: string) => new TextEncoder().encode(text).length;
    const cases: Array<[string, { title: string; description?: string | null }]> = [
      ['', { title: 'x' }],
      ['no placeholders, ünïcödé 🎉', { title: 'x' }],
      ['# {{title}}\n\n{{description}}\n{{title}}{{title}}', { title: 'Zahlung 💳', description: '  Bezahlen in einem Schritt.  ' }],
      ['{{descr{{title}}iption}} {{description}}', { title: 'T', description: 'é' }],
      ['{{title}}|{{description}}', { title: '{{description}}', description: '{{title}}' }],
      ['{{{{title}}}} {{description}}{{description}}', { title: '', description: null }],
    ];
    for (const [template, values] of cases) expect(renderedTemplateBytes(template, values)).toBe(bytes(renderTemplate(template, values)));
    // 256 KB of placeholders with a 2,000-character description would be about 34 MB: counted, never built
    const many = DESCRIPTION_PLACEHOLDER.repeat(Math.floor((256 * 1024) / DESCRIPTION_PLACEHOLDER.length));
    expect(renderedTemplateBytes(many, { title: 't', description: 'd'.repeat(2000) })).toBe(Math.floor((256 * 1024) / 15) * 2000);
  });
});

describe('the starters take a project template', () => {
  test('buildStarterDocument: the template, filled in; without one, the built-in text', () => {
    const template = '# {{title}}\n\n## Terminology\n\n{{description}}\n';
    expect(buildStarterDocument('requirements', 'Checkout', 'Pay.', 'feature', undefined, template)).toBe('# Checkout\n\n## Terminology\n\nPay.\n');
    // every kind and type, the design level too, takes the template it is given
    expect(buildStarterDocument('design', 'Fix', undefined, 'bugfix', undefined, template)).toBe('# Fix\n\n## Terminology\n\n\n');
    expect(buildStarterDocument('requirements', 'Checkout', undefined)).toBe(renderTemplate(builtInTemplate('spec-requirements'), { title: 'Checkout' }).replace('## Introduction\n\n\n', '## Introduction\n\n<What Checkout is, who it is for and why it is needed.>\n'));
  });

  test('newProjectDocMarkdown: a starter document takes the project template; other documents keep their front matter', () => {
    expect(newProjectDocMarkdown('product', 'Measures', 'measures', '# {{title}}\n| a |\n')).toBe('# Measures\n| a |\n');
    expect(newProjectDocMarkdown('product', '  ', 'measures', '# {{title}}\n')).toBe('# Measures of success\n');
    expect(newProjectDocMarkdown('product', 'Notes', undefined, '# {{title}}\n')).toBe('---\ninclusion: manual\n---\n\n# Notes\n');
    expect(newProjectDocMarkdown('product', 'Measures', 'measures')).toBe(STARTER_PROJECT_DOCS.find((d) => d.name === 'measures')!.markdown);
  });

  test('newDesignDocMarkdown: the project template with the title', () => {
    expect(newDesignDocMarkdown('module', '  Payments   API ', { projectTemplate: '# {{title}}\n' })).toBe('# Payments API\n');
    expect(newDesignDocMarkdown('module', '', { projectTemplate: '# {{title}}\n' })).toBe('# Untitled\n');
  });
});
