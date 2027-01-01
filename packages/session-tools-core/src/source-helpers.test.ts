/** A source is a folder with a plain name under `sources/`: what lies somewhere else is none, whatever an agent calls it. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getSourceConfigPath, getSourcePath, loadSourceConfig, sourceConfigExists, sourceExists } from './source-helpers.ts';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'source-helpers-'));
  for (const folder of [join(root, 'sources', 'tickets'), join(root, 'sessions', 'theirs')]) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'config.json'), JSON.stringify({ name: folder.endsWith('theirs') ? 'only for them' : 'Tickets', type: 'mcp' }));
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the folder of a source', () => {
  it('is found by its name', () => {
    expect(sourceExists(root, 'tickets')).toBe(true);
    expect(sourceConfigExists(root, 'tickets')).toBe(true);
    expect(loadSourceConfig(root, 'tickets')?.name).toBe('Tickets');
    expect(loadSourceConfig(root, 'other')).toBeNull();
  });

  it('is never another folder', () => {
    for (const slug of ['../sessions/theirs', join(root, 'sessions', 'theirs'), 'tickets/../../sessions/theirs', '..\\sessions\\theirs', '..', '.', '', ' ']) {
      expect([slug, sourceExists(root, slug), sourceConfigExists(root, slug), loadSourceConfig(root, slug)]).toEqual([slug, false, false, null]);
      expect(() => getSourcePath(root, slug)).toThrow('Invalid source');
      expect(() => getSourceConfigPath(root, slug)).toThrow('Invalid source');
    }
  });
});
