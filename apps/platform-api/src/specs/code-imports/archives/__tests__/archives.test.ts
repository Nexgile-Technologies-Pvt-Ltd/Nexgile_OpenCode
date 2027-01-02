/** RPO-17: what the reader of archives makes of zip and tar files, and every way in which one must not be taken. */
import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { gzipped, pax, tarOf, type TarFile, zipOf, type ZipFile } from '../../../../testing/archives.ts'
import { packEntryHead, packHead, readTreeObject, unpackObject } from '../../git-objects.ts'
import { ArchiveError, type ArchiveLimits } from '../failure.ts'
import { linkStaysInside, placeOf } from '../paths.ts'
import { type ArchiveInput, type ArchiveResult, type PackedFiles, readArchive } from '../read.ts'
import { readArchiveInThread } from '../thread.ts'

const LIMITS: ArchiveLimits = { files: 1_000, bytes: 64 * 1024 * 1024, fileBytes: 8 * 1024 * 1024, growth: 500, growthFromBytes: 1024 * 1024, listed: 100 }
const AT = new Date('2026-12-23T10:00:00Z')

interface Made extends ArchiveResult {
  /** Path to what is there: the text of a file, `-> target` of a link, with `*` in front of one that may be started. */
  tree: Record<string, string>
  packs: PackedFiles[]
  /** The largest piece of the file that was asked for. */
  largestRead: number
}

async function read(bytes: Uint8Array, opts: Partial<Omit<ArchiveInput, 'limits'>> & { limits?: Partial<ArchiveLimits>; thread?: boolean } = {}): Promise<Made> {
  const packs: PackedFiles[] = []
  let largestRead = 0
  const result = await (opts.thread ? readArchiveInThread : readArchive)({
    known: new Set(),
    before: [],
    parent: null,
    message: 'Delivery 1',
    dated: AT,
    at: AT,
    ...opts,
    source: {
      size: bytes.byteLength,
      read: async (at, length) => {
        largestRead = Math.max(largestRead, length)
        return bytes.slice(at, at + length)
      },
    },
    limits: { ...LIMITS, ...opts.limits },
    keep: async (files) => void packs.push(files),
  })
  const blobs = new Map<string, Buffer>()
  for (const p of packs) {
    for (const o of p.objects) {
      const entry = p.bytes.subarray(o.at, o.at + o.length)
      const head = packEntryHead('blob', o.size)
      expect(Buffer.compare(entry.subarray(0, head.length), head)).toBe(0)
      const content = inflateSync(entry.subarray(head.length))
      expect(content.length).toBe(o.size)
      expect(createHash('sha1').update(`blob ${o.size}\0`).update(content).digest('hex')).toBe(o.sha)
      blobs.set(o.sha, content)
    }
  }
  const objects = new Map(result.objects.map((o) => [o.sha, unpackObject(o.data)]))
  const tree: Record<string, string> = {}
  const walk = (sha: string, folder: string) => {
    for (const e of readTreeObject(objects.get(sha) ?? new Uint8Array())) {
      if (e.mode === '40000') walk(e.sha, `${folder}${e.name}/`)
      else tree[folder + e.name] = `${e.mode === '120000' ? '-> ' : e.mode === '100755' ? '*' : ''}${blobs.get(e.sha)?.toString() ?? '(known)'}`
    }
  }
  walk(result.treeSha, '')
  return { ...result, tree, packs, largestRead }
}

const refused = async (bytes: Uint8Array, opts: Parameters<typeof read>[1] = {}): Promise<string> => {
  try {
    await read(bytes, opts)
    return 'taken'
  } catch (error) {
    if (error instanceof ArchiveError) return error.path === null ? error.code : `${error.code} ${error.path}`
    throw error
  }
}

const OK: ZipFile = { name: 'src/a.c', content: 'int a;\n' }
const OK_TAR: TarFile = { name: 'src/a.c', content: 'int a;\n' }
const zip = (...files: ZipFile[]) => zipOf([OK, ...files])
const tar = (...files: TarFile[]) => tarOf([OK_TAR, ...files])

const folders: string[] = []
const temporary = () => {
  const folder = mkdtempSync(join(tmpdir(), 'archives-'))
  folders.push(folder)
  return folder
}
afterAll(() => {
  for (const f of folders) rmSync(f, { recursive: true, force: true })
})
const run = async (cwd: string, ...command: string[]) => {
  const p = Bun.spawn(command, { cwd, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } })
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
  if ((await p.exited) !== 0) throw new Error(`${command.join(' ')}: ${err}`)
  return out.trim()
}

