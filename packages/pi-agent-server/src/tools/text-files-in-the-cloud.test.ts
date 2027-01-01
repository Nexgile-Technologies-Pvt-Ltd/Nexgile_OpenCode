/** In a cloud workspace the file tools of the agent open nothing that is closed there, whatever a command puts in the place of a file while they work (#2305). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setCloudDenyList } from '../../../shared/src/agent/core/cloud-path-guard';
import { createFolderTool, createTextEditTool, createTextReadTool, createTextWriteTool } from './text-files';

const SECRET = 'of-somebody-else';
const FORCED = 'NEXGILE_SANDBOX_REQUIRED';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const before = process.env[FORCED];
const root = realpathSync(mkdtempSync(join(tmpdir(), 'cloud-files-')));
const closed = join(root, 'closed');
const work = join(root, 'work');

beforeAll(() => {
  for (const folder of [closed, join(work, 'mine')]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(closed, 'note.txt'), `${SECRET}\n`);
  writeFileSync(join(closed, 'secret-name'), SECRET);
  process.env[FORCED] = '1';
  setCloudDenyList([{ path: closed, pathClass: 'run', kind: 'tree' }]);
});
afterAll(() => {
  setCloudDenyList(null);
  if (before === undefined) delete process.env[FORCED]; else process.env[FORCED] = before;
  rmSync(root, { recursive: true, force: true });
});

const run = async (tool: any, input: object): Promise<any[]> => (await tool.execute('call', input, undefined, undefined, { cwd: work })).content;
const text = (content: any[]): string => content.map(block => block.text ?? block.mimeType).join('');
const inClosed = () => readdirSync(closed).sort().map(name => [name, readFileSync(join(closed, name), 'utf8')]);

describe.skipIf(process.platform === 'win32')('the file tools of the agent in a cloud workspace', () => {
  test('work as ever on the files of the project', async () => {
    await run(createTextWriteTool(work), { path: 'src/deep/a.txt', content: 'one\ntwo\n' });
    await run(createTextEditTool(work), { path: 'src/deep/a.txt', edits: [{ oldText: 'two', newText: 'three' }] });
    expect(text(await run(createTextReadTool(work), { path: 'src/deep/a.txt' }))).toBe('one\nthree\n');
    expect(text(await run(createTextReadTool(work), { path: 'src/deep/a.txt', offset: 2, limit: 1 }))).toContain('three');
    writeFileSync(join(work, 'picture.png'), PNG);
    expect((await run(createTextReadTool(work), { path: 'picture.png' })).some(block => block.type === 'image' && block.mimeType === 'image/png')).toBe(true);
    writeFileSync(join(work, 'old.properties'), Buffer.from('a=Pr\xfcfung\n', 'latin1'));
    expect(text(await run(createTextReadTool(work), { path: 'old.properties' }))).toContain('a=Prüfung');
    writeFileSync(join(work, 'large.txt'), 'a line of the file\n'.repeat(400_000));
    expect(text(await run(createTextReadTool(work), { path: 'large.txt', offset: 399_999, limit: 1 }))).toContain('a line of the file');
    expect(text(await run(createFolderTool(work), { path: 'src' }))).toBe('deep/');
    await expect(run(createFolderTool(work), { path: 'nowhere' })).rejects.toThrow('Path not found');
    await expect(run(createTextReadTool(work), { path: 'nowhere.txt' })).rejects.toThrow(/ENOENT|not found|no such/i);
  });

  test('open nothing over a link to what is closed', async () => {
    const was = inClosed();
    symlinkSync(join(closed, 'note.txt'), join(work, 'link.txt'));
    symlinkSync(closed, join(work, 'link'));
    const calls = [
      () => run(createTextReadTool(work), { path: 'link.txt' }), () => run(createTextEditTool(work), { path: 'link.txt', edits: [{ oldText: SECRET, newText: 'x' }] }), () => run(createTextWriteTool(work), { path: 'link.txt', content: 'x' }),
      () => run(createTextWriteTool(work), { path: 'link/new.txt', content: 'x' }), () => run(createTextWriteTool(work), { path: 'link/new/new.txt', content: 'x' }), () => run(createFolderTool(work), { path: 'link' }),
    ];
    for (const call of calls) await expect(call()).rejects.toThrow('not available');
    expect(inClosed()).toEqual(was);
  });

  test('nor while a command swaps a folder for such a link', async () => {
    const was = inClosed();
    writeFileSync(join(work, 'mine', 'note.txt'), 'mine\n');
    symlinkSync('mine', join(work, 'swapped'));
    const command = Bun.spawn([process.execPath, '-e', `
      const { renameSync, symlinkSync } = require('node:fs');
      for (;;) for (const target of ${JSON.stringify([closed, 'mine'])}) { symlinkSync(target, 'next'); renameSync('next', 'swapped'); }`], { cwd: work, stdout: 'ignore', stderr: 'ignore' });
    const answers: string[] = [];
    try {
      for (let i = 0; i < 250; i++) {
        for (const [tool, input] of [
          [createTextReadTool(work), { path: 'swapped/note.txt' }], [createFolderTool(work), { path: 'swapped' }],
          [createTextEditTool(work), { path: 'swapped/note.txt', edits: [{ oldText: 'mine', newText: 'mine' }] }],
          [createTextWriteTool(work), { path: `swapped/new-${i}.txt`, content: 'from the agent' }], [createTextWriteTool(work), { path: 'swapped/note.txt', content: 'mine\n' }],
        ] as const) answers.push(await run(tool, input).then(text, (error: Error) => `refused: ${error.message}`));
      }
    } finally {
      command.kill(9);
      await command.exited;
    }
    expect(answers.filter(answer => answer.includes(SECRET) || (answer.includes('secret-name') && !answer.startsWith('refused')))).toEqual([]);
    expect(inClosed()).toEqual(was);
    expect(answers.filter(answer => answer.includes('not available')).length).toBeGreaterThan(10);
    expect(answers.filter(answer => !answer.startsWith('refused')).length).toBeGreaterThan(10);
  }, 30_000);
});
