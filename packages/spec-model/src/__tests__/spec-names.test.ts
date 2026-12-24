/**
 * Spec folder names (SPC-01 moved them here from packages/shared/src/specs/storage.ts, which re-exports them and
 * keeps its own tests): the desktop app and platform-api name a spec the same way.
 */
import { describe, expect, test } from 'bun:test';
import { MAX_SPEC_NAME_LENGTH, nextFreeSpecName, slugifySpecName } from '../spec-names.ts';
import { SPEC_NAME_REGEX } from '../grammar/index.ts';

describe('slugifySpecName', () => {
  const cases: Array<[string, string]> = [
    ['Dark mode toggle!', 'dark-mode-toggle'],
    ['  Login   Flow ', 'login-flow'],
    ['Crème brûlée', 'creme-brulee'],
    ['Größe prüfen', 'grosse-prufen'],
    ['Łódź Øresund', 'lodz-oresund'],
    ['ＦＵＬＬ width', 'full-width'],
    ['--a--b--', 'a-b'],
    ['!!!', ''],
    ['日本語', ''],
    [`${'a'.repeat(63)} b`, 'a'.repeat(63)],
    ['x'.repeat(80), 'x'.repeat(64)],
    // Windows keeps these names for devices, also with an ending
    ['AUX', 'aux-1'],
    ['con', 'con-1'],
    ['COM1', 'com1-1'],
    ['Con man', 'con-man'],
    ['Contracts', 'contracts'],
  ];
  for (const [name, slug] of cases) {
    test(`${JSON.stringify(name)} → ${JSON.stringify(slug)}`, () => expect(slugifySpecName(name)).toBe(slug));
  }

  test('every non-empty slug is a valid spec name of at most 64 characters', () => {
    for (const [name] of cases) {
      const slug = slugifySpecName(name);
      if (!slug) continue;
      expect(slug.length).toBeLessThanOrEqual(MAX_SPEC_NAME_LENGTH);
      expect(SPEC_NAME_REGEX.test(slug)).toBe(true);
    }
  });
});

describe('nextFreeSpecName', () => {
  test('the slug, else -2, -3, … ; spec when nothing usable is left', () => {
    expect(nextFreeSpecName('Login flow', () => false)).toBe('login-flow');
    const taken = new Set(['login-flow', 'login-flow-2']);
    expect(nextFreeSpecName('Login flow', (s) => taken.has(s))).toBe('login-flow-3');
    expect(nextFreeSpecName('!!!', () => false)).toBe('spec');
  });

  test('a suffix still fits 64 characters, without a hyphen before it', () => {
    const base = `${'a'.repeat(62)}-b`;
    const slug = slugifySpecName(base);
    expect(slug.length).toBe(64);
    const next = nextFreeSpecName(base, (s) => s === slug);
    expect(next).toBe(`${'a'.repeat(62)}-2`);
    expect(next.length).toBeLessThanOrEqual(64);
    const tail = `${'a'.repeat(61)}-bc`;
    expect(nextFreeSpecName(tail, (s) => s === slugifySpecName(tail))).toBe(`${'a'.repeat(61)}-2`);
  });
});
