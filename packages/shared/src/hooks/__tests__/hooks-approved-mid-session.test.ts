/**
 * A project hook the person approves while a chat in that folder is open runs
 * in that chat from then on; a hook added to the file without approval does not.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

  // Found in the app: a folder picked after the first message had its hooks approved, and none ran until a restart
  describe('the chat\'s folder is changed', () => {
    let other: string;
    beforeEach(() => {
      other = mkdtempSync(join(tmpdir(), 'hooks-other-folder-'));
      mkdirSync(join(other, '.nexgile'), { recursive: true });
      addTrustedFolder(other);
    });
    afterEach(() => {
      removeTrustedFolder(other);
      rmSync(other, { recursive: true, force: true });
    });
    const hooksOf = (folder: string, hooks: Array<Record<string, unknown>>) => {
      mkdirSync(join(folder, '.nexgile'), { recursive: true });
      writeFileSync(join(folder, '.nexgile', 'hooks.json'), JSON.stringify({ version: 1, hooks }));
    };
    const ran = async (session: HookSession) => (await session.emit('UserPromptSubmit', { fields: {} })).runs.map(run => `${run.hookId} ${run.status}`);

    it('runs the approved hooks of the new folder and none of the folder it left', async () => {
      writeHooks([{ id: 'of-first', event: 'UserPromptSubmit', command: 'true' }]);
      approveListedProjectHooks(root);
      hooksOf(other, [{ id: 'of-second', event: 'UserPromptSubmit', command: 'true' }, { id: 'file', event: 'FileChanged', matcher: { subjects: ['a.txt'] }, command: 'true' }]);
      const session = new HookSession({ sessionId: 'moved', projectRoot: root, onRun: () => {} });
      expect(await ran(session)).toEqual(['of-first ok']);

      session.changeProject(other);
      expect(session.projectRoot).toBe(other);
      // Not approved yet: nothing runs
      expect(await ran(session)).toEqual([]);
      approveListedProjectHooks(other);
      expect(await ran(session)).toEqual(['of-second ok']);
      expect(session.watchedFiles()).toEqual([join(other, 'a.txt')]);

      session.changeProject(root);
      expect(await ran(session)).toEqual(['of-first ok']);
      expect(session.watchedFiles()).toEqual([]);
      session.dispose();
    });

    it('lets a run that is under way finish with the approval of the folder it started in', async () => {
      hooksOf(other, []);
      writeHooks(['one', 'two'].map(id => ({ id, event: 'UserPromptSubmit', command: 'true' })));
      approveListedProjectHooks(root);
      const session = new HookSession({ sessionId: 'moved-2', projectRoot: root, onRun: () => {} });
      const running = ran(session);
      session.changeProject(other);
      expect(await running).toEqual(['one ok', 'two ok']);
      expect(await ran(session)).toEqual([]);
      session.dispose();
    });

    it('keeps the project\'s hooks in a folder inside it, until that folder has some of its own', async () => {
      writeHooks([{ id: 'guard', event: 'UserPromptSubmit', command: 'true' }]);
      approveListedProjectHooks(root);
      const inside = join(root, 'src');
      mkdirSync(inside);
      const session = new HookSession({ sessionId: 'moved-3', projectRoot: root, onRun: () => {} });
      session.changeProject(inside);
      expect(await ran(session)).toEqual(['guard ok']);

      hooksOf(inside, [{ id: 'own', event: 'UserPromptSubmit', command: 'true' }]);
      expect(await ran(session)).toEqual(['guard ok']);
      await Bun.sleep(5);
      approveListedProjectHooks(inside);
      expect(await ran(session)).toEqual(['own ok']);
      session.dispose();
    });

    it('keeps the global hooks the session started with', () => {
      const global = { scope: 'global', hook: { id: 'everywhere', event: 'Stop', enabled: true, matcher: {} } };
      const project = (id: string) => ({ scope: 'project', hook: { id, event: 'Stop', enabled: true, matcher: {} } });
      let edited = false;
      const session = new HookSession({
        sessionId: 'moved-4', projectRoot: root, onRun: () => {}, isProjectTrusted: () => true,
        loadSnapshot: folder => ({ hooks: [...(edited ? [] : [global]), project(folder === root ? 'first' : 'second')], issues: [], takenAt: 1 }) as never,
      });
      const ids = () => session.getSnapshot().hooks.map(h => h.hook.id);
      expect(ids()).toEqual(['everywhere', 'first']);
      edited = true;
      session.changeProject(other);
      expect(ids()).toEqual(['everywhere', 'second']);
      session.dispose();
    });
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

  // Found in the app: a hook was changed and approved again, and the open chat ran neither the old nor the new version
  it.skipIf(process.platform === 'win32')('runs a changed hook once it is approved again, in its new version and its old place', async () => {
    writeHooks([
      { id: 'first', event: 'UserPromptSubmit', command: 'sh', args: ['-c', 'echo old >> ran.txt'] },
      { id: 'second', event: 'UserPromptSubmit', command: 'true' },
    ]);
    approveListedProjectHooks(root);
    const session = new HookSession({ sessionId: 'mid-session-4', projectRoot: root, onRun: () => {} });
    const ran = async () => {
      rmSync(join(root, 'ran.txt'), { force: true });
      const { runs } = await session.emit('UserPromptSubmit', { fields: {} });
      return { runs: runs.length, wrote: existsSync(join(root, 'ran.txt')) ? readFileSync(join(root, 'ran.txt'), 'utf-8').trim() : null };
    };
    expect(await ran()).toEqual({ runs: 2, wrote: 'old' });

    writeHooks([
      { id: 'first', event: 'UserPromptSubmit', command: 'sh', args: ['-c', 'echo new >> ran.txt'] },
      { id: 'second', event: 'UserPromptSubmit', command: 'true' },
    ]);
    // The edit alone changes nothing for this chat
    expect(await ran()).toEqual({ runs: 2, wrote: 'old' });

    await Bun.sleep(5);
    approveListedProjectHooks(root);
    expect(await ran()).toEqual({ runs: 2, wrote: 'new' });
    expect(session.getSnapshot().hooks.filter(h => h.scope === 'project').map(h => h.hook.id)).toEqual(['first', 'second']);
    session.dispose();
  });
});