describe('what is taken', () => {
  test('a zip: files, folders, an executable, a link inside, names in other scripts, an empty file', async () => {
    const made = await read(
      zipOf([
        { name: 'src/', content: '' },
        { name: 'src/main.c', content: 'int main(void) { return 0; }\n' },
        { name: 'src/README', content: 'read me' },
        { name: 'build.sh', content: '#!/bin/sh\n', mode: 0o100755 },
        { name: 'docs/plan.md', content: '# Plan\n' },
        { name: 'docs/latest.md', content: 'plan.md', mode: 0o120777 },
        { name: 'docs/über/設計 🚀.md', content: 'ü' },
        { name: 'empty.txt', content: '', method: 0 },
      ]),
    )
    expect(made.tree).toEqual({
      'build.sh': '*#!/bin/sh\n',
      'docs/latest.md': '-> plan.md',
      'docs/plan.md': '# Plan\n',
      'docs/über/設計 🚀.md': 'ü',
      'empty.txt': '',
      'src/README': 'read me',
      'src/main.c': 'int main(void) { return 0; }\n',
    })
    expect(made).toMatchObject({ format: 'zip', files: 6, links: 1, folder: null, leftOut: { total: 0, items: [] } })
    expect(made.bytes).toBe(29 + 7 + 10 + 7 + 2)
  })

  for (const [name, pack, format] of [['tar', (b: Uint8Array) => b, 'tar'], ['tar.gz', gzipped, 'tar.gz']] as const) {
    test(`a ${name}: the same, with long names, a second name of a file, and a number too large for octal digits`, async () => {
      const long = `deep/${'folder-with-a-long-name/'.repeat(8)}file.txt`
      const made = await read(
        pack(
          tarOf([
            { name: 'src', type: '5' },
            { name: './src/main.c', content: 'main' },
            { name: 'run.sh', content: 'run', mode: 0o755 },
            { name: 'same.sh', type: '1', link: 'run.sh', mode: 0o755 },
            { name: 'link', type: '2', link: './src/../run.sh' },
            { name: '././@LongLink', type: 'L', content: `${long}\0`, format: 'gnu' },
            { name: long.slice(0, 100), content: 'gnu', format: 'gnu' },
            pax({ path: `${long}.pax`, mtime: '1.5' }),
            { name: 'short', content: 'pax' },
            pax({ comment: 'by git archive' }, 'g'),
            { name: 'b.txt', prefix: 'folder/from/prefix', content: 'prefix' },
            { name: 'old.txt', content: 'old', format: 'old', type: '\0' },
          ]),
        ),
      )
      expect(made.tree).toEqual({
        [long]: 'gnu',
        [`${long}.pax`]: 'pax',
        'folder/from/prefix/b.txt': 'prefix',
        link: '-> ./src/../run.sh',
        'old.txt': 'old',
        'run.sh': '*run',
        'same.sh': '*run',
        'src/main.c': 'main',
      })
      expect(made.format).toBe(format)
      // one content, one blob
      expect(made.packs.flatMap((p) => p.objects)).toHaveLength(7)
    })
  }

  test('zip64, something in front of the archive, a comment behind it, and a count that began again', async () => {
    expect((await read(zipOf([{ ...OK, zip64: true }, { name: 'b', content: 'b' }], { zip64: true }))).tree).toEqual({ 'src/a.c': 'int a;\n', b: 'b' })
    expect((await read(zipOf([OK, { name: 'b', content: 'b' }], { before: Buffer.concat([Buffer.from('MZ'), Buffer.alloc(5_000, 7)]), comment: 'made by hand' }))).tree).toEqual({ 'src/a.c': 'int a;\n', b: 'b' })
    expect((await read(zipOf([OK, { name: 'b', content: 'b' }], { before: Buffer.concat([Buffer.from('MZ'), Buffer.alloc(5_000, 7)]), zip64: true }))).tree).toEqual({ 'src/a.c': 'int a;\n', b: 'b' })
    expect((await read(zipOf([OK, { name: 'b', content: 'b' }], { entries: 2 + 65_536 }))).files).toBe(2)
  })

  test('names of old programs: code page 437, UTF-8 that does not say so, the Unicode field, backslashes', async () => {
    const field = (raw: Buffer, name: string) => {
      const { crc32 } = require('node:zlib') as typeof import('node:zlib')
      const text = Buffer.from(name)
      const x = Buffer.alloc(9)
      x.writeUInt16LE(0x7075, 0)
      x.writeUInt16LE(5 + text.length, 2)
      x[4] = 1
      x.writeUInt32LE(crc32(raw), 5)
      return Buffer.concat([x, text])
    }
    const raw = Buffer.from([0x3f, 0x2e, 0x63])
    const made = await read(
      zipOf([
        { name: Buffer.from([0x81, 0x62, 0x65, 0x72, 0x2e, 0x63]), content: '1', utf8: false },
        { name: Buffer.from('größe.c'), content: '2', utf8: false },
        { name: raw, content: '3', utf8: false, extra: field(raw, 'имя.c') },
        { name: 'win\\src\\main.c', content: '4', utf8: false },
        // the letter and its dots apart, as macOS writes names
        { name: 'u\u0308.c', content: '5' },
      ]),
    )
    expect(Object.keys(made.tree).sort()).toEqual(['größe.c', 'über.c', 'ü.c', 'win/src/main.c', 'имя.c'].sort())
  })

  test('the folder around everything goes, unless it says what is in it or the version before had it', async () => {
    const files = [{ name: 'shop-1.2/src/a.c', content: 'a' }, { name: 'shop-1.2/b.txt', content: 'b' }]
    expect(await read(zipOf(files))).toMatchObject({ folder: 'shop-1.2', tree: { 'src/a.c': 'a', 'b.txt': 'b' } })
    expect((await read(zipOf([OK]))).tree).toEqual({ 'src/a.c': 'int a;\n' })
    expect((await read(zipOf([...files, { name: 'c.txt', content: 'c' }]))).folder).toBeNull()
    // the version before had the folder in its paths
    expect((await read(zipOf(files), { before: ['shop-1.2/src/a.c', 'other.txt'] })).folder).toBeNull()
    expect((await read(zipOf([{ name: 'src/a.c', content: 'a' }]), { before: ['a.c'] })).tree).toEqual({ 'a.c': 'a' })
  })

  test('what a repository cannot hold is left out and listed; the rest is taken', async () => {
    const made = await read(
      zip(
        { name: 'big.bin', content: Buffer.alloc(3_000, 'x') },
        { name: '.git/config', content: '[core]' },
        { name: '.git/HEAD', content: 'ref' },
        { name: 'sub/.GIT ./hooks/post-checkout', content: 'rm' },
        { name: 'sub/git~1/config', content: 'x' },
        { name: 'sub/.g\u200cit/config', content: 'x' },
        { name: 'lib/.svn/entries', content: '12' },
        { name: 'old/CVS/Root', content: 'x' },
        { name: 'old/cvs/kept.txt', content: 'kept' },
        { name: '__MACOSX/src/._a.c', content: 'x' },
        { name: 'bell\u0007.txt', content: 'x' },
        { name: `${'n'.repeat(256)}.txt`, content: 'x' },
        { name: 'pipe', content: '', mode: 0o010644 },
        { name: '.gitmodules', content: 'src', mode: 0o120777 },
        { name: '.gitignore', content: '*.o' },
      ),
      { limits: { fileBytes: 2_000 } },
    )
    expect(Object.keys(made.tree)).toEqual(['.gitignore', 'old/cvs/kept.txt', 'src/a.c'])
    expect(made.leftOut.total).toBe(12)
    expect(Object.fromEntries(made.leftOut.items.map((l) => [l.path, l.reason]))).toEqual({
      'big.bin': 'too_large',
      '.git': 'system',
      'sub/.GIT .': 'system',
      'sub/git~1': 'system',
      'sub/.g\u200cit': 'system',
      'lib/.svn': 'system',
      'old/CVS': 'system',
      __MACOSX: 'system',
      'bell\ufffd.txt': 'name',
      [`${'n'.repeat(256)}.txt`]: 'name',
      pipe: 'special',
      '.gitmodules': 'special',
    })
    const devices = await read(tar({ name: 'dev/null', type: '3' }, { name: 'queue', type: '6' }, { name: 'holes', type: 'S', content: 'x' }, { name: 'gone', type: '1', link: 'never-there' }, { name: 'Volume', type: 'V' }))
    expect(devices.leftOut.items).toEqual([{ path: 'dev/null', reason: 'special' }, { path: 'gone', reason: 'special' }, { path: 'holes', reason: 'special' }, { path: 'queue', reason: 'special' }])
    // the list has an end, its total has not
    expect((await read(zip(...Array.from({ length: 20 }, (_, i) => ({ name: `d${i}/.svn/x`, content: '' }))), { limits: { listed: 5 } })).leftOut).toMatchObject({ total: 20, items: { length: 5 } })
  })

  test('the same name twice: the later one counts, as when it is unpacked', async () => {
    expect((await read(zip({ name: 'src/a.c', content: 'new' }))).tree).toEqual({ 'src/a.c': 'new' })
    expect((await read(tar({ name: 'src/a.c', type: '2', link: 'b.c' }, { name: 'src/b.c', content: 'b' }))).tree).toEqual({ 'src/a.c': '-> b.c', 'src/b.c': 'b' })
    expect((await read(tar({ name: 'src/b.c', type: '2', link: 'a.c' }, { name: 'src/b.c', content: 'b' }))).tree).toEqual({ 'src/a.c': 'int a;\n', 'src/b.c': 'b' })
  })

  test('what the import has already is named and not sent again', async () => {
    const first = await read(zip({ name: 'b', content: 'b' }))
    const known = new Set([...first.packs.flatMap((p) => p.objects.map((o) => o.sha)), ...first.objects.map((o) => o.sha)])
    const second = await read(zip({ name: 'b', content: 'changed' }), { known, parent: first.commitSha })
    expect(second.packs.flatMap((p) => p.objects)).toHaveLength(1)
    // the root and the commit; `src` is the same
    expect(second.objects.map((o) => o.type).sort()).toEqual(['commit', 'tree'])
    const again = await read(zip({ name: 'b', content: 'b' }), { known, parent: first.commitSha, message: 'The same again' })
    expect(again.treeSha).toBe(first.treeSha)
    expect(again.packs).toEqual([])
  })
})

