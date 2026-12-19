import { describe, expect, it } from 'bun:test';
import { buildBugfixDesignTemplate } from '../bugfix.ts';
import { buildDesignTemplate } from '../flows.ts';
import { newProjectDocMarkdown, STARTER_PROJECT_DOCS } from '../project-docs.ts';
import { buildStarterDocument } from '../starter-documents.ts';
import { hasOwnText, starterLines } from '../starter-text.ts';

const PRODUCT_STARTERS = STARTER_PROJECT_DOCS.map((d) => d.markdown);

describe('hasOwnText (ACC-3)', () => {
  it('every starter product and steering document, and a new one with only its title, holds none', () => {
    for (const doc of STARTER_PROJECT_DOCS) expect([doc.name, hasOwnText(doc.markdown)]).toEqual([doc.name, false]);
    expect(hasOwnText(newProjectDocMarkdown('product', 'Roadmap'))).toBe(false);
    expect(hasOwnText(newProjectDocMarkdown('steering', 'API rules'))).toBe(false);
    expect(hasOwnText('')).toBe(false);
    expect(hasOwnText('\uFEFF---\ninclusion: manual\n---\n\n# Glossary\n')).toBe(false);
  });

  it('every design starter holds none: headings alone, the high- and low-level layouts, a bug fix design with its own lines given', () => {
    expect(hasOwnText(buildStarterDocument('design', 'Sign-in', undefined, 'feature'))).toBe(false);
    expect(hasOwnText(buildDesignTemplate('Sign-in', 'high-level'))).toBe(false);
    expect(hasOwnText(buildDesignTemplate('Sign-in', 'low-level'))).toBe(false);
    const bugfix = buildBugfixDesignTemplate('Lockout too long');
    // its test plan bullets are text, unless they are named as the starter
    expect(hasOwnText(bugfix)).toBe(true);
    expect(hasOwnText(bugfix, [bugfix])).toBe(false);
    expect(hasOwnText(bugfix, starterLines([bugfix]))).toBe(false);
  });

  it('one line of the team’s own makes it hold text: under a heading, in a list, in a table, after front matter', () => {
    const product = STARTER_PROJECT_DOCS.find((d) => d.name === 'product')!.markdown;
    expect(hasOwnText(`${product}\nPeople book rooms in two clicks.\n`)).toBe(true);
    expect(hasOwnText(product.replace('_What the product does, and the problem it solves._', 'A booking tool for teams.'))).toBe(true);
    expect(hasOwnText('# Users\n\n- Office managers\n')).toBe(true);
    const measures = STARTER_PROJECT_DOCS.find((d) => d.name === 'measures')!.markdown;
    expect(hasOwnText(measures)).toBe(false);
    expect(hasOwnText(`${measures}| Bookings a day | 40 | 400 | The booking log |\n`)).toBe(true);
    expect(hasOwnText('---\ninclusion: always\n---\n\nUse Bun.\n')).toBe(true);
    expect(hasOwnText('# Design\n\n<b>Bold</b> words.\n')).toBe(true);
    expect(hasOwnText('# Design\n\n```ts\nconst a = 1\n```\n')).toBe(true);
    expect(hasOwnText('# 設計\n\n認証はパスキーで行う。\n')).toBe(true);
  });

  it('comments, rules, hint rows and the given starters are not', () => {
    expect(hasOwnText('# Plan\n\n<!-- Numbered tasks\n  go here -->\n\n<!-- one line -->\n')).toBe(false);
    expect(hasOwnText('| _a_ | <b> |\n| --- | :---: |\n|  |  |\n')).toBe(false);
    expect(hasOwnText('# T\n\nKept from the template.\n', PRODUCT_STARTERS.concat('Kept from the template.'))).toBe(false);
    // the same line spaced differently is the same line
    expect(hasOwnText('   Kept   from the template.  ', ['Kept from the template.'])).toBe(false);
    // an unclosed front matter is text
    expect(hasOwnText('---\ninclusion: always\nUse Bun.\n')).toBe(true);
  });
});
