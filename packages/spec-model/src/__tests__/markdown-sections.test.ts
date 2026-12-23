import { describe, expect, test } from 'bun:test';
import { documentPassages, sectionsOf } from '../markdown-sections.ts';

describe('sectionsOf', () => {
  test('each heading starts a section with the headings above it; the text before the first has none', () => {
    const md = 'Before.\n\n# Refunds\n\nIntro.\n\n## Limits\n\n14 days.\n\n# Returns\n\nLater.';
    expect(sectionsOf(md).map((s) => [s.path, s.lines.join('\n').trim()])).toEqual([
      [[], 'Before.'],
      [['Refunds'], 'Intro.'],
      [['Refunds', 'Limits'], '14 days.'],
      [['Returns'], 'Later.'],
    ]);
  });

  test('setext headings count, a table, a list and code do not', () => {
    expect(sectionsOf('Refunds\n=======\n\nLimits\n---\n14 days').map((s) => s.path)).toEqual([[], ['Refunds'], ['Refunds', 'Limits']]);
    expect(sectionsOf('| a |\n---\n- item\n---\n~~~\n# not one\n~~~').map((s) => s.path)).toEqual([[]]);
  });

  test('a heading without words is text; a very long one is cut', () => {
    expect(sectionsOf('#\n\ntext').map((s) => s.path)).toEqual([[]]);
    expect(sectionsOf(`# ${'x'.repeat(500)} ##`)[1]!.path[0]).toHaveLength(200);
  });
});

test('documentPassages: a heading can be quoted as well as the text under it', () => {
  expect(documentPassages('# Refunds\r\n\r\n14 days.')).toEqual([
    { headingPath: [], text: '' },
    { headingPath: ['Refunds'], text: 'Refunds' },
    { headingPath: ['Refunds'], text: '\n14 days.' },
  ]);
});
