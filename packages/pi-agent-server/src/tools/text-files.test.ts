import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { editorWrites } from '../through-editor';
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

  test('read says what a file without text is, and what reads it, in place of broken signs', async () => {
    const no = async (name: string, bytes: Buffer | string) => {
      file(name, Buffer.from(bytes as Buffer));
      return read({ path: name }).then(text => `READ ${text}`, (error: Error) => error.message.replaceAll(`${root}/`, ''));
    };
    expect(await no("bill's.pdf", '%PDF-1.7\n1 0 obj')).toContain("it is a PDF file (16 bytes). To see what is in it, use the bash tool: pdf-tool extract 'bill'\\''s.pdf'");
    expect(await no('plan.xlsm', 'PK\x03\x04\0\0')).toContain("it is an Excel file (6 bytes). To see what is in it, use the bash tool: markitdown 'plan.xlsm'");
    expect(await no('site.zip', 'PK\x03\x04\0\0')).toContain("unzip -l 'site.zip'");
    expect(await no('data.bin', Buffer.alloc(2048, 7).fill(0, 9, 10))).toBe("data.bin has no lines of text to read: it is a file of bytes (2 KB). The bash tool can look for words in it: strings 'data.bin' | head");
    // also one that is too large to look into as a whole
    expect(await no('shop.db', Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(6 * 1024 * 1024)]))).toContain('it is an SQLite database (6.0 MB)');
    expect(await no('long.log', 'line\n'.repeat(1_200_000))).toStartWith('READ line\n');
    expect(await no('wide.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('größer', 'utf16le')]))).toStartWith('READ größer');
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

  test('write keeps the byte order mark and the Windows line endings of the file it replaces, and says so', async () => {
    const bytes = file('Order.cs', Buffer.from('\ufeffclass Order\r\n{\r\n}\r\n'));
    expect(await write('Order.cs', 'class Order\n{\n    // größer\n}\n')).toEndWith('[The file kept its Windows line endings (CRLF) and its byte order mark. To change that, use a command.]');
    expect(bytes()).toEqual(Buffer.from('\ufeffclass Order\r\n{\r\n    // größer\r\n}\r\n'));
    // what the agent wrote with them itself is not doubled
    expect(await write('Order.cs', '\ufeffclass Order\r\n{ }\r\n')).not.toContain('kept');
    expect(bytes()).toEqual(Buffer.from('\ufeffclass Order\r\n{ }\r\n'));

    const old = file('old.properties', latin('a=Pr\xfcfung\r\nb=1\r\n'));
    expect(await write('old.properties', 'a=Größe\nb=2\n')).toContain('kept its Windows line endings (CRLF).');
    expect(old()).toEqual(latin('a=Gr\xf6\xdfe\r\nb=2\r\n'));
    const wide = file('wide.rc', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('A\r\n', 'utf16le')]));
    await write('wide.rc', 'B\n');
    expect(wide()).toEqual(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('B\r\n', 'utf16le')]));
  });

  test('write gives every other file as it was written', async () => {
    const plain = file('plain.cs', Buffer.from('a\nb\n'));
    expect(await write('plain.cs', 'c\nd\n')).not.toContain('kept');
    expect(plain()).toEqual(Buffer.from('c\nd\n'));
    // one line of many with a Windows ending does not make the others so
    const mixed = file('mixed.txt', Buffer.from('a\r\nb\nc\nd\n'));
    await write('mixed.txt', 'e\nf\n');
    expect(mixed()).toEqual(Buffer.from('e\nf\n'));
    const none = file('one-line.txt', Buffer.from('a'));
    await write('one-line.txt', 'b\nc\n');
    expect(none()).toEqual(Buffer.from('b\nc\n'));
    expect(await write('fresh.cs', 'a\n')).not.toContain('kept');
    expect(readFileSync(join(root, 'fresh.cs'))).toEqual(Buffer.from('a\n'));
  });
});

describe('a file that the person may have open in an editor', () => {
  test('is written by the editor, and by the tool where the editor does not', async () => {
    const bytes = file('open.ts', Buffer.from('one\r\ntwo\r\n'));
    const asked: unknown[] = [];
    const inEditor = <T>(answer: boolean, what: () => Promise<T>) => editorWrites.run(async (path, text) => { asked.push([path, text]); return answer; }, what);
    await inEditor(true, () => edit('open.ts', 'two', 'three'));
    expect(bytes().toString()).toBe('one\r\ntwo\r\n');
    await inEditor(false, () => edit('open.ts', 'two', 'three'));
    expect(bytes().toString()).toBe('one\r\nthree\r\n');
    await inEditor(true, () => write('open.ts', 'four\n'));
    expect(asked).toEqual(['one\r\nthree\r\n', 'one\r\nthree\r\n', 'four\r\n'].map((text) => [join(root, 'open.ts'), text]));
    // What an editor cannot write in its form, and what is not there yet, it is not asked for
    asked.length = 0;
    file('old.properties', latin('a=Pr\xfcfung\n'));
    await inEditor(true, () => edit('old.properties', 'a=', 'b='));
    await inEditor(true, () => write('not-there.ts', 'x'));
    expect(asked).toEqual([]);
    await expect(editorWrites.run(async () => { throw new Error('The turn was stopped'); }, () => edit('open.ts', 'one', 'five'))).rejects.toThrow('The turn was stopped');
    expect(bytes().toString()).toBe('one\r\nthree\r\n');
  });
});
