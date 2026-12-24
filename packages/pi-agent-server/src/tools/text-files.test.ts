import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTextEditTool, createTextReadTool, createTextWriteTool } from './text-files';

const root = mkdtempSync(join(tmpdir(), 'text-files-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const latin = (text: string) => Buffer.from(text, 'latin1');
const file = (name: string, bytes: Buffer) => {
  writeFileSync(join(root, name), bytes);
  return () => readFileSync(join(root, name));
};
const run = async (tool: any, input: object): Promise<string> => {
  const result = await tool.execute('call', input, undefined, undefined, { cwd: root });
  return result.content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
};
const read = (input: object) => run(createTextReadTool(root), input);
const edit = (path: string, oldText: string, newText: string) => run(createTextEditTool(root), { path, edits: [{ oldText, newText }] });
const write = (path: string, content: string) => run(createTextWriteTool(root), { path, content });

describe("the agent's file tools on a file that is not UTF-8", () => {
  test('read gives its text and names the character set', async () => {
    file('messages.properties', latin('title=Pr\xfcfung\nend=Ende\n'));
    expect(await read({ path: 'messages.properties' })).toBe('title=Prüfung\nend=Ende\n\n\n[The file is in Windows-1252, not in UTF-8. The edit tool keeps that; a script has to name it.]');
    expect(await read({ path: 'messages.properties', offset: 2, limit: 1 })).toContain('end=Ende');
    file('strings.rc', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('ID "größer"\r\n', 'utf16le')]));
    expect(await read({ path: 'strings.rc' })).toContain('ID "größer"');
  });

  test('read leaves every other file to Pi', async () => {
    file('plain.txt', Buffer.from('über\n'));
    expect(await read({ path: 'plain.txt' })).toBe('über\n');
    await expect(read({ path: 'missing.txt' })).rejects.toThrow(/ENOENT|not found|no such/i);
    await expect(read({ path: 'messages.properties', offset: 90 })).rejects.toThrow('beyond end of file');
  });

  test('edit changes only what it was asked to', async () => {
    const bytes = file('labels.properties', latin('a=Pr\xfcfung\r\nb=Gr\xf6\xdfe\r\nc=x\r\n'));
    await edit('labels.properties', 'c=x', 'c=Höhe');
    expect(bytes()).toEqual(latin('a=Pr\xfcfung\r\nb=Gr\xf6\xdfe\r\nc=H\xf6he\r\n'));
    await edit('labels.properties', 'a=Prüfung', 'a=Test');
    expect(bytes()).toEqual(latin('a=Test\r\nb=Gr\xf6\xdfe\r\nc=H\xf6he\r\n'));
  });

  test('edit and write refuse what would lose something, and write nothing', async () => {
    const before = latin('a=Pr\xfcfung\n');
    const bytes = file('refuse.properties', before);
    await expect(edit('refuse.properties', 'Prüfung', '検査')).rejects.toThrow('is in Windows-1252, which has no 検 査');
    await expect(write('refuse.properties', 'a=検\n')).rejects.toThrow('Nothing was written');
    expect(bytes()).toEqual(before);
    const broken = Buffer.concat([Buffer.from('größer als über alles '), Buffer.from([0xc3, 0x20]), Buffer.from('end\n')]);
    const brokenBytes = file('broken.txt', broken);
    await expect(edit('broken.txt', 'end', 'done')).rejects.toThrow('not valid UTF-8');
    expect(brokenBytes()).toEqual(broken);
  });

  test('write keeps the character set of the file it replaces; a new file is UTF-8', async () => {
    const bytes = file('replace.properties', latin('a=Pr\xfcfung\n'));
    await write('replace.properties', 'a=Größe\n');
    expect(bytes()).toEqual(latin('a=Gr\xf6\xdfe\n'));
    await write('new/one.txt', 'Größe\n');
    expect(readFileSync(join(root, 'new/one.txt'), 'utf8')).toBe('Größe\n');
  });

  test('a byte order mark stays', async () => {
    const bytes = file('marked.txt', Buffer.from('\ufeffeins\nzwei ü\n'));
    await edit('marked.txt', 'eins', 'drei');
    expect(bytes()).toEqual(Buffer.from('\ufeffdrei\nzwei ü\n'));
  });
});
