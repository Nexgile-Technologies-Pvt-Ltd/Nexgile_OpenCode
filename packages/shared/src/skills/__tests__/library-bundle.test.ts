/**
 * SAG-03 (#439): Skills Library bundles. A skill folder packs into one canonical tar (the same files always give the
 * same bytes), reads back with its files, description and size, and every rule of `readLibraryBundle` refuses the
 * archive that breaks it, with the rule a person can act on. Unpacking writes only inside the target folder.
 */
import { afterAll, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { gzipSync } from 'zlib';
import {
  LIBRARY_BUNDLE_MAX_BYTES,
  LIBRARY_BUNDLE_MAX_FILES,
  fileIsExecutable,
  LibraryBundleError,
  packLibraryBundle,
  packSkillFolder,
  readLibraryBundle,
  sha256Hex,
  unpackLibraryBundle,
  type LibraryBundleRule,
} from '../library-bundle.ts';

const enc = new TextEncoder();
const skillMd = (name: string, description = 'Writes the release notes') => enc.encode(`---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n\nDo the thing.\n`);

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'library-bundle-test-'));
  dirs.push(d);
  return d;
};

/** One raw tar entry (header, data, padding), for archives `packLibraryBundle` would never write. */
function entry(path: string, opts: { type?: string; data?: Uint8Array; size?: number; mode?: number; linkname?: string; prefix?: string; badChecksum?: boolean } = {}): Uint8Array {
  const data = opts.data ?? new Uint8Array();
  const size = opts.size ?? data.length;
  const h = new Uint8Array(512);
  const put = (at: number, len: number, s: string) => h.set(enc.encode(s).subarray(0, len), at);
  const oct = (at: number, len: number, n: number) => put(at, len, n.toString(8).padStart(len - 1, '0'));
  put(0, 100, path);
  oct(100, 8, opts.mode ?? 0o644);
  oct(108, 8, 0);
  oct(116, 8, 0);
  oct(124, 12, size);
  oct(136, 12, 0);
  h.fill(0x20, 148, 156);
  h[156] = (opts.type ?? '0').charCodeAt(0);
  if (opts.linkname) put(157, 100, opts.linkname);
  put(257, 6, 'ustar');
  put(263, 2, '00');
  if (opts.prefix) put(345, 155, opts.prefix);
  let sum = 0;
  for (const b of h) sum += b;
  put(148, 8, `${(opts.badChecksum ? sum + 1 : sum).toString(8).padStart(6, '0')}\0 `);
  const padded = new Uint8Array(Math.ceil(data.length / 512) * 512);
  padded.set(data);
  return concat(h, padded);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const tar = (...entries: Uint8Array[]) => concat(...entries, new Uint8Array(1024));

function paxRecord(key: string, value: string): Uint8Array {
  const body = ` ${key}=${value}\n`;
  let length = body.length + 1;
  while (String(length).length + body.length !== length) length = String(length).length + body.length;
  return enc.encode(`${length}${body}`);
}

function refusal(input: Uint8Array): { rule: LibraryBundleRule; file?: string } {
  try {
    readLibraryBundle(input);
  } catch (err) {
    if (err instanceof LibraryBundleError) return { rule: err.rule, ...(err.file !== undefined ? { file: err.file } : {}) };
    throw err;
  }
  throw new Error('the bundle was accepted');
}

const good = (name = 'release-notes') => [entry(`${name}/`, { type: '5' }), entry(`${name}/SKILL.md`, { data: skillMd(name) })];

describe('packLibraryBundle and readLibraryBundle', () => {
  it('round-trips a skill folder: files sorted, executable bits, description and unpacked size', () => {
    const files = [
      { path: 'scripts/run.sh', bytes: enc.encode('#!/bin/sh\necho hi\n'), executable: true },
      { path: 'SKILL.md', bytes: skillMd('release-notes') },
      { path: 'docs/guide.md', bytes: enc.encode('# Guide\n') },
    ];
    const bundle = readLibraryBundle(packLibraryBundle('release-notes', files));
    expect(bundle.name).toBe('release-notes');
    expect(bundle.description).toBe('Writes the release notes');
    expect(bundle.files.map((f) => [f.path, new TextDecoder().decode(f.bytes), f.executable])).toEqual([
      ['SKILL.md', new TextDecoder().decode(skillMd('release-notes')), false],
      ['docs/guide.md', '# Guide\n', false],
      ['scripts/run.sh', '#!/bin/sh\necho hi\n', true],
    ]);
    expect(bundle.unpackedBytes).toBe(files.reduce((n, f) => n + f.bytes.length, 0));
  });

  it('a file goes in as executable by its mode, and on Windows (no executable bit) by its #! line', () => {
    const script = enc.encode('#!/bin/sh\necho hi\n');
    const notes = enc.encode('# Notes\n');
    expect(fileIsExecutable(0o100755, notes, 'linux')).toBe(true);
    expect(fileIsExecutable(0o100644, script, 'darwin')).toBe(false);
    expect(fileIsExecutable(0o100666, script, 'win32')).toBe(true);
    expect(fileIsExecutable(0o100666, notes, 'win32')).toBe(false);
    expect(fileIsExecutable(0o100666, enc.encode('#'), 'win32')).toBe(false);
    expect(fileIsExecutable(0o100666, new Uint8Array(), 'win32')).toBe(false);
  });

  it('is canonical: the same files in another order give the same bytes and SHA-256', () => {
    const a = packLibraryBundle('x', [
      { path: 'SKILL.md', bytes: skillMd('x') },
      { path: 'b.md', bytes: enc.encode('b') },
    ]);
    const b = packLibraryBundle('x', [
      { path: 'b.md', bytes: enc.encode('b') },
      { path: 'SKILL.md', bytes: skillMd('x') },
    ]);
    expect(sha256Hex(a)).toBe(sha256Hex(b));
    expect(sha256Hex(a)).toMatch(/^[0-9a-f]{64}$/);
    // and reading then packing again gives the same bytes
    const read = readLibraryBundle(a);
    expect(sha256Hex(packLibraryBundle(read.name, read.files))).toBe(sha256Hex(a));
  });

  it('keeps long paths: a ustar prefix past 100 bytes, a PAX record past 255', () => {
    const mid = `${'d'.repeat(60)}/${'e'.repeat(60)}/file.md`;
    const long = `${'f'.repeat(120)}/${'g'.repeat(120)}/${'h'.repeat(120)}.md`;
    const bundle = readLibraryBundle(
      packLibraryBundle('long-paths', [
        { path: 'SKILL.md', bytes: skillMd('long-paths') },
        { path: mid, bytes: enc.encode('mid') },
        { path: long, bytes: enc.encode('long') },
      ]),
    );
    expect(bundle.files.map((f) => f.path).sort()).toEqual(['SKILL.md', long, mid].sort());
  });

  it('reads a gzip-compressed tar, and a tar made by another tool (folder entries, ./ prefixes)', () => {
    const packed = packLibraryBundle('zipped', [{ path: 'SKILL.md', bytes: skillMd('zipped') }]);
    expect(readLibraryBundle(new Uint8Array(gzipSync(packed))).name).toBe('zipped');
    const other = tar(entry('./other/', { type: '5' }), entry('./other/SKILL.md', { data: skillMd('other') }), entry('./other/notes.txt', { data: enc.encode('n') }));
    expect(readLibraryBundle(other).files.map((f) => f.path)).toEqual(['SKILL.md', 'notes.txt']);
  });
});

describe('the rules', () => {
  it('tar: not an archive, a bad checksum, data that ends early', () => {
    expect(refusal(enc.encode('not a tar at all'))).toEqual({ rule: 'tar' });
    expect(refusal(new Uint8Array(2048).fill(7))).toEqual({ rule: 'tar' });
    expect(refusal(tar(entry('a/SKILL.md', { data: skillMd('a'), badChecksum: true })))).toEqual({ rule: 'tar' });
    const cut = entry('a/SKILL.md', { data: enc.encode('x'.repeat(2000)) }).subarray(0, 1024);
    expect(refusal(cut)).toEqual({ rule: 'tar' });
    expect(refusal(new Uint8Array(gzipSync(enc.encode('x'))).subarray(0, 8))).toEqual({ rule: 'tar' });
  });

  it('symlink: a symbolic link, a hard link, or a PAX linkpath', () => {
    expect(refusal(tar(...good(), entry('release-notes/evil', { type: '2', linkname: '/etc/passwd' })))).toEqual({ rule: 'symlink', file: 'evil' });
    expect(refusal(tar(...good(), entry('release-notes/hard', { type: '1', linkname: 'release-notes/SKILL.md' })))).toEqual({ rule: 'symlink', file: 'hard' });
    const pax = paxRecord('linkpath', '/etc/shadow');
    expect(refusal(tar(...good(), entry('PaxHeader/x', { type: 'x', data: pax }), entry('release-notes/x.md', { data: enc.encode('x') })))).toEqual({ rule: 'symlink' });
  });

  it('file_type: a FIFO, a device', () => {
    expect(refusal(tar(...good(), entry('release-notes/pipe', { type: '6' })))).toEqual({ rule: 'file_type', file: 'pipe' });
    expect(refusal(tar(...good(), entry('release-notes/dev', { type: '3' })))).toEqual({ rule: 'file_type', file: 'dev' });
  });

  it('path: .., absolute, a backslash, outside the one folder, at the root, two names that differ in case', () => {
    expect(refusal(tar(...good(), entry('release-notes/../escape.md', { data: enc.encode('x') }))).rule).toBe('path');
    expect(refusal(tar(...good(), entry('/release-notes/abs.md', { data: enc.encode('x') }))).rule).toBe('path');
    expect(refusal(tar(...good(), entry('release-notes/a\\b.md', { data: enc.encode('x') }))).rule).toBe('path');
    expect(refusal(tar(...good(), entry('other-skill/SKILL.md', { data: skillMd('other-skill') }))).rule).toBe('path');
    expect(refusal(tar(entry('SKILL.md', { data: skillMd('release-notes') }))).rule).toBe('path');
    expect(refusal(tar(...good(), entry('release-notes/Notes.md', { data: enc.encode('1') }), entry('release-notes/notes.md', { data: enc.encode('2') })))).toEqual({ rule: 'path', file: 'notes.md' });
    // A PAX path is checked like any other
    const pax = paxRecord('path', 'release-notes/../../etc/cron.d/x');
    expect(refusal(tar(...good(), entry('PaxHeader/x', { type: 'x', data: pax }), entry('release-notes/x.md', { data: enc.encode('x') }))).rule).toBe('path');
  });

  it('skill_md: no SKILL.md, or one without front matter or a name; name_mismatch: another name, or an invalid one', () => {
    expect(refusal(tar(entry('a/', { type: '5' }), entry('a/README.md', { data: enc.encode('x') })))).toEqual({ rule: 'skill_md', file: 'SKILL.md' });
    expect(refusal(tar(entry('a/sub/SKILL.md', { data: skillMd('a') })))).toEqual({ rule: 'skill_md', file: 'SKILL.md' });
    expect(refusal(tar(entry('a/SKILL.md', { data: enc.encode('# No front matter\n') })))).toEqual({ rule: 'skill_md', file: 'SKILL.md' });
    expect(refusal(tar(entry('a/SKILL.md', { data: enc.encode('---\ndescription: no name\n---\n') })))).toEqual({ rule: 'skill_md', file: 'SKILL.md' });
    expect(refusal(tar(entry('release-notes/SKILL.md', { data: skillMd('release-notez') })))).toEqual({ rule: 'name_mismatch', file: 'SKILL.md' });
    expect(refusal(tar(entry('Bad_Name/SKILL.md', { data: skillMd('Bad_Name') })))).toEqual({ rule: 'name_mismatch', file: 'SKILL.md' });
    expect(refusal(new Uint8Array(1024))).toEqual({ rule: 'skill_md' });
  });

  it(`too_many_files: more than ${LIBRARY_BUNDLE_MAX_FILES} files (exactly ${LIBRARY_BUNDLE_MAX_FILES} pass)`, () => {
    const files = (n: number) => [{ path: 'SKILL.md', bytes: skillMd('many') }, ...Array.from({ length: n - 1 }, (_, i) => ({ path: `f/${i}.md`, bytes: enc.encode(String(i)) }))];
    expect(readLibraryBundle(packLibraryBundle('many', files(LIBRARY_BUNDLE_MAX_FILES))).files).toHaveLength(LIBRARY_BUNDLE_MAX_FILES);
    expect(refusal(packLibraryBundle('many', files(LIBRARY_BUNDLE_MAX_FILES + 1))).rule).toBe('too_many_files');
  });

  it('too_large: files past 10 MB, a header that declares more before any data, a small gzip that expands past the limit', () => {
    const big = new Uint8Array(LIBRARY_BUNDLE_MAX_BYTES - 1000);
    expect(readLibraryBundle(packLibraryBundle('big', [{ path: 'SKILL.md', bytes: skillMd('big') }, { path: 'data.bin', bytes: big }])).name).toBe('big');
    expect(refusal(packLibraryBundle('big', [{ path: 'SKILL.md', bytes: skillMd('big') }, { path: 'data.bin', bytes: big }, { path: 'more.bin', bytes: new Uint8Array(2000) }])).rule).toBe('too_large');
    // An 11 MB size in a header, with no data after it: refused on the size, not on the missing data
    expect(refusal(tar(...good(), entry('release-notes/huge.bin', { size: 11 * 1024 * 1024 }))).rule).toBe('too_large');
    // About 30 KB of gzip that expands to 20 MB of zeros
    const bomb = new Uint8Array(gzipSync(packLibraryBundle('bomb', [{ path: 'SKILL.md', bytes: skillMd('bomb') }, { path: 'zeros.bin', bytes: new Uint8Array(20 * 1024 * 1024) }]), { level: 9 }));
    expect(bomb.length).toBeLessThan(200 * 1024);
    expect(refusal(bomb).rule).toBe('too_large');
  });
});

describe('unpackLibraryBundle', () => {
  it('writes the files (and executable bits) inside the folder only, and never over an existing file', () => {
    const dir = join(tempDir(), 'release-notes');
    const bundle = readLibraryBundle(
      packLibraryBundle('release-notes', [
        { path: 'SKILL.md', bytes: skillMd('release-notes') },
        { path: 'scripts/run.sh', bytes: enc.encode('#!/bin/sh\n'), executable: true },
      ]),
    );
    unpackLibraryBundle(bundle, dir);
    expect(readdirSync(dir).sort()).toEqual(['SKILL.md', 'scripts']);
    expect(readFileSync(join(dir, 'SKILL.md'), 'utf8')).toContain('name: release-notes');
    if (process.platform !== 'win32') expect(statSync(join(dir, 'scripts/run.sh')).mode & 0o111).not.toBe(0);
    expect(() => unpackLibraryBundle(bundle, dir)).toThrow();
  });

  it('refuses a path outside the folder even when handed one directly', () => {
    const dir = join(tempDir(), 'x');
    expect(() => unpackLibraryBundle({ files: [{ path: '../outside.md', bytes: enc.encode('x'), executable: false }] }, dir)).toThrow();
    expect(existsSync(join(dir, '..', 'outside.md'))).toBe(false);
  });
});

describe('packing a folder', () => {
  const folder = (text: string) => {
    const dir = join(tempDir(), 'night-report');
    mkdirSync(dir);
    writeFileSync(join(dir, 'SKILL.md'), text);
    return dir;
  };
  const packed = (text: string, name = 'night-report') => readLibraryBundle(packSkillFolder(folder(text), name)).files.find(f => f.path === 'SKILL.md')!;

  it('a skill with a display name is packed under its folder\'s name; nothing else of the file changes, and the folder stays as it is', () => {
    const text = '---\r\ndescription: "Name: a report"\nname: "Night Report"\nrequiredSources:\n  - bench\n---\n\n# Night Report\n\nname: stays\n---\n';
    const dir = folder(text);
    const tar = packSkillFolder(dir, 'night-report');
    const bundle = readLibraryBundle(tar);
    expect(bundle.name).toBe('night-report');
    expect(new TextDecoder().decode(bundle.files[0]!.bytes)).toBe(text.replace('name: "Night Report"', 'name: night-report'));
    expect(readFileSync(join(dir, 'SKILL.md'), 'utf8')).toBe(text);
  });

  it('a file that names its folder is packed byte for byte, and a name that YAML reads as a number is quoted', () => {
    const text = '---\nname: night-report\ndescription: x\n---\n';
    expect(new TextDecoder().decode(packed(text).bytes)).toBe(text);
    expect(new TextDecoder().decode(packed('---\nname: Two\ndescription: x\n---\n', '2027').bytes)).toContain('name: "2027"\n');
  });

  it('still refuses a folder that no library can name, and a file without a name', () => {
    expect(() => packSkillFolder(folder('---\nname: Night Report\n---\n'), 'Night_Report')).toThrow(LibraryBundleError);
    expect(() => packSkillFolder(folder('---\ndescription: x\n---\n'), 'night-report')).toThrow('no front matter with a name');
  });
});
