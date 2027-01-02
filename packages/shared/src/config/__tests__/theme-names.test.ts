/** A theme is asked for by its name: with a path any JSON file of the computer would come back as one. */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { getAppThemesDir, loadPresetTheme, resetPresetTheme } from '../storage/themes.ts';

const elsewhere = mkdtempSync(join(tmpdir(), 'theme-names-'));
const own = join(getAppThemesDir(), 'of-this-test.json');
const theme = JSON.stringify({ name: 'kept elsewhere', background: '#ffffff', foreground: '#000000' });

beforeAll(() => {
  mkdirSync(getAppThemesDir(), { recursive: true });
  writeFileSync(own, theme);
  writeFileSync(join(elsewhere, 'private.json'), theme);
});
afterAll(() => {
  rmSync(own, { force: true });
  rmSync(elsewhere, { recursive: true, force: true });
});

it('reads the file of that name and no other', () => {
  expect(loadPresetTheme('of-this-test')?.theme.name).toBe('kept elsewhere');
  for (const name of [relative(getAppThemesDir(), join(elsewhere, 'private')), join(elsewhere, 'private'), '../themes/of-this-test', '..', '']) {
    expect(loadPresetTheme(name)).toBeNull();
    expect(resetPresetTheme(name)).toBe(false);
  }
  expect(readFileSync(join(elsewhere, 'private.json'), 'utf8')).toBe(theme);
});
