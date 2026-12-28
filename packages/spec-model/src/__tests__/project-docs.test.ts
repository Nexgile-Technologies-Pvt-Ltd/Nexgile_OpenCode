/**
 * SPC-08 step 1: the starter set of product and steering documents. Each template is a valid steering file whose
 * front matter gives the inclusion of the issue's table, its headings are the table's sections, and a new document
 * that names a template starts with that template's text.
 */
import { describe, expect, it } from 'bun:test';
import {
  defaultDesignExportPath,
  DESIGN_SCOPES,
  designFrontMatterOf,
  designStartFor,
  designTemplateSections,
  isProjectDocName,
  MAX_PROJECT_DOC_BYTES,
  newDesignDocMarkdown,
  newProjectDocMarkdown,
  PROJECT_DOC_KINDS,
  projectDocNameOf,
  STARTER_PROJECT_DOCS,
  starterProjectDoc,
  starterProjectDocCalled,
  type DesignScope,
} from '../project-docs.ts';
import { MAX_STEERING_FILE_BYTES, parseSteeringContent } from '../steering/front-matter.ts';

const TABLE: ReadonlyArray<[name: string, kind: string, title: string, inclusion: string, sections: string[]]> = [
  ['product', 'steering', 'Product', 'always', ['Purpose', 'Users', 'Key features', 'Goals and non-goals']],
  ['tech', 'steering', 'Technology', 'always', ['Stack', 'Commands', 'Conventions']],
  ['structure', 'steering', 'Project structure', 'always', ['Top-level layout', 'Where things go']],
  ['problem', 'product', 'Problem and goals', 'manual', ['The problem today', 'Who has it', 'What changes when it is solved', 'Goals for this release']],
  ['users', 'product', 'Users and journeys', 'manual', ['Kinds of users', 'Main journeys', 'What each one needs']],
  ['measures', 'product', 'Measures of success', 'manual', []],
  ['constraints', 'product', 'Constraints and non-goals', 'manual', ['Technical constraints', 'Rules and policies', 'Non-goals']],
];

