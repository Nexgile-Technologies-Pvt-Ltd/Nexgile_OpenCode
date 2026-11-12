/**
 * The Hooks panel's read-only hooks.json rows (MSH-16, hooks finding 11): a hook with a name is
 * listed by its name, on any event (also one the hook form does not offer, such as
 * BeforeTaskComplete); without one by its description, else its id.
 */
import { afterAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listHooksJsonEntries } from '../list.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'hooks-list-')));
afterAll(() => {
  removeTrustedFolder(root);
  rmSync(root, { recursive: true, force: true });
});

describe('listHooksJsonEntries', () => {
  it('carries the hook\'s name, so the row shows "Named final check" and not its id', () => {
    mkdirSync(join(root, '.nexgile'));
    writeFileSync(join(root, '.nexgile', 'hooks.json'), JSON.stringify({ version: 1, hooks: [
      { id: 'named-btc', name: 'Named final check', event: 'BeforeTaskComplete', command: 'true' },
      { id: 'described-btc', description: 'Runs the tests', event: 'BeforeTaskComplete', command: 'true' },
      { id: 'bare-btc', event: 'BeforeTaskComplete', command: 'true' },
    ] }));
    addTrustedFolder(root);
    const byId = Object.fromEntries(listHooksJsonEntries(root).filter(entry => entry.scope === 'project').map(entry => [entry.id, entry]));
    expect(byId['named-btc']).toMatchObject({ name: 'Named final check' });
    expect(byId['described-btc']).toMatchObject({ description: 'Runs the tests' });
    expect(byId['described-btc']!.name).toBeUndefined();
    expect(byId['bare-btc']!.name).toBeUndefined();
  });
});
