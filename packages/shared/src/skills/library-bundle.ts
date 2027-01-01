/**
 * Skills Library bundles (SAG-03): a skill folder as a tar, as platform-api stores each published version, as the
 * desktop app and a cloud runner send it, and as both unpack it when they load library skills. Node-only.
 *
 * A bundle is a POSIX ustar archive (PAX `path` records for long names; a gzip-compressed archive is read too) of one
 * folder, `<name>/…`, whose `<name>/SKILL.md` declares `name: <name>` in its front matter. `readLibraryBundle` refuses,
 * with the rule a person can act on (`LibraryBundleError.rule`), anything else:
 *
 * - `tar`: not an archive, a bad header checksum, or data that ends early;
 * - `symlink`: a symbolic or hard link; `file_type`: a device, a FIFO, a sparse or another special entry;
 * - `path`: an absolute path, a `..` or `.` segment, a backslash, a control character, an entry outside the one top
 *   folder, or two entries that differ only in letter case;
 * - `skill_md`: no `SKILL.md` at the folder's root, or front matter that does not parse or names no skill;
 *   `name_mismatch`: the front matter `name` is not the folder's name (or not a valid skill name);
 * - `too_many_files`: more than LIBRARY_BUNDLE_MAX_FILES files; `too_large`: more than LIBRARY_BUNDLE_MAX_BYTES
 *   unpacked. Sizes are added from the headers before any data is read, and a compressed archive is expanded with
 *   a cap, so a small archive that would expand past the limit is refused before anything is written.
 *
 * Nothing here writes a file except `unpackLibraryBundle`, which writes only the files a read bundle holds, each
 * joined with `safeJoin` (never outside the target folder).
 */

import { createHash } from 'crypto';
import { lstatSync, mkdirSync, readdirSync, writeFileSync } from '../utils/guarded-fs.ts';
import { dirname, join } from 'path';
import { gunzipSync } from 'zlib';
import { parseSkillMd, safeJoin, unsafePathReason } from './marketplace/validate.ts';
import { SKILL_NAME_MAX, SKILL_NAME_PATTERN } from './settings-view.ts';
import { readProjectBytes } from '../agent/core/project-files.ts';

/** Most files one bundle holds. */
export const LIBRARY_BUNDLE_MAX_FILES = 200;
/** Most bytes the files of one bundle hold, unpacked; also the largest archive accepted. */
export const LIBRARY_BUNDLE_MAX_BYTES = 10 * 1024 * 1024;
/** Most entries (files, folders, PAX records) one archive may hold before it is refused as `too_many_files`. */
export const LIBRARY_BUNDLE_MAX_ENTRIES = 2000;
/** Room for headers and padding when a compressed archive is expanded (200 files need far less). */
const TAR_OVERHEAD_BYTES = 2 * 1024 * 1024;

/** Why a bundle was refused (the `rule` of a 422 `bundle_invalid`). `secret` is platform-api's own check. */
export const LIBRARY_BUNDLE_RULES = ['tar', 'symlink', 'file_type', 'path', 'skill_md', 'name_mismatch', 'too_many_files', 'too_large', 'secret'] as const;
export type LibraryBundleRule = (typeof LIBRARY_BUNDLE_RULES)[number];

export class LibraryBundleError extends Error {
  constructor(
    readonly rule: LibraryBundleRule,
    message: string,
    /** The entry the rule is about, relative to the skill folder when it is inside it. */
    readonly file?: string,
  ) {
    super(message);
    this.name = 'LibraryBundleError';
  }
}

export interface LibraryBundleFile {
  /** Relative to the skill folder, forward slashes. */
  path: string;
  bytes: Uint8Array;
  executable: boolean;
}

export interface LibraryBundle {
  /** The folder's name, which is the skill's name. */
  name: string;
  /** The front matter `description`, when there is one. */
  description: string | null;
  /** Sorted by path. */
  files: LibraryBundleFile[];
  unpackedBytes: number;
}

/** How much an archive may hold, and what it is the folder of, for the sentences. A plugin (CTL-14, plugins/bundle.ts) has larger ones than a skill. */
export interface BundleLimits {
  files: number;
  bytes: number;
  entries: number;
  what: 'skill' | 'plugin';
  /** The files may lie anywhere in the archive: their paths are then those in it, and `root` is null. */
  isLoose?: true;
}
const SKILL_LIMITS: BundleLimits = { files: LIBRARY_BUNDLE_MAX_FILES, bytes: LIBRARY_BUNDLE_MAX_BYTES, entries: LIBRARY_BUNDLE_MAX_ENTRIES, what: 'skill' };

