/** DPH-6, EAS-1: how complete a page is, in numbers, for a page, for a feature with everything below it, and what a page is about. */
import { describe, expect, test } from 'bun:test';
import { builtInFeatureTemplate, renderFeatureTemplate } from '../feature-template.ts';
import { addDepths, depthOf, depthState, openingSentence, treeDepths, type PageDepth } from '../page-depth.ts';

const depth = (over: Partial<PageDepth> = {}): PageDepth => ({ requirements: 2, criteria: 9, open: 0, unchecked: 0, ...over });
const EMPTY = depth({ requirements: 0, criteria: 0 });

describe('depthOf', () => {
  const page = { requirements: 3, criteria: 12, cases: { normal_way: [3, 0, 0], limits: [1, 1, 1], old_one: [0, 0, 3] } } as const;

  test('counts what is open and what nobody looked at, of the cases that are on', () => {
    expect(depthOf(page, ['normal_way', 'limits', 'wrong_input'])).toEqual({ requirements: 3, criteria: 12, open: 2, unchecked: 3 });
    expect(depthOf(page, ['normal_way'])).toEqual({ requirements: 3, criteria: 12, open: 0, unchecked: 0 });
    expect(depthOf(page, ['old_one']).open).toBe(3);
  });

  test('a case named twice counts once, one with the name of a property of every object is not found', () => {
    expect(depthOf(page, ['limits', 'limits']).open).toBe(2);
    expect(depthOf(page, ['constructor', '__proto__'])).toMatchObject({ open: 0, unchecked: 6 });
  });

  test('says nothing below zero when a requirement left the page since it was counted', () => {
    expect(depthOf({ requirements: 1, criteria: 0, cases: { limits: [2, 0, 0] } }, ['limits'])).toMatchObject({ open: 0, unchecked: 0 });
  });
});

test('depthState says a page is complete only when every case of every requirement is settled', () => {
  expect(depthState(EMPTY)).toBe('empty');
  expect(depthState(depth({ open: 1, unchecked: 4 }))).toBe('open');
  expect(depthState(depth({ unchecked: 1 }))).toBe('unchecked');
  expect(depthState(depth())).toBe('complete');
});

describe('treeDepths', () => {
  const f = (id: string, parentId: string | null, d: PageDepth) => ({ id, parentId, depth: d });

  test('a feature stands for everything below it, over five levels', () => {
    const chain = ['a', 'b', 'c', 'd', 'e'].map((id, i, all) => f(id, all[i - 1] ?? null, i === 4 ? depth({ open: 3 }) : i === 0 ? EMPTY : depth()));
    const of = treeDepths(chain);
    expect(of.get('a')).toEqual({ requirements: 8, criteria: 36, open: 3, unchecked: 0, state: 'open' });
    expect(of.get('e')).toMatchObject({ requirements: 2, state: 'open' });
    expect(of.get('b')?.state).toBe('open');
  });

  test('one without requirements of its own is as complete as its sub-features', () => {
    const of = treeDepths([f('p', null, EMPTY), f('x', 'p', depth()), f('y', 'p', depth())]);
    expect(of.get('p')).toMatchObject({ requirements: 4, state: 'complete' });
  });

  test('a sub-feature that is not written yet keeps every feature above it from being complete', () => {
    const of = treeDepths([f('top', null, depth()), f('p', 'top', EMPTY), f('x', 'p', depth()), f('y', 'p', EMPTY)]);
    expect([...of].map(([id, d]) => [id, d.state])).toEqual([['x', 'complete'], ['y', 'empty'], ['p', 'partly'], ['top', 'partly']]);
    expect(treeDepths([f('p', null, EMPTY), f('y', 'p', EMPTY)]).get('p')?.state).toBe('empty');
  });

  test('a parent that is not there, and a circle, end', () => {
    expect(treeDepths([f('x', 'gone', depth())]).get('x')?.state).toBe('complete');
    const circle = treeDepths([f('x', 'y', depth()), f('y', 'x', depth()), f('z', 'z', depth())]);
    expect(circle.size).toBe(3);
    expect(circle.get('z')).toMatchObject({ requirements: 2 });
  });

  test('no feature, and 1,000 of them', () => {
    expect(treeDepths([]).size).toBe(0);
    const many = Array.from({ length: 1000 }, (_, i) => f(`${i}`, i % 5 === 0 ? null : `${i - (i % 5)}`, depth({ open: 1 })));
    const from = performance.now();
    expect(treeDepths(many).get('995')).toMatchObject({ requirements: 10, open: 5 });
    expect(performance.now() - from).toBeLessThan(200);
  });
});

test('addDepths of none is nothing', () => expect(addDepths([])).toEqual({ requirements: 0, criteria: 0, open: 0, unchecked: 0 }));

describe('openingSentence', () => {
  const says = (body: string) => openingSentence(`# Basket\n\n${body}`);

  test('is the first sentence under the title, without marks and links', () => {
    expect(says('A customer **collects** what they [want](https://a.example/x) to buy, e.g. shoes. It keeps for 30 days.')).toBe('A customer collects what they want to buy, e.g. shoes.');
    expect(says('**Basket** holds *everything*.')).toBe('Basket holds everything.');
    expect(says('Der Kunde sammelt, z. B. Schuhe. Und mehr.')).toBe('Der Kunde sammelt, z. B. Schuhe.');
    expect(says('## Overview\n\nOne sentence\nover two lines.\n\nAnother.')).toBe('One sentence over two lines.');
  });

  test('is no guidance, list, table, note, code, rule line or front matter', () => {
    expect(says('_Who uses it, what for, and where it starts._\n\n<what it is for>\n\n- a\n\n1. b\n\n| a | b |\n| - | - |\n\n> quote\n\n---\n\n```\ncode\n```\n<!-- a\nnote -->\n\n**Overview**\n\nThis one.')).toBe('This one.');
    expect(openingSentence('---\ntitle: a\nsummary: hidden\n---\n\n# X\n\nShown.')).toBe('Shown.');
    expect(says('As a <role>, I want <this>.')).toBeNull();
    expect(openingSentence('')).toBeNull();
  });

  test('is none on a page that nobody filled in, and none where the requirements begin', () => {
    for (const language of ['en', 'de', 'fr'] as const) expect(openingSentence(renderFeatureTemplate(builtInFeatureTemplate(language), { title: 'Basket', prefix: 'BAS' }))).toBeNull();
    expect(openingSentence('# Basket\n\n### REQ-BAS-001: Add\n\nAs a customer, I want it.', 3)).toBeNull();
  });

  test('ends between two words when it is long', () => {
    const long = says('basket '.repeat(60))!;
    expect(Array.from(long).length).toBeLessThanOrEqual(200);
    expect(long).toMatch(/basket…$/);
    expect(says(`a${'😀'.repeat(300)}`)!.isWellFormed()).toBe(true);
  });
});
