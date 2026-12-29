/**
 * Spec folder names (SPC-01 moved them here from packages/shared/src/specs/storage.ts, which re-exports them and
 * keeps its own tests): the desktop app and platform-api name a spec the same way.
 */
import { describe, expect, test } from 'bun:test';
import { fileTitle, MAX_SPEC_NAME_LENGTH, nextFreeSpecName, savedName, slugifySpecName } from '../spec-names.ts';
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

describe('fileTitle, what the name of a saved file says of a title', () => {
  const cases: Array<[string, string]> = [
    // a title in Latin letters: as its folder
    ['Größe/Maß: „Kasse“ "v2" <b>', 'grosse-mass-kasse-v2-b'],
    ['Dark mode 🌙', 'dark-mode'],
    ['AUX', 'aux-1'],
    // any other script keeps its letters, with the Latin ones beside them
    ['عربة التسوق', 'عربة-التسوق'],
    ['登录 v2', '登录-v2'],
    ['Сводка: Größe & Преис', 'сводка-grosse-преис'],
    ['ΣΧΕΔΙΟ', 'σχεδιο'],
    ['हिन्दी दस्तावेज़', 'हिन्दी-दस्तावेज़'.normalize('NFC')],
    ['../../登录\\x', '登录-x'],
    ['\u202e登录\u0000', '登录'],
    // nothing to say
    ['!!!', ''],
    ['🧾', ''],
    ['', ''],
  ];
  for (const [title, name] of cases) test(`${JSON.stringify(title)} → ${JSON.stringify(name)}`, () => expect(fileTitle(title)).toBe(name));

  test('at most 64 characters, never cut inside one, and no dash at an end', () => {
    expect([...fileTitle('登'.repeat(200))]).toHaveLength(MAX_SPEC_NAME_LENGTH);
    expect([...fileTitle('𠮷'.repeat(200))].every((c) => c === '𠮷')).toBe(true);
    expect(fileTitle(`${'登'.repeat(63)} 录`)).toBe('登'.repeat(63));
  });
});

describe('savedName', () => {
  test('the name something has; its title where the app only stood in for a name', () => {
    expect(savedName('saved-basket', 'Saved basket')).toBe('saved-basket');
    // renamed later: the folder keeps its name, and so does the file
    expect(savedName('saved-basket', '登录')).toBe('saved-basket');
    expect([savedName('spec', '登录'), savedName('spec-12', 'عربة'), savedName('document-2', '登录')]).toEqual(['登录', 'عربة', '登录']);
    expect([savedName('spec-2', '🧾'), savedName('spec-2', ''), savedName('spectacle', '登录')]).toEqual(['spec-2', 'spec-2', 'spectacle']);
    // a folder name made of the few Latin letters of a title
    expect([savedName('v2', '登录 v2'), savedName('v2-3', '登录 v2'), savedName('2', '登录 2'), savedName('x-2', '登录 x')]).toEqual(['登录-v2', '登录-v2', '登录-2', '登录-x']);
    expect([savedName('v2', 'Login v2'), savedName('v2', '登录 v3')]).toEqual(['v2', 'v2']);
    // a spec that somebody did call "Spec 2"
    expect(savedName('spec-2', 'Spec 2')).toBe('spec-2');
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
