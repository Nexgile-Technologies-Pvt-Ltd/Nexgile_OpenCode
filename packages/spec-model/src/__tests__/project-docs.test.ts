/**
 * SPC-08 step 1: the starter set of product and steering documents. Each template is a valid steering file whose
 * front matter gives the inclusion of the issue's table, its headings are the table's sections, and a new document
 * that names a template starts with that template's text.
 */
import { describe, expect, it } from 'bun:test';
import {
  isProjectDocName,
  MAX_PROJECT_DOC_BYTES,
  newProjectDocMarkdown,
  PROJECT_DOC_KINDS,
  STARTER_PROJECT_DOCS,
  starterProjectDoc,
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
