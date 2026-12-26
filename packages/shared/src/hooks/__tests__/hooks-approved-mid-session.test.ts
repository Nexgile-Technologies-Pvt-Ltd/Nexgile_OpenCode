/**
 * A project hook the person approves while a chat in that folder is open runs
 * in that chat from then on; a hook added to the file without approval does not.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approveListedProjectHooks } from '../../agent-hooks/sources.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { HookSession } from '../session.ts';
import { hooksJsonApprovalId } from '../trust.ts';

let root: string;

function writeHooks(hooks: Array<Record<string, unknown>>): void {
  writeFileSync(join(root, '.nexgile', 'hooks.json'), JSON.stringify({ version: 1, hooks }, null, 2));
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hooks-mid-session-'));
  mkdirSync(join(root, '.nexgile'), { recursive: true });
  writeHooks([]);
  addTrustedFolder(root);
});

afterEach(() => {
  removeTrustedFolder(root);
  rmSync(root, { recursive: true, force: true });
});

describe('project hooks approved while a chat is open', () => {
  it('run in that chat once approved, and only the approved ones', async () => {
    const session = new HookSession({ sessionId: 'mid-session', projectRoot: root, onRun: () => {} });
    expect(session.hasHooksForEvent('UserPromptSubmit')).toBe(false);

    writeHooks([
      { id: 'mark-prompt', event: 'UserPromptSubmit', command: 'true' },
      { id: 'later', event: 'Stop', command: 'true' },
    ]);
    // Written to the file, not approved: the chat keeps what it started with
    expect(session.hasHooksForEvent('UserPromptSubmit')).toBe(false);

    await Bun.sleep(5);
    approveListedProjectHooks(root);
    expect(session.hasHooksForEvent('UserPromptSubmit')).toBe(true);
    expect(session.hasHooksForEvent('Stop')).toBe(true);
    session.dispose();
  });

  // Found in the app: the chat was open before the folder was trusted, and its approved hooks ran only after a restart
  it('run in a chat that was open before the folder was trusted, and stop when the trust is taken away', async () => {
    removeTrustedFolder(root);
    writeHooks([{ id: 'mark-prompt', event: 'UserPromptSubmit', command: 'true' }]);
    const session = new HookSession({ sessionId: 'mid-session-3', projectRoot: root, onRun: () => {} });
    const ran = async () => (await session.emit('UserPromptSubmit', { fields: {} })).runs.map(run => run.status);
    expect(await ran()).toEqual([]);
    addTrustedFolder(root);
    expect(await ran()).toEqual([]);

    approveListedProjectHooks(root);
    expect(await ran()).toEqual(['ok']);

    removeTrustedFolder(root);
    expect(await ran()).toEqual([]);
    session.dispose();
  });

  it('picks up only the hooks approved as they are now', async () => {
    const session = new HookSession({ sessionId: 'mid-session-2', projectRoot: root, onRun: () => {} });
    session.getSnapshot();
    writeHooks([
      { id: 'approved', event: 'PreToolUse', command: 'true' },
      { id: 'not-approved', event: 'PostToolUse', command: 'true' },
    ]);
    await Bun.sleep(5);
    approveListedProjectHooks(root, [hooksJsonApprovalId('approved')]);
    expect(session.hasHooksForEvent('PreToolUse')).toBe(true);
    expect(session.hasHooksForEvent('PostToolUse')).toBe(false);
    session.dispose();
  });
});
