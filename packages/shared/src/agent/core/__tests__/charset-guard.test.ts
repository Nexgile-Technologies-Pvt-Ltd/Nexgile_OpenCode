import { afterAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { charsetBlockReason } from '../charset-guard.ts';

const root = mkdtempSync(join(tmpdir(), 'charset-guard-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const file = (name: string, bytes: Buffer) => {
  writeFileSync(join(root, name), bytes);
  return name;
};

describe("Claude's file tools on a file that is not UTF-8", () => {
  it('do not write it, and the agent learns how to', () => {
    const path = file('messages.properties', Buffer.from('a=Pr\xfcfung\n', 'latin1'));
    for (const tool of ['Edit', 'MultiEdit', 'Write']) {
      const reason = charsetBlockReason(tool, { file_path: path }, root);
      expect(reason).toContain('messages.properties is in Windows-1252');
      expect(reason).toContain("encoding='cp1252'");
    }
    expect(charsetBlockReason('Edit', { file_path: join(root, path) })).not.toBeNull();
    expect(charsetBlockReason('Read', { file_path: path }, root)).toBeNull();
  });

  it('write every other file', () => {
    for (const path of [
      file('plain.ts', Buffer.from('const ü = 1\n')),
      file('marked.txt', Buffer.from('\ufeffeins\n')),
      file('wide.rc', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('ID 1\n', 'utf16le')])),
      file('picture.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x1a])),
      'missing.ts',
      '.',
    ]) expect(charsetBlockReason('Edit', { file_path: path }, root)).toBeNull();
    expect(charsetBlockReason('Write', {}, root)).toBeNull();
  });
});