const BLOCK = 512;
const decoder = new TextDecoder('utf-8', { fatal: false });

function field(header: Uint8Array, start: number, length: number): string {
  const slice = header.subarray(start, start + length);
  const end = slice.indexOf(0);
  return decoder.decode(end === -1 ? slice : slice.subarray(0, end));
}

function octal(header: Uint8Array, start: number, length: number, what: string, limit: number): number {
  // Base-256 (the high bit set) is how tar writes sizes past 8 GiB: always past the limit here.
  if ((header[start]! & 0x80) !== 0) throw new LibraryBundleError('too_large', `An entry's ${what} is past the ${limit} byte limit.`);
  const text = field(header, start, length).trim();
  if (text === '') return 0;
  if (!/^[0-7]+$/.test(text)) throw new LibraryBundleError('tar', `An entry's ${what} is not an octal number.`);
  return parseInt(text, 8);
}

function checksumOk(header: Uint8Array): boolean {
  const stored = field(header, 148, 8).trim();
  if (!/^[0-7]+$/.test(stored)) return false;
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : header[i]!;
  return sum === parseInt(stored, 8);
}

/** The `key=value` records of a PAX header. */
function paxRecords(data: Uint8Array): Map<string, string> {
  const out = new Map<string, string>();
  let at = 0;
  while (at < data.length) {
    const space = data.indexOf(0x20, at);
    if (space === -1) break;
    const length = parseInt(decoder.decode(data.subarray(at, space)), 10);
    if (!Number.isInteger(length) || length <= space - at || at + length > data.length) throw new LibraryBundleError('tar', 'A PAX header record is malformed.');
    const record = decoder.decode(data.subarray(space + 1, at + length - 1));
    const eq = record.indexOf('=');
    if (eq > 0) out.set(record.slice(0, eq), record.slice(eq + 1));
    at += length;
  }
  return out;
}

const isZeroBlock = (block: Uint8Array) => block.every(b => b === 0);

/** The archive's bytes, expanded (with a cap) when they are gzip-compressed. */
function plainTar(input: Uint8Array, limit: number): Uint8Array {
  if (input.length >= 2 && input[0] === 0x1f && input[1] === 0x8b) {
    try {
      return new Uint8Array(gunzipSync(input, { maxOutputLength: limit + TAR_OVERHEAD_BYTES }));
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'ERR_BUFFER_TOO_LARGE' || /larger than/i.test(String((err as Error).message))) {
        throw new LibraryBundleError('too_large', `The bundle expands past the ${limit} byte limit.`);
      }
      throw new LibraryBundleError('tar', 'The bundle is gzip-compressed but cannot be expanded.');
    }
  }
  if (input.length > limit + TAR_OVERHEAD_BYTES) throw new LibraryBundleError('too_large', `The bundle is past the ${limit} byte limit.`);
  return input;
}

/** `./a/b/` → `a/b`; the path as it is checked. */
function cleanEntryPath(raw: string): string {
  let p = raw;
  while (p.startsWith('./')) p = p.slice(2);
  return p.endsWith('/') ? p.slice(0, -1) : p;
}

/**
 * Reads and checks a bundle (see the file comment). File bytes are views into the archive (not copies), so a bundle
 * at the limit costs about its own size in memory.
 */
export function readLibraryBundle(input: Uint8Array): LibraryBundle {
  const { root, files, unpackedBytes } = readBundleFiles(input, SKILL_LIMITS);
  if (root === null) throw new LibraryBundleError('skill_md', 'The bundle is empty: it has no SKILL.md.');
  const skillMd = files.find(f => f.path === 'SKILL.md');
  if (!skillMd) throw new LibraryBundleError('skill_md', `"${root}" has no SKILL.md at its root.`, 'SKILL.md');
  const parsed = parseSkillMd(decoder.decode(skillMd.bytes));
  if (!parsed.valid || !parsed.name) throw new LibraryBundleError('skill_md', 'SKILL.md has no front matter with a name.', 'SKILL.md');
  if (parsed.name !== root) throw new LibraryBundleError('name_mismatch', `SKILL.md names the skill "${parsed.name.slice(0, 80)}", but its folder is "${root}".`, 'SKILL.md');
  if (root.length > SKILL_NAME_MAX || !SKILL_NAME_PATTERN.test(root)) {
    throw new LibraryBundleError('name_mismatch', `"${root.slice(0, 80)}" is not a valid skill name (1-64 lower-case letters, digits and single hyphens).`, 'SKILL.md');
  }
  return { name: root, description: parsed.description?.slice(0, 1024) ?? null, files, unpackedBytes };
}