describe('the starter set', () => {
  it('holds the seven documents of the table, in order, steering first', () => {
    expect(STARTER_PROJECT_DOCS.map((d) => [d.name, d.kind, d.title, d.inclusion, [...d.sections]])).toEqual(TABLE.map((row) => [...row]));
  });

  it.each(TABLE.map((row) => [row[0], row[3]] as const))('%s parses as a steering file with inclusion %s and no warning', (name, inclusion) => {
    const doc = starterProjectDoc(name)!;
    const parsed = parseSteeringContent(doc.markdown);
    expect(parsed.inclusion).toBe(inclusion as never);
    expect(parsed.warning).toBeUndefined();
    expect(parsed.fileMatchPattern).toBeUndefined();
    expect(parsed.description).toBeUndefined();
    // The body is the document without its front matter, starting with the title
    expect(parsed.body.trimStart().startsWith(`# ${doc.title}\n`)).toBe(true);
  });

  it.each(TABLE.map((row) => [row[0], row[4]] as const))('%s has its sections as second-level headings, in order', (name, sections) => {
    const markdown = starterProjectDoc(name)!.markdown;
    expect([...markdown.matchAll(/^## (.+)$/gm)].map((m) => m[1])).toEqual([...sections]);
    expect([...markdown.matchAll(/^# (.+)$/gm)]).toHaveLength(1);
  });

  it('gives measures a table with the four columns', () => {
    const markdown = starterProjectDoc('measures')!.markdown;
    expect(markdown).toContain('| Measure | Today | Target | How it is measured |\n| --- | --- | --- | --- |\n');
  });

  it('starts every template with front matter, ends it with one newline and keeps it small', () => {
    for (const doc of STARTER_PROJECT_DOCS) {
      expect(doc.markdown.startsWith(`---\ninclusion: ${doc.inclusion}\n---\n\n# ${doc.title}\n`)).toBe(true);
      expect(doc.markdown.endsWith('\n')).toBe(true);
      expect(doc.markdown.endsWith('\n\n')).toBe(false);
      expect(doc.markdown).not.toContain('\r');
      expect(new TextEncoder().encode(doc.markdown).length).toBeLessThan(2048);
    }
  });

  it('writes no desktop draft note: a cloud project has no files the text was drawn from', () => {
    for (const doc of STARTER_PROJECT_DOCS) expect(doc.markdown).not.toMatch(/Draft written|<!--/);
  });

  it('is frozen and its names are valid document names', () => {
    expect(Object.isFrozen(STARTER_PROJECT_DOCS)).toBe(true);
    for (const doc of STARTER_PROJECT_DOCS) {
      expect(isProjectDocName(doc.name)).toBe(true);
      expect(PROJECT_DOC_KINDS).toContain(doc.kind);
    }
    expect(new Set(STARTER_PROJECT_DOCS.map((d) => d.name)).size).toBe(7);
  });

  it('knows no other template', () => {
    expect(starterProjectDoc('design')).toBeUndefined();
    expect(starterProjectDoc('')).toBeUndefined();
    expect(starterProjectDoc('Product')).toBeUndefined();
  });

  it('finds one by its name, its title or the name made from its title', () => {
    for (const doc of STARTER_PROJECT_DOCS) {
      for (const text of [doc.name, doc.title, doc.title.toUpperCase(), projectDocNameOf(doc.title)!]) expect(starterProjectDocCalled(text)?.name).toBe(doc.name);
    }
    for (const text of ['', '登录', 'Problem and goals of the shop']) expect(starterProjectDocCalled(text)).toBeUndefined();
  });
});

describe('document names', () => {
  it.each(['a', 'tech', 'api-guide', '0-start', 'x'.repeat(64)])('accepts %s', (name) => {
    expect(isProjectDocName(name)).toBe(true);
  });

  it.each(['', 'Tech', '../tech', 'tech.md', '-tech', 'a b', 'x'.repeat(65), 'tech\n', 'téch', 'a_b'])('refuses %j', (name) => {
    expect(isProjectDocName(name)).toBe(false);
  });
});

describe('a new document', () => {
  it('starts with the template text when it names one, whatever its own name and title', () => {
    expect(newProjectDocMarkdown('steering', 'My tech', 'tech')).toBe(starterProjectDoc('tech')!.markdown);
    expect(newProjectDocMarkdown('product', 'Goals', 'problem')).toBe(starterProjectDoc('problem')!.markdown);
  });

  it('starts with front matter and its title otherwise: always for steering, manual for product', () => {
    expect(newProjectDocMarkdown('steering', 'API rules')).toBe('---\ninclusion: always\n---\n\n# API rules\n');
    expect(newProjectDocMarkdown('product', 'Pricing')).toBe('---\ninclusion: manual\n---\n\n# Pricing\n');
    expect(parseSteeringContent(newProjectDocMarkdown('product', 'Pricing')).inclusion).toBe('manual');
  });

  it('ignores a template that is not in the set', () => {
    expect(newProjectDocMarkdown('steering', 'API rules', 'nope')).toBe('---\ninclusion: always\n---\n\n# API rules\n');
  });

  it('keeps the title on one line and never writes an empty heading', () => {
    expect(newProjectDocMarkdown('product', '  Two\nlines\t here ')).toBe('---\ninclusion: manual\n---\n\n# Two lines here\n');
    expect(newProjectDocMarkdown('product', '   ')).toBe('---\ninclusion: manual\n---\n\n# Untitled\n');
  });
});

describe('limits', () => {
  it('holds a product or steering document to the steering file limit, so an export is never cut', () => {
    expect(MAX_PROJECT_DOC_BYTES).toBe(MAX_STEERING_FILE_BYTES);
    expect(MAX_PROJECT_DOC_BYTES).toBe(256 * 1024);
  });
});

// SPC-09 step 2: the system design templates.
describe('system design documents', () => {
  const SECTIONS: Record<string, string[]> = {
    overview: ['Context', 'Services', 'Data stores', 'Outside systems', 'Diagram', 'Decisions'],
    service: ['Responsibility', 'Interfaces', 'Data it owns', 'Depends on', 'Running it', 'Diagram'],
    module: ['Responsibility', 'Public interface', 'Where it lives', 'Used by', 'Tests'],
    // DOC-3
    decision: ['Context', 'Decision', 'Consequences', 'Status', 'Date'],
    // MAP-4
    feature: ['How it works', 'Parts it uses', 'Data', 'When something fails', 'Decisions'],
  };

  it('knows what a design can be about', () => {
    // the same as `DESIGN_SCOPES` of platform-client (specs-project-docs.test.ts there)
    expect(DESIGN_SCOPES).toEqual(['overview', 'service', 'module', 'decision', 'category', 'feature']);
  });

  // a category's document starts with the project's text (design-blocks.test.ts)
  it.each(DESIGN_SCOPES.filter((s) => s !== 'category').map((s) => [s]))('%s: front matter inclusion manual, kind system-design, its scope; the sections of the issue, in order', (scope) => {
    const md = newDesignDocMarkdown(scope, 'Billing service');
    expect(md.startsWith(`---\ninclusion: manual\nkind: system-design\nscope: ${scope}\n---\n\n# Billing service\n`)).toBe(true);
    expect([...md.matchAll(/^## (.+)$/gm)].map((m) => m[1])).toEqual(SECTIONS[scope]!);
    expect(designTemplateSections(scope)).toEqual(SECTIONS[scope]!);
    // the desktop reads it as a steering file that reaches a chat only when named
    const parsed = parseSteeringContent(md);
    expect(parsed.inclusion).toBe('manual');
    expect(parsed.body.trimStart().startsWith('# Billing service')).toBe(true);
    expect(designFrontMatterOf(md)).toEqual({ systemDesign: true, scope, category: null });
  });

  it('the overview has a services table and a flowchart; the service a flowchart', () => {
    const overview = newDesignDocMarkdown('overview', 'System overview');
    expect(overview).toContain('| Service | Responsibility | Technology | Owner |');
    expect(overview).toContain('```mermaid\nflowchart LR\n');
    expect(newDesignDocMarkdown('service', 'Auth')).toContain('```mermaid\nflowchart LR\n');
  });

  it('beside the sections of an agent only the title stays of the starting text, and what a decision says of its status and day', () => {
    const start = (scope: DesignScope) => newDesignDocMarkdown(scope, 'Billing service', { today: '2026-12-24' });
    const front = (scope: DesignScope) => `---\ninclusion: manual\nkind: system-design\nscope: ${scope}\n---\n\n# Billing service\n`;
    for (const scope of ['overview', 'service', 'module'] as const) expect(designStartFor(scope, start(scope), '## Overview\n\nInvoices.')).toBe(front(scope));
    expect(designStartFor('decision', start('decision'), '## Decision\n\nOne queue.')).toBe(`${front('decision')}\n## Status\n\nProposed\n\n## Date\n\n2026-12-24\n`);
    expect(designStartFor('decision', start('decision'), '## Status\n\nAccepted\n\n## Decision\n\nOne queue.')).toBe(`${front('decision')}\n## Date\n\n2026-12-24\n`);
    // a template of the project's own: without front matter, and with a line before its title
    expect(designStartFor('service', '# Our service\n\nWhy.\n\n## Owner\n\n_Who._\n', '## Owner\n\nTeam A')).toBe('# Our service\n');
    expect(designStartFor('service', '---\n# ours\ninclusion: manual\n---\n\nInternal\n\n# Our service\n', 'x')).toBe('---\n# ours\ninclusion: manual\n---\n\n# Our service\n');
  });

  it('reads kind and scope from front matter only, quoted or not, and nothing else', () => {
    expect(designFrontMatterOf('---\ninclusion: manual\nkind: "system-design"\nscope: \'module\' # note\n---\n# X\n')).toEqual({ systemDesign: true, scope: 'module', category: null });
    expect(designFrontMatterOf('---\ninclusion: manual\n---\n# X\n')).toEqual({ systemDesign: false, scope: null, category: null });
    expect(designFrontMatterOf('---\nkind: system-design\nscope: galaxy\n---\n')).toEqual({ systemDesign: true, scope: null, category: null });
    expect(designFrontMatterOf('# X\n\nkind: system-design\n')).toEqual({ systemDesign: false, scope: null, category: null });
    expect(designFrontMatterOf('---\ndescription: |\n  kind: system-design\n---\n')).toEqual({ systemDesign: false, scope: null, category: null });
    // DOC-3: a category's name, as written by hand too; only with the category scope
    expect(designFrontMatterOf('---\nkind: system-design\nscope: category\ncategory: Integrations # ours\n---\n')).toEqual({ systemDesign: true, scope: 'category', category: 'Integrations' });
    expect(designFrontMatterOf('---\nkind: system-design\nscope: module\ncategory: Integrations\n---\n')).toEqual({ systemDesign: true, scope: 'module', category: null });
  });

  it('exports to <steering_root>/design-<name>.md by default', () => {
    expect(defaultDesignExportPath('.nexgile/steering', 'billing')).toBe('.nexgile/steering/design-billing.md');
  });
});