describe('what is refused', () => {
  test('a file that would be written outside of the folder', async () => {
    for (const name of ['../evil.txt', 'src/../../evil.txt', '/etc/passwd', '\\evil.txt', '..\\evil.txt', 'src\\..\\..\\evil.txt', 'C:\\Windows\\evil.txt', 'c:evil.txt', '..', 'a/b/../../../x', '../']) {
      expect(await refused(zip({ name, content: 'x' }))).toBe(`path_outside ${name}`)
      expect(await refused(tar({ name, content: 'x' }))).toBe(`path_outside ${name}`)
      expect(await refused(gzipped(tar({ name, content: 'x' })))).toBe(`path_outside ${name}`)
    }
    // a name that only looks so stays inside
    expect(Object.keys((await read(zip({ name: 'a/../b.txt', content: 'x' }, { name: '...', content: 'x' }, { name: '..a', content: 'x' }))).tree)).toEqual(['...', '..a', 'b.txt', 'src/a.c'])
  })

  test('a link that leads out, itself or through another one, and a file written through a link', async () => {
    const link = (name: string, content: string): ZipFile => ({ name, content, mode: 0o120777 })
    for (const target of ['/etc/passwd', '../../etc/passwd', '..\\..\\x', 'C:\\x', 'deep/../../../x', '..', '../..'].filter((x) => x !== '..')) {
      expect(await refused(zip(link('src/out', target)))).toBe('link_outside src/out')
      expect(await refused(tar({ name: 'src/out', type: '2', link: target }))).toBe('link_outside src/out')
    }
    // `src/up` is the folder itself, so `src/up/..` is above it
    expect(await refused(zip(link('src/up', '..'), link('src/out', 'up/../x')))).toBe('link_outside src/out')
    expect(await refused(zip(link('here', '.'), link('out', 'here/here/../x')))).toBe('link_outside out')
    expect(await refused(zip(link('src/up', '..'), link('fine', 'src/up/src/a.c')))).toBe('taken')
    // a circle leads nowhere
    expect(await refused(zip(link('x', 'y'), link('y', 'x')))).toBe('taken')
    expect(await refused(zip(link('src/lib', '../other'), { name: 'src/lib/b.c', content: 'x' }))).toBe('path_outside src/lib/b.c')
    expect(await refused(zip({ name: 'src/lib/b.c', content: 'x' }, link('src/lib', '../other')))).toBe('path_outside src/lib/b.c')
    expect(await refused(tar({ name: 'hard', type: '1', link: '../../etc/shadow' }))).toBe('link_outside hard')
    expect(await refused(tar({ name: 'hard', type: '1', link: '/etc/shadow' }))).toBe('link_outside hard')
    // inside while the outer folder is there, outside once it is gone
    expect(await refused(zipOf([{ name: 'shop/a.c', content: 'a' }, link('shop/up', '../shop/a.c')]))).toBe('link_outside shop/up')
  })

  test('a file that grows 1,000 times, one that says it is small, and entries that share their bytes', async () => {
    const zeros = Buffer.alloc(4 * 1024 * 1024)
    expect(await refused(zip({ name: 'bomb.txt', content: zeros }))).toBe('too_compressed bomb.txt')
    // much smaller than its content: noticed while it is unpacked, before all of it is there
    expect(await refused(zip({ name: 'liar.txt', content: zeros, size: 1_000 }))).toBe('archive_damaged liar.txt')
    expect(await refused(zip({ name: 'large.txt', content: 'abc', size: 1_000 }))).toBe('archive_damaged large.txt')
    const block = Buffer.from(Array.from({ length: 2_000 }, (_, i) => `line ${i * 7919}\n`).join(''))
    expect(await refused(zip({ name: '1', content: block }, { name: '2', content: block, sharesWith: 1 }))).toBe('archive_damaged 2')
    const larger = Buffer.alloc(40 * 1024 * 1024)
    expect(await refused(gzipped(tar({ name: 'bomb.txt', content: larger })), { limits: { bytes: 1024 ** 3, fileBytes: 1024 ** 3 } })).toBe('too_compressed bomb.txt')
    // the same for a file that would be left out: it is unpacked on the way to the next one
    expect(await refused(gzipped(tar({ name: 'bomb.txt', content: larger })), { limits: { bytes: 1024 ** 3 } })).toBe('too_compressed bomb.txt')
    expect(await refused(zip({ name: 'packed.txt', content: 'x', packedSize: 100_000 }))).toBe('archive_damaged packed.txt')
    // a small file may be all zeros
    expect(await refused(zip({ name: 'zeros.bin', content: Buffer.alloc(1024 * 1024) }))).toBe('taken')
  })

  test('too many files, too many bytes', async () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ name: `f${i}`, content: String(i) }))
    expect(await refused(zipOf(many), { limits: { files: 10 } })).toBe('too_many_files')
    expect(await refused(tarOf(many), { limits: { files: 10 } })).toBe('too_many_files')
    expect(await refused(zipOf(many), { limits: { files: 11 } })).toBe('taken')
    expect(await refused(zipOf(Array.from({ length: 30 }, (_, i) => ({ name: `d${i}/`, content: '' }))), { limits: { files: 10 } })).toBe('too_many_files')
    expect(await refused(tarOf(Array.from({ length: 40 }, (_, i) => ({ name: `d${i}/`, type: '5' }))), { limits: { files: 10 } })).toBe('too_many_files')
    const block = Buffer.from(Array.from({ length: 3_000 }, (_, i) => `line ${i * 7919}\n`).join(''))
    const blocks = Array.from({ length: 4 }, (_, i) => ({ name: `b${i}`, content: block }))
    expect(await refused(zipOf(blocks), { limits: { bytes: block.length * 3 } })).toBe('too_large')
    expect(await refused(tarOf(blocks), { limits: { bytes: block.length * 3 } })).toBe('too_large')
    expect(await refused(gzipped(tarOf(blocks)), { limits: { bytes: block.length * 3 } })).toBe('too_large')
    // also when the files are too large to be kept
    expect(await refused(gzipped(tarOf(blocks)), { limits: { bytes: block.length * 3, fileBytes: 10 } })).toBe('too_large')
  })

  test('files with a password, and ones packed in another way', async () => {
    expect(await refused(zip({ name: 'secret.c', content: 'x', flags: 1 }))).toBe('encrypted secret.c')
    expect(await refused(zip({ name: 'aes.c', content: 'x', flags: 1, method: 99 }))).toBe('encrypted aes.c')
    expect(await refused(zip({ name: 'bzip2.c', content: 'x', method: 12 }))).toBe('archive_method bzip2.c')
  })

  test('no archive, an empty one, and nothing that could be kept', async () => {
    expect(await refused(new Uint8Array())).toBe('not_an_archive')
    expect(await refused(Buffer.from('create table orders (id int);\n'.repeat(100)))).toBe('not_an_archive')
    expect(await refused(gzipped(Buffer.from('a dump, not an archive\n'.repeat(100))))).toBe('not_an_archive')
    expect(await refused(Buffer.from('377abcaf271c0004', 'hex'))).toBe('not_an_archive')
    expect(await refused(Buffer.from([0x1f, 0x8b, 1, 2, 3]))).toBe('archive_damaged')
    expect(await refused(zipOf([]))).toBe('no_files')
    expect(await refused(tarOf([]))).toBe('not_an_archive')
    expect(await refused(gzipped(tarOf([])))).toBe('no_files')
    expect(await refused(zipOf([{ name: 'a/', content: '' }, { name: '.git/config', content: 'x' }]))).toBe('no_files')
  })

  test('one that was not sent whole, at whatever place it was cut', async () => {
    const whole = zip({ name: 'b.c', content: 'int b;\n'.repeat(200) })
    for (const at of [40, whole.length - 60, whole.length - 1]) expect(await refused(whole.slice(0, at))).toBe('cut_off')
    expect(await refused(zipOf([OK], { disk: 1 }))).toBe('cut_off')
    const block = Buffer.from(Array.from({ length: 3_000 }, (_, i) => `line ${i * 7919}\n`).join(''))
    const plain = tar({ name: 'b.c', content: block })
    // inside of a file, of a header, and between two files
    for (const at of [1_024 + 700, 1_024 + 100, 1_024, plain.length - 1_024]) expect(await refused(plain.slice(0, at))).toBe('cut_off')
    const packed = gzipped(plain)
    for (const at of [Math.floor(packed.length / 2), packed.length - 4]) expect(await refused(packed.slice(0, at))).toBe('cut_off')
  })

  test('one that is damaged', async () => {
    const at = (bytes: Uint8Array, place: number, value: number) => {
      const out = bytes.slice()
      out[place] = value
      return out
    }
    const stored = zipOf([{ ...OK, method: 0 }])
    expect(await refused(at(stored, 30 + 7, 0x58))).toBe('archive_damaged src/a.c')
    expect(await refused(zip({ name: 'crc.c', content: 'x', crc: 1 }))).toBe('archive_damaged crc.c')
    expect(await refused(at(zipOf([OK]), 0, 0x51))).toBe('not_an_archive')
    const noise = zipOf([{ name: 'n', content: Buffer.from('random words that pack a little, a little') }])
    expect(await refused(at(noise, 35, noise[35]! ^ 0xff))).toBe('archive_damaged n')
    expect(await refused(zipOf([OK], { entries: 3 }))).toBe('archive_damaged')
    expect(await refused(tar({ name: 'a', content: 'x' }).map((b, i) => (i === 1_024 + 3 ? 0x41 : b)))).toBe('archive_damaged')
    expect(await refused(tarOf([OK_TAR, { ...pax({ path: 'x' }), content: '99 path=x\n' }, { name: 'a', content: 'a' }]))).toBe('archive_damaged')
    const packed = gzipped(tar({ name: 'b.c', content: 'int b;\n'.repeat(500) }))
    expect(await refused(at(packed, packed.length - 6, packed[packed.length - 6]! ^ 1))).toBe('archive_damaged')
    // a file and a folder of one name
    expect(await refused(zip({ name: 'src/a.c/b.c', content: 'x' }))).toBe('archive_damaged src/a.c/b.c')
  })

  test('a file whose size does not fit is asked for in no larger piece than the file has', async () => {
    const huge = zipOf([{ name: 'x', content: 'x', method: 0, size: 2 ** 31, packedSize: 2 ** 31 }])
    expect(await refused(huge, { limits: { bytes: 2 ** 33, fileBytes: 2 ** 32 } })).toBe('archive_damaged x')
    expect(await refused(tarOf([{ name: 'x', content: 'x', size: 2 ** 36 }]), { limits: { bytes: 2 ** 33 } })).toBe('too_large')
  })
})