/** The files of one top folder in an archive, with every rule of the file comment but those about SKILL.md. Sorted by path. `root` is null for an empty one. */
export function readBundleFiles(input: Uint8Array, limits: BundleLimits): { root: string | null; files: LibraryBundleFile[]; unpackedBytes: number } {
  const tar = plainTar(input, limits.bytes);
  if (tar.length < BLOCK) throw new LibraryBundleError('tar', 'The bundle is not a tar archive.');
  let root: string | null = null;
  const files: LibraryBundleFile[] = [];
  const seen = new Set<string>();
  let unpacked = 0;
  let entries = 0;
  let pending: { path?: string; size?: number } = {};
  let at = 0;
  let ended = false;
  while (at + BLOCK <= tar.length) {
    const header = tar.subarray(at, at + BLOCK);
    if (isZeroBlock(header)) {
      ended = true;
      break;
    }
    if (++entries > limits.entries) throw new LibraryBundleError('too_many_files', `The bundle has more than ${limits.entries} entries.`);
    if (!checksumOk(header)) throw new LibraryBundleError('tar', 'The bundle is not a tar archive (a header checksum does not match).');
    const type = String.fromCharCode(header[156]!);
    const size = pending.size ?? octal(header, 124, 12, 'size', limits.bytes);
    const dataStart = at + BLOCK;
    const dataEnd = dataStart + size;
    const next = dataStart + Math.ceil(size / BLOCK) * BLOCK;
    const isFile = type === '0' || type === '\0' || type === '7';
    // The size is counted before the data is read: an archive that declares more than the limit stops here.
    if (isFile && unpacked + size > limits.bytes) throw new LibraryBundleError('too_large', `The ${limits.what}'s files are past the ${limits.bytes} byte limit.`);
    if (dataEnd > tar.length) throw new LibraryBundleError('tar', 'The bundle ends in the middle of an entry.');
    const data = tar.subarray(dataStart, dataEnd);
    at = next;

    if (type === 'x' || type === 'g' || type === 'L' || type === 'K') {
      if (size > 64 * 1024) throw new LibraryBundleError('tar', 'An extended header is too long.');
      if (type === 'x') {
        const records = paxRecords(data);
        if (records.has('linkpath')) throw new LibraryBundleError('symlink', 'The bundle holds a link.');
        pending = {
          ...(records.has('path') ? { path: records.get('path')! } : {}),
          ...(records.has('size') ? { size: Number(records.get('size')) } : {}),
        };
        if (pending.size !== undefined && (!Number.isSafeInteger(pending.size) || pending.size < 0)) throw new LibraryBundleError('tar', 'A PAX size is not a number.');
      } else if (type === 'L') {
        pending = { ...pending, path: field(data, 0, data.length) };
      }
      continue;
    }

    const ustar = field(header, 257, 6).startsWith('ustar');
    const prefix = ustar ? field(header, 345, 155) : '';
    const rawPath = pending.path ?? (prefix ? `${prefix}/${field(header, 0, 100)}` : field(header, 0, 100));
    pending = {};
    const path = cleanEntryPath(rawPath);
    const shown = path.split('/').slice(1).join('/') || path;

    if (type === '1' || type === '2') throw new LibraryBundleError('symlink', `"${shown}" is a link; a ${limits.what} holds plain files only.`, shown);
    if (!isFile && type !== '5') throw new LibraryBundleError('file_type', `"${shown}" is not a plain file or folder.`, shown);

    const reason = limits.isLoose && (path === '' || path === '.') ? null : unsafePathReason(path);
    if (reason || rawPath.startsWith('/')) throw new LibraryBundleError('path', `The path "${shown}" ${reason ?? 'is absolute'}.`, shown);
    const segments = limits.isLoose ? ['', ...path.split('/').filter(part => part !== '' && part !== '.')] : path.split('/');
    if (root === null && !limits.isLoose) root = segments[0]!;
    if (!limits.isLoose && segments[0] !== root) throw new LibraryBundleError('path', `"${path}" is outside the ${limits.what}'s folder "${root}".`, shown);
    if (segments.length === 1) {
      if (isFile) throw new LibraryBundleError('path', `"${path}" is not inside a ${limits.what} folder.`, shown);
      continue;
    }
    const rel = segments.slice(1).join('/');
    const key = rel.toLowerCase();
    if (seen.has(key)) throw new LibraryBundleError('path', `The bundle holds "${rel}" twice (or two names that differ only in letter case).`, rel);
    seen.add(key);
    if (!isFile) continue;
    if (files.length >= limits.files) throw new LibraryBundleError('too_many_files', `The ${limits.what} has more than ${limits.files} files.`);
    unpacked += size;
    const mode = octal(header, 100, 8, 'mode', limits.bytes);
    files.push({ path: rel, bytes: data, executable: (mode & 0o111) !== 0 });
  }
  if (!ended && at < tar.length) throw new LibraryBundleError('tar', 'The bundle ends in the middle of a header.');
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { root, files, unpackedBytes: unpacked };
}

