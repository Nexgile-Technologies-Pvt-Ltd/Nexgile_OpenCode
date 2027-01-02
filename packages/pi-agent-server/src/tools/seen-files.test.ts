/** An agent's `write` does not take away what somebody saved in a file since the agent read it (found with #2305: the text a person had just saved in the editor was gone without a word). */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { editorWrites } from '../through-editor';
import { SeenFiles } from './seen-files';
import { createTextEditTool, createTextReadTool, createTextWriteTool, isWrittenByCommand, mayReplace, mayReplaceByCommand } from './text-files';

let root = '';
let seen: SeenFiles;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'seen-files-')));
  seen = new SeenFiles(join(root, 'chat'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const CHANGED = 'has changed since you last read or wrote it';
const run = async (tool: any, input: object): Promise<string> => {
  const result = await tool.execute('call', input, undefined, undefined, { cwd: root });
  return result.content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
};
const read = (path: string, more: object = {}) => run(createTextReadTool(root, seen), { path, ...more });
const write = (path: string, content: string) => run(createTextWriteTool(root, seen), { path, content });
const edit = (path: string, oldText: string, newText: string) => run(createTextEditTool(root, seen), { path, edits: [{ oldText, newText }] });
/** A person saves it in the editor. */
const save = (path: string, text: string | Buffer) => writeFileSync(join(root, path), text);
const now = (path: string) => readFileSync(join(root, path), 'utf8');

describe('a file that changed since the agent saw it', () => {
  test('stays as the person saved it, until the agent has read it again', async () => {
    save('a.ts', 'one\n');
    await read('a.ts');
    save('a.ts', 'one\nof the person\n');
    await expect(write('a.ts', 'one\nof the agent\n')).rejects.toThrow(CHANGED);
    await expect(write('a.ts', 'one\nof the agent\n')).rejects.toThrow(join(root, 'a.ts'));
    expect(now('a.ts')).toBe('one\nof the person\n');
    expect(await read('a.ts')).toContain('of the person');
    await write('a.ts', 'one\nof the person\nof the agent\n');
    // and from its own text it goes on without a look
    await write('a.ts', 'all new\n');
    expect(now('a.ts')).toBe('all new\n');
  });

  test('also when the agent wrote it last, and when somebody put back what had been there before', async () => {
    save('a.ts', 'old\n');
    await read('a.ts');
    await write('a.ts', 'new\n');
    save('a.ts', 'old\n');
    await expect(write('a.ts', 'newer\n')).rejects.toThrow(CHANGED);
    expect(now('a.ts')).toBe('old\n');
  });

  test('an edit goes on, and does not make known what came beside it', async () => {
    save('a.ts', 'one\ntwo\n');
    await read('a.ts');
    await edit('a.ts', 'two', 'second');
    await write('a.ts', 'one\nsecond\nthird\n');
    save('a.ts', 'of the person\none\nsecond\nthird\n');
    await edit('a.ts', 'third', '3');
    await expect(write('a.ts', 'one\nsecond\n3\n')).rejects.toThrow(CHANGED);
    expect(now('a.ts')).toBe('of the person\none\nsecond\n3\n');
  });

  test('some of its lines are not enough to know what is new, unless the agent was told that something is', async () => {
    const lines = (last: string) => `${Array.from({ length: 2_500 }, (_, i) => `line ${i}`).join('\n')}\n${last}\n`;
    save('long.txt', lines('end'));
    await read('long.txt');
    for (const part of [{ limit: 5 }, { offset: 3 }, {}]) {
      save('long.txt', lines(`of the person ${JSON.stringify(part)}`));
      // {}: the tool shows the first 2,000 lines
      await read('long.txt', part);
      await expect(write('long.txt', 'short\n')).rejects.toThrow(CHANGED);
      await read('long.txt', { offset: 2_490 });
      await write('long.txt', lines('end'));
    }
    save('a.ts', 'one\ntwo\n');
    await read('a.ts');
    save('a.ts', 'one\ntwo\nthree\n');
    await read('a.ts', { offset: 1, limit: 2_000 });
    await write('a.ts', 'one\n');
  });

  test('in another character set, and through a link, it is the same', async () => {
    save('a.properties', Buffer.from('title=Pr\xfcfung\n', 'latin1'));
    symlinkSync(join(root, 'a.properties'), join(root, 'link.properties'));
    await read('link.properties');
    await write('a.properties', 'title=Gr\xfc\xdfe\n');
    save('a.properties', Buffer.from('title=\xdcber\n', 'latin1'));
    await expect(write('link.properties', 'title=Gr\xfc\xdfe!\n')).rejects.toThrow(CHANGED);
    await read('a.properties');
    await write('link.properties', 'title=Gr\xfc\xdfe!\n');
    expect(readFileSync(join(root, 'a.properties'))).toEqual(Buffer.from('title=Gr\xfc\xdfe!\n', 'latin1'));
  });

  test('one that has grown too large to keep in mind is refused until it was read, and not for ever', async () => {
    await write('log.txt', 'begin\n');
    save('log.txt', `${'a line of a command\n'.repeat(300_000)}end\n`);
    await expect(write('log.txt', 'begin again\n')).rejects.toThrow(CHANGED);
    await read('log.txt', { limit: 5 });
    await write('log.txt', 'begin again\n');
    expect(now('log.txt')).toBe('begin again\n');
  });

  test('a person is not asked about a change that is refused then', async () => {
    save('a.ts', 'one\n');
    await read('a.ts');
    await mayReplace(root, { path: 'a.ts', content: 'two\n' }, seen);
    save('a.ts', 'of the person\n');
    await expect(mayReplace(root, { path: 'a.ts', content: 'two\n' }, seen)).rejects.toThrow(CHANGED);
    await expect(mayReplace(root, { file_path: join(root, 'a.ts'), content: 'two\n' }, seen)).rejects.toThrow(CHANGED);
    await mayReplace(root, { path: 'a.ts', content: 'of the person\n' }, seen);
    await mayReplace(root, { path: 'none.ts', content: 'two\n' }, seen);
    await mayReplace(root, { path: 'a.ts' }, seen);
  });
});

test('a command that holds a whole new text for a file is asked the same', async () => {
  save('a.ts', 'one\n');
  const at = [join(root, 'a.ts'), join(root, 'new.ts')];
  await mayReplaceByCommand(at, seen);
  await read('a.ts');
  await mayReplaceByCommand(at, seen);
  save('a.ts', 'of the person\n');
  await expect(mayReplaceByCommand(at, seen)).rejects.toThrow(`The command was not run: ${at[0]} ${CHANGED}`);
  await read('a.ts');
  // it runs, and what it wrote is known
  save('a.ts', 'of the agent\n');
  save('new.ts', 'of the agent\n');
  await isWrittenByCommand([...at, join(root, 'none.ts')], seen);
  await write('a.ts', 'two\n');
  save('new.ts', 'of the person\n');
  await expect(write('new.ts', 'two\n')).rejects.toThrow(CHANGED);
});

test('nothing is asked about a file that the chat never looked at, one that is gone, and one that is so already', async () => {
  save('a.ts', 'of the person\n');
  await write('a.ts', 'of the agent\n');
  rmSync(join(root, 'a.ts'));
  await write('a.ts', 'again\n');
  save('a.ts', 'of both\n');
  await write('a.ts', 'of both\n');
  await write('a.ts', 'more\n');
  expect(now('a.ts')).toBe('more\n');
});

test('what the editor made of a text that it wrote for the agent, such as the lines of a formatter, has to be read', async () => {
  save('a.ts', 'one\n');
  await read('a.ts');
  const formats = async (path: string, text: string) => { writeFileSync(path, `${text}// formatted\n`); return true; };
  await editorWrites.run(formats, () => write('a.ts', 'two\n'));
  expect(now('a.ts')).toBe('two\n// formatted\n');
  await expect(write('a.ts', 'three\n')).rejects.toThrow(CHANGED);
});

describe('the chat goes on later', () => {
  test('with an engine that was started again, and in a chat that was made from it', async () => {
    save('a.ts', 'one\n');
    await read('a.ts');
    save('a.ts', 'of the person\n');
    seen = new SeenFiles(join(root, 'chat'));
    await expect(write('a.ts', 'two\n')).rejects.toThrow(CHANGED);
    seen = new SeenFiles(join(root, 'branch'), join(root, 'chat'));
    await expect(write('a.ts', 'two\n')).rejects.toThrow(CHANGED);
    await read('a.ts');
    await write('a.ts', 'two\n');
    // its own record counts from now on
    save('a.ts', 'of the person\n');
    await expect(run(createTextWriteTool(root, new SeenFiles(join(root, 'branch'), join(root, 'chat'))), { path: 'a.ts', content: 'three\n' })).rejects.toThrow(CHANGED);
  });

  test('a record that nobody can read, or that somebody spoiled, holds nobody up', async () => {
    const record = join(root, 'chat', '.pi-sessions', 'seen-files.json');
    for (const text of ['{"a', '[]', 'null', '7', '{"a": 1, "b": null}']) {
      mkdirSync(join(record, '..'), { recursive: true });
      writeFileSync(record, text);
      seen = new SeenFiles(join(root, 'chat'));
      save('a.ts', 'one\n');
      await write('a.ts', 'two\n');
    }
    rmSync(join(root, 'chat'), { recursive: true });
    writeFileSync(join(root, 'chat'), 'a file in the place of the folder');
    seen = new SeenFiles(join(root, 'chat'));
    await write('a.ts', 'three\n');
    save('a.ts', 'of the person\n');
    await expect(write('a.ts', 'four\n')).rejects.toThrow(CHANGED);
  });

  test('it keeps the files that were used last, and no text of any', async () => {
    save('first.ts', 'the text of the first\n');
    await read('first.ts');
    for (let i = 0; i < 300; i++) seen.knows(join(root, `n${i}.ts`), Buffer.from(String(i)));
    const kept = readFileSync(join(root, 'chat', '.pi-sessions', 'seen-files.json'), 'utf8');
    expect(Object.keys(JSON.parse(kept))).toHaveLength(300);
    expect(kept).not.toContain('first');
    expect(new SeenFiles().mayBeReplaced(join(root, 'first.ts'), Buffer.from('x'))).toBeUndefined();
    expect(existsSync(join(root, '.pi-sessions'))).toBe(false);
  });
});