describe('the rules of paths', () => {
  test('places', () => {
    expect(placeOf('a/b.c')).toEqual({ path: 'a/b.c' })
    expect(placeOf('./a//./b.c')).toEqual({ path: 'a/b.c' })
    expect(placeOf('./')).toEqual({ path: '' })
    expect(placeOf('a/..')).toEqual({ path: '' })
    expect(placeOf(`${'d/'.repeat(101)}x`)).toMatchObject({ leftOut: 'name' })
    expect(placeOf(`${'d/'.repeat(99)}x`)).toEqual({ path: `${'d/'.repeat(99)}x` })
    expect(placeOf(`${`${'d'.repeat(200)}/`.repeat(6)}x`)).toMatchObject({ leftOut: 'name' })
    expect(placeOf('nul\0.txt')).toEqual({ leftOut: 'name', at: 'nul\ufffd.txt' })
    expect(placeOf('.gitignore')).toEqual({ path: '.gitignore' })
    expect(placeOf('.github/workflows/ci.yml')).toEqual({ path: '.github/workflows/ci.yml' })
    expect(placeOf('a/.git::$INDEX_ALLOCATION/config')).toMatchObject({ leftOut: 'system' })
  })

  test('links', () => {
    const stays = (path: string, target: string, others: Record<string, string> = {}) => linkStaysInside(path, new Map([...Object.entries(others), [path, target]]))
    expect(stays('a/b/c', '../../x')).toBe(true)
    expect(stays('a/b/c', '../../../x')).toBe(false)
    expect(stays('c', '..')).toBe(false)
    expect(stays('c', '.')).toBe(true)
    expect(stays('c', 'a/b/../..')).toBe(true)
    // `l` is deeper than it looks, so going up from it stays inside, and the other way round
    expect(stays('c', 'l/../..', { l: 'a/b' })).toBe(true)
    expect(stays('a/b/c', '../../l/../..', { l: 'x' })).toBe(false)
    expect(stays('a/c', 'c')).toBe(true)
  })
})