function writeString(block: Uint8Array, start: number, length: number, value: string): void {
  const bytes = new TextEncoder().encode(value);
  if (bytes.length > length) throw new Error(`tar field too long: ${value}`);
  block.set(bytes, start);
}

function writeOctal(block: Uint8Array, start: number, length: number, value: number): void {
  writeString(block, start, length, value.toString(8).padStart(length - 1, '0'));
}

function header(path: string, size: number, type: '0' | 'x', mode: number): Uint8Array {
  const block = new Uint8Array(BLOCK);
  const enc = new TextEncoder();
  let name = path;
  let prefix = '';
  if (enc.encode(path).length > 100) {
    // ustar: a prefix of up to 155 bytes, split at a slash
    const cut = path.lastIndexOf('/', path.length - 1);
    if (cut > 0 && enc.encode(path.slice(0, cut)).length <= 155 && enc.encode(path.slice(cut + 1)).length <= 100) {
      prefix = path.slice(0, cut);
      name = path.slice(cut + 1);
    } else {
      name = '';
    }
  }
  writeString(block, 0, 100, name);
  writeOctal(block, 100, 8, mode);
  writeOctal(block, 108, 8, 0);
  writeOctal(block, 116, 8, 0);
  writeOctal(block, 124, 12, size);
  writeOctal(block, 136, 12, 0);
  block.fill(0x20, 148, 156);
  block[156] = type.charCodeAt(0);
  writeString(block, 257, 6, 'ustar');
  writeString(block, 263, 2, '00');
  writeString(block, 345, 155, prefix);
  let sum = 0;
  for (const b of block) sum += b;
  writeString(block, 148, 8, `${sum.toString(8).padStart(6, '0')}\0 `);
  return block;
}

function paxPathRecord(path: string): Uint8Array {
  const body = ` path=${path}\n`;
  const bodyLength = new TextEncoder().encode(body).length;
  let length = bodyLength + 1;
  while (String(length).length + bodyLength !== length) length = String(length).length + bodyLength;
  return new TextEncoder().encode(`${length}${body}`);
}

const pad = (n: number) => (BLOCK - (n % BLOCK)) % BLOCK;

/**
 * The canonical bundle of a skill folder: `<name>/<path>` for each file, sorted, mode 0644 (0755 when executable),
 * owner 0 and time 0, so the same files always make the same bytes (and the same SHA-256).
 */
export function packLibraryBundle(name: string, files: ReadonlyArray<Pick<LibraryBundleFile, 'path' | 'bytes'> & { executable?: boolean }>): Uint8Array {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const parts: Uint8Array[] = [];
  for (const f of sorted) {
    const full = `${name}/${f.path}`;
    const h = header(full, f.bytes.length, '0', f.executable ? 0o755 : 0o644);
    if (h[0] === 0 && h[345] === 0) {
      // Too long for ustar: a PAX record carries the path
      const record = paxPathRecord(full);
      parts.push(header(`PaxHeader/${name}`.slice(0, 99), record.length, 'x', 0o644), record, new Uint8Array(pad(record.length)));
    }
    parts.push(h, f.bytes, new Uint8Array(pad(f.bytes.length)));
  }
  parts.push(new Uint8Array(BLOCK * 2));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Left out of a published skill folder: version control and the desktop's own files, never part of a skill. */
const PACK_SKIPPED = new Set(['.git', '.DS_Store', 'Thumbs.db']);

/**
 * Whether a file of a skill folder goes into its bundle as executable. Windows files have no executable bit (Node and
 * Bun report rw- there), so a skill published from Windows marks a script by its `#!` line: the runner and the
 * desktops that install it need it executable (DSK-06).
 */
export function fileIsExecutable(mode: number, bytes: Uint8Array, platform: NodeJS.Platform = process.platform): boolean {
  if (platform === 'win32') return bytes[0] === 0x23 && bytes[1] === 0x21;
  return (mode & 0o111) !== 0;
}

/**
 * `SKILL.md` with the folder's name as its `name`. A skill that the agent makes in the app has a display name ("Night
 * Report"), and a library names a skill by its folder, so publishing one was refused as `name_mismatch`. Only the
 * `name` line changes; a file whose name cannot be set that way is left as it is, for `readLibraryBundle` to refuse.
 */
export function namedAsFolder(skillMd: Uint8Array, name: string): Uint8Array {
  const text = decoder.decode(skillMd);
  const parsed = parseSkillMd(text);
  if (!parsed.valid || !parsed.name || parsed.name === name || !SKILL_NAME_PATTERN.test(name)) return skillMd;
  const end = text.indexOf('\n---', 3);
  if (end === -1) return skillMd;
  for (const value of [name, `"${name}"`]) {
    const next = text.slice(0, end).replace(/^name:.*$/m, `name: ${value}`) + text.slice(end);
    if (parseSkillMd(next).name === name) return new TextEncoder().encode(next);
  }
  return skillMd;
}

/**
 * A skill folder on disk as its canonical bundle (`skills:publishToLibrary` on the desktop, `skills:exportBundle` on a
 * runner): every regular file under `dir`, with its executable bit. Refuses, as `readLibraryBundle` would, a link
 * (`symlink`), a device or FIFO (`file_type`), more than LIBRARY_BUNDLE_MAX_FILES files or more than
 * LIBRARY_BUNDLE_MAX_BYTES (stopping as soon as the folder passes either, before reading the rest), and then checks the
 * bundle it made with `readLibraryBundle` (SKILL.md and its name), so nothing is sent that the library would refuse
 * for its shape. The packed SKILL.md carries the folder's name (`namedAsFolder`); the folder on disk stays as it is.
 */
export function packSkillFolder(dir: string, name: string): Uint8Array {
  const files: Array<{ path: string; bytes: Uint8Array; executable: boolean }> = [];
  let total = 0;
  const walk = (folder: string, prefix: string): void => {
    for (const entry of readdirSync(folder).sort()) {
      if (PACK_SKIPPED.has(entry)) continue;
      const full = join(folder, entry);
      const rel = prefix ? `${prefix}/${entry}` : entry;
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) throw new LibraryBundleError('symlink', `${rel} is a link: a skill holds plain files only.`, rel);
      if (stat.isDirectory()) {
        walk(full, rel);
        continue;
      }
      if (!stat.isFile()) throw new LibraryBundleError('file_type', `${rel} is not a plain file.`, rel);
      if (files.length + 1 > LIBRARY_BUNDLE_MAX_FILES) throw new LibraryBundleError('too_many_files', `The skill has more than ${LIBRARY_BUNDLE_MAX_FILES} files.`);
      total += stat.size;
      if (total > LIBRARY_BUNDLE_MAX_BYTES) throw new LibraryBundleError('too_large', `The skill's files are past the ${LIBRARY_BUNDLE_MAX_BYTES} byte limit.`);
      const bytes = rel === 'SKILL.md' ? namedAsFolder(readProjectBytes(full), name) : readProjectBytes(full);
      files.push({ path: rel, bytes, executable: fileIsExecutable(stat.mode, bytes) });
    }
  };
  walk(dir, '');
  const tar = packLibraryBundle(name, files);
  readLibraryBundle(tar);
  return tar;
}

/** Lower-case hex SHA-256. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Writes a read bundle's files under `dir` (the skill's own folder), each joined with `safeJoin`. */
export function unpackLibraryBundle(bundle: Pick<LibraryBundle, 'files'>, dir: string, limits: BundleLimits = SKILL_LIMITS): void {
  mkdirSync(dir, { recursive: true });
  let written = 0;
  for (const f of bundle.files) {
    written += f.bytes.length;
    if (written > limits.bytes) throw new LibraryBundleError('too_large', `The ${limits.what}'s files are past the ${limits.bytes} byte limit.`);
    const target = safeJoin(dir, f.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, f.bytes, { mode: f.executable ? 0o755 : 0o644, flag: 'wx' });
  }
}