describe('Git itself takes what comes out', () => {
  test('a pack of two versions: git fsck finds nothing, and the checkout has every file, link and mode', async () => {
    const first = await read(
      zipOf([
        { name: 'shop/src/main.c', content: 'int main(void) { return 0; }\n'.repeat(50) },
        { name: 'shop/src.txt', content: 'sorts between src and src/' },
        { name: 'shop/run.sh', content: '#!/bin/sh\n', mode: 0o100755 },
        { name: 'shop/latest', content: 'src/main.c', mode: 0o120777 },
        { name: 'shop/ü/設計.md', content: 'ü', method: 0 },
        { name: 'shop/empty', content: '' },
      ]),
      { message: 'Delivery “March” 🚀', dated: new Date('2026-03-01T12:00:00Z') },
    )
    const known = new Set([...first.packs.flatMap((p) => p.objects.map((o) => o.sha)), ...first.objects.map((o) => o.sha)])
    const second = await read(gzipped(tarOf([{ name: 'src/main.c', content: 'int main(void) { return 1; }\n' }, { name: 'run.sh', content: '#!/bin/sh\n', mode: 0o755 }])), { known, parent: first.commitSha, message: 'Delivery “April”', dated: new Date('2026-04-01T12:00:00Z') })
    const folder = temporary()
    await run(folder, 'git', 'init', '-q', '-b', 'main', '.')
    const all = [first, second]
    const count = all.reduce((sum, m) => sum + m.objects.length + m.packs.reduce((n, p) => n + p.objects.length, 0), 0)
    const pieces: Uint8Array[] = [packHead(count)]
    for (const m of all) {
      for (const p of m.packs) pieces.push(p.bytes)
      for (const o of m.objects) pieces.push(packEntryHead(o.type, o.size), o.data)
    }
    const pack = Buffer.concat(pieces)
    writeFileSync(join(folder, 'x.pack'), Buffer.concat([pack, createHash('sha1').update(pack).digest()]))
    await run(folder, 'sh', '-c', 'git index-pack --strict --stdin < x.pack')
    await run(folder, 'git', 'update-ref', 'refs/heads/main', first.commitSha)
    expect(await run(folder, 'git', 'fsck', '--strict', '--full', second.commitSha)).toBe('')
    await run(folder, 'git', 'checkout', '-q', '-f', 'main')
    expect(readFileSync(join(folder, 'ü/設計.md'), 'utf8')).toBe('ü')
    expect(readlinkSync(join(folder, 'latest'))).toBe('src/main.c')
    expect(statSync(join(folder, 'run.sh')).mode & 0o111).not.toBe(0)
    expect(await run(folder, 'git', 'status', '--porcelain', '--untracked-files=no')).toBe('')
    // in seconds: Git writes the zone of an ISO date as Z or +00:00, by its version
    const seconds = (date: string) => Date.parse(date) / 1000
    expect(await run(folder, 'git', 'log', '--format=%s %at %ct %an', second.commitSha)).toBe(
      [`Delivery “April” ${seconds('2026-04-01T12:00:00Z')} ${seconds('2026-12-23T10:00:00Z')} Nexgile`, `Delivery “March” 🚀 ${seconds('2026-03-01T12:00:00Z')} ${seconds('2026-12-23T10:00:00Z')} Nexgile`].join('\n'),
    )
    expect(await run(folder, 'git', 'diff', '--name-status', first.commitSha, second.commitSha)).toBe(['D\tempty', 'D\tlatest', 'D\tsrc.txt', 'M\tsrc/main.c', 'D\t"\\303\\274/\\350\\250\\255\\350\\250\\210.md"'].join('\n'))
  })

  const files: Record<string, string> = { 'proj/src/main.c': 'main\n'.repeat(400), 'proj/docs/ü.md': 'ü', 'proj/run.sh': 'run' }
  const written = () => {
    const folder = temporary()
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, path)), { recursive: true })
      writeFileSync(join(folder, path), content)
    }
    chmodSync(join(folder, 'proj/run.sh'), 0o755)
    symlinkSync('src/main.c', join(folder, 'proj/link'))
    return folder
  }
  // Windows has no right to run a file, so the programs there find none to write
  const whole = { 'docs/ü.md': 'ü', link: '-> src/main.c', 'run.sh': process.platform === 'win32' ? 'run' : '*run', 'src/main.c': files['proj/src/main.c']! }
  for (const [what, tool, ...command] of [
    ['tar', 'tar', 'tar', '-cf', 'out', 'proj'],
    ['tar in the pax format', 'tar', 'tar', '--format=pax', '-cf', 'out', 'proj'],
    ['tar in the old format', 'tar', 'tar', '--format=v7', '-cf', 'out', 'proj'],
    ['tar with gzip', 'tar', 'tar', '-czf', 'out', './proj'],
    ['zip', 'zip', 'zip', '-qry', 'out.zip', 'proj'],
    ['zip that was sent through a pipe', 'zip', 'sh', '-c', 'zip -qr - proj | cat > out'],
    ['Python', 'python3', 'python3', '-I', '-m', 'zipfile', '-c', 'out', 'proj'],
  ] as const) {
    test.skipIf(!Bun.which(tool))(`an archive that ${what} wrote`, async () => {
      const folder = written()
      await run(folder, ...command)
      const made = await read(new Uint8Array(readFileSync(join(folder, command.some((c) => c === 'out.zip') ? 'out.zip' : 'out'))))
      // without their own option these two write what a link leads to
      expect(made.tree).toEqual(what === 'Python' || what.includes('pipe') ? { ...whole, link: whole['src/main.c'] } : whole)
      expect(made.folder).toBe('proj')
    })
  }
})

describe('on its own thread', () => {
  test('the same comes out, and a refusal keeps its reason and its file', async () => {
    const bytes = zip({ name: 'b.txt', content: 'b' })
    const [here, there] = [await read(bytes), await read(bytes, { thread: true })]
    expect(there).toEqual({ ...here, objects: there.objects })
    expect(there.objects.map((o) => o.sha)).toEqual(here.objects.map((o) => o.sha))
    expect(await refused(zip({ name: '../x', content: 'x' }), { thread: true })).toBe('path_outside ../x')
  })

  test('a storage that fails ends it with that error, and the next archive is read', async () => {
    const bytes = zip()
    const input: ArchiveInput = { source: { size: bytes.length, read: async () => { throw new Error('no storage') } }, limits: LIMITS, known: new Set(), before: [], parent: null, message: 'x', dated: AT, at: AT, keep: async () => {} }
    await expect(readArchiveInThread(input)).rejects.toThrow('no storage')
    await expect(readArchiveInThread({ ...input, source: { size: bytes.length, read: async (at, length) => bytes.slice(at, at + length) }, keep: async () => { throw new Error('no space') } })).rejects.toThrow('no space')
    await expect(readArchiveInThread({ ...input, source: { size: bytes.length, read: () => new Promise(() => {}) } }, { timeoutMs: 50 })).rejects.toMatchObject({ code: 'too_slow' })
    expect((await read(bytes, { thread: true })).files).toBe(1)
  })

  test('a large archive is read in pieces and leaves in pieces', async () => {
    const random = (i: number) => {
      const b = Buffer.alloc(1024 * 1024)
      for (let at = 0; at < b.length; at += 32) createHash('sha256').update(`${i}/${at}`).digest().copy(b, at)
      return b
    }
    const bytes = zipOf(Array.from({ length: 40 }, (_, i) => ({ name: `f${i}`, content: random(i) })))
    const made = await read(bytes, { thread: true })
    expect(made.files).toBe(40)
    expect(made.packs.length).toBe(3)
    expect(Math.max(...made.packs.map((p) => p.bytes.length))).toBeLessThan(18 * 1024 * 1024)
    expect(made.largestRead).toBeLessThanOrEqual(8 * 1024 * 1024)
  })
})
