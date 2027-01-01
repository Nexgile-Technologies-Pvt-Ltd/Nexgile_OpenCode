import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join as joinPath } from 'node:path'
import { createHash } from 'node:crypto'
import { deflateRawSync, gunzipSync, constants } from 'node:zlib'
import { filesOf } from '../../../scripts/check-folder.ts'
import { example, examples } from '../../files/__tests__/helpers.ts'
import { PACKAGE_LIMITS } from '../../schema/index.ts'
import { bytesOf, join } from '../bytes.ts'
import { packPackage, RELEASE_LIMITS, REPORT_PATH, STATEMENT_PATH, unpackPackage } from '../index.ts'
import { tarOf } from '../tar.ts'
import { hex, large, rawArchive, rawTar, small, zipped, type RawEntry } from './helpers.ts'

const pack = (files: Map<string, Uint8Array>, release?: Parameters<typeof packPackage>[1]) => {
  const packed = packPackage(files, release)
  if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
  return packed.archive
}
const refusal = (archive: Uint8Array) => {
  const result = unpackPackage(archive)
  if (result.ok) return `unpacked: ${[...result.files.keys()].join(', ')}`
  expect(result.problems).toHaveLength(1)
  return `${result.problems[0]!.file}: ${result.problems[0]!.message}`
}
const head: RawEntry = { path: 'agent-package.yaml', content: small().get('agent-package.yaml')! }

/** Signs that cannot be made smaller, so the packed data get as long as the test wants them. */
const noise = (length: number) => new Uint8Array(createHash('shake256', { outputLength: length }).update('noise').digest())

/** Bytes that count how many pieces of them were read. */
class Watched extends Uint8Array {
  pieces = 0
  override subarray(from?: number, to?: number) {
    this.pieces++
    return new Uint8Array(this.buffer, this.byteOffset, this.length).subarray(from, to) as ReturnType<Uint8Array<ArrayBuffer>['subarray']>
  }
}

describe('the archive', () => {
  test('has the same bytes everywhere: they are compared with stored values', async () => {
    expect(await hex(pack(small()))).toBe('9ab41151e89846b9635f3f00b83b2434f5593fefb26c725129c9338f0f776432')
    expect(await hex(pack(large()))).toBe('50fee32e19c1bbdbbfc50e986678731d1b706bc0afb247b1d7c17369ccb7945e')
  })

  test('does not depend on the order in which the files come', () => {
    const files = large()
    expect(pack(new Map([...files].reverse()))).toEqual(pack(files))
  })

  test.each(examples)('%s: comes back with every byte', async (name) => {
    const files = example(name)
    const unpacked = unpackPackage(pack(files))
    // but the notes of people, which no release has
    expect(unpacked.ok && [...unpacked.files].sort()).toEqual([...files].filter(([path]) => !path.startsWith('notes/')).sort())
    expect(unpacked.ok && unpacked.release).toBeUndefined()
  })

  test('holds files of 0, 1, 511, 512 and 513 bytes, and one of the largest size', async () => {
    const files = small()
    for (const size of [0, 1, 511, 512, 513, PACKAGE_LIMITS.fileBytes]) files.set(`policies/p-${size}.cedar`, new Uint8Array(size).fill(7))
    const unpacked = unpackPackage(pack(files))
    expect(unpacked.ok && new Map(unpacked.files)).toEqual(new Map([...files].sort()))
  })

  test('holds as many files and as many bytes as a package may have, and the statement and the report beside them do not count', () => {
    const beside = [{ path: REPORT_PATH, content: new Uint8Array(RELEASE_LIMITS.reportBytes) }, { path: STATEMENT_PATH, content: '{}' }].sort((a, b) => (a.path < b.path ? -1 : 1))
    const many = Array.from({ length: PACKAGE_LIMITS.files }, (_, at) => ({ path: `policies/p-${String(at).padStart(5, '0')}.cedar`, content: '' }))
    const heavy = Array.from({ length: PACKAGE_LIMITS.packageBytes / PACKAGE_LIMITS.fileBytes }, (_, at) => ({ path: `policies/p-${at + 10}.cedar`, content: new Uint8Array(PACKAGE_LIMITS.fileBytes) }))
    for (const files of [many, heavy]) {
      const unpacked = unpackPackage(rawArchive([...beside, ...files]))
      expect(unpacked.ok && unpacked.files.size).toBe(files.length)
    }
    expect(refusal(rawArchive([...beside, ...many, { path: 'policies/q.cedar', content: '' }]))).toBe(': A package has at most 2000 files. This archive has more.')
  }, 30_000)

  test('comes back with every byte also when its files cannot be made smaller', () => {
    for (const length of [15_000, 65_535, 66_000, 200_000, PACKAGE_LIMITS.fileBytes]) {
      const files = small().set('policies/noise.cedar', noise(length))
      const unpacked = unpackPackage(pack(files))
      expect(unpacked.ok && unpacked.files.get('policies/noise.cedar')).toEqual(files.get('policies/noise.cedar'))
    }
  })

  test('is a plain tar.gz: the tar of the system unpacks it, and what it packs is refused with a sentence', async () => {
    const folder = mkdtempSync(joinPath(tmpdir(), 'agent-release-'))
    try {
      writeFileSync(joinPath(folder, 'in.tar.gz'), pack(large(), { statement: bytesOf('{}'), report: bytesOf('[]') }))
      const out = joinPath(folder, 'out')
      mkdirSync(out)
      const run = (command: string, ...options: string[]) => expect(spawnSync(command, options, { cwd: folder, stdio: 'inherit' }).status).toBe(0)
      run('tar', '-xzf', 'in.tar.gz', '-C', 'out')
      // What stands beside the package begins with a dot, so the folder is a package again
      expect(filesOf(out)).toEqual(new Map([...large()].sort(([a], [b]) => (a < b ? -1 : 1))))
      run('tar', '-czf', 'again.tar.gz', '-C', 'out', 'agents', 'agent-package.yaml')
      expect(refusal(new Uint8Array(readFileSync(joinPath(folder, 'again.tar.gz'))))).toMatch(/Pack the folder again with this program\.$/)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  test('carries the statement and the test report first, so that they can be read before the rest', async () => {
    const [statement, report] = [bytesOf('{"a":1}'), bytesOf('{"b":2}')]
    const archive = pack(small(), { statement, report })
    const unpacked = unpackPackage(archive)
    expect(unpacked).toEqual({ ok: true, files: new Map([...small()].sort()), release: { statement, report } })
    const tar = gunzipSync(archive)
    expect(tar.indexOf(STATEMENT_PATH)).toBe(0)
    expect(tar.indexOf(REPORT_PATH)).toBeLessThan(tar.indexOf('agent-package.yaml'))
  })

  test('is not made from a package that breaks a limit', () => {
    expect(packPackage(small().set('notes.txt', bytesOf('x')))).toMatchObject({ ok: false, problems: [{ file: 'notes.txt' }] })
    expect(packPackage(small(), { statement: new Uint8Array(RELEASE_LIMITS.statementBytes + 1) })).toMatchObject({ ok: false, problems: [{ file: STATEMENT_PATH, code: 'too_large' }] })
    expect(packPackage(small(), { statement: bytesOf('{}'), report: new Uint8Array(RELEASE_LIMITS.reportBytes + 1) })).toMatchObject({ ok: false, problems: [{ file: REPORT_PATH, code: 'too_large' }] })
  })
})

describe('an archive is refused', () => {
  test('with the raw writer of these tests, a good one is unpacked', async () => {
    expect(refusal(rawArchive([head, { path: 'models.yaml' }]))).toBe('unpacked: agent-package.yaml, models.yaml')
  })

  test.each([
    ['a symbolic link', '2', 'a link'],
    ['a hard link', '1', 'a link'],
    ['a character device', '3', 'a device'],
    ['a block device', '4', 'a device'],
    ['a folder', '5', 'a folder'],
    ['a pipe', '6', 'a pipe'],
    ['a long name of GNU tar', 'L', 'no plain file'],
    ['more about a file (pax)', 'x', 'no plain file'],
    ['more about all files (pax)', 'g', 'no plain file'],
  ])('with %s', async (_, kind, words) => {
    expect(refusal(rawArchive([head, { path: 'models.yaml', kind, link: '/etc/passwd', content: '' }]))).toBe(`models.yaml: This is ${words}. An archive of a package holds files only. Pack the folder again with this program.`)
  })

  test.each([
    ['../x', 'A path never leaves the folder of the package: ".." is not possible.'],
    ['agents/../../x.yaml', 'A path never leaves the folder of the package: ".." is not possible.'],
    ['/etc/passwd', 'A path begins in the folder of the package and never with "/".'],
    ['C:/x', 'A path begins in the folder of the package and never with a drive.'],
    ['agents\\x.yaml', 'A path has "/" between its folders and never "\\".'],
    ['.release/other', 'A package has no file here.'],
    ['agents/Reader.yaml', 'An id has only small letters a to z, digits and hyphens'],
    ['agents/pr\u00fcfer.yaml', 'An id has only small letters a to z, digits and hyphens'],
    ['agents/pru\u0308fer.yaml', 'An id has only small letters a to z, digits and hyphens'],
    ['\ufeffagents/a.yaml', 'This path has a character that cannot stand in the name of a file on every system.'],
    ['agents/con.yaml', '"con" cannot be an id, because Windows cannot make a file with this name.'],
    ['agents/a\nb.yaml', 'This path has a character that cannot stand in the name of a file on every system.'],
  ])('with the path %j', async (path, words) => {
    expect(refusal(rawArchive([{ path }]))).toStartWith(`${path}: ${words}`)
  })

  test('with the same path twice, or with files in another order', async () => {
    expect(refusal(rawArchive([head, { path: 'models.yaml', content: 'a' }, { path: 'models.yaml', content: 'b' }]))).toBe('models.yaml: This file is in the archive twice. Pack the folder again with this program.')
    expect(refusal(rawArchive([{ path: 'models.yaml' }, head]))).toBe('agent-package.yaml: The files of this archive are not in their order. Pack the folder again with this program.')
  })

  test('with a first part of the path in another field that leads out of the package', () => {
    for (const before of ['../..', '/etc', 'C:']) expect(refusal(rawArchive([{ ...head, put: { 345: before } }]))).toStartWith(`${before}/agent-package.yaml: `)
  })

  test.each<[string, Partial<RawEntry>]>([
    ['another owner', { put: { 108: '0001750\0' } }],
    ['rights to run', { put: { 100: '0000755\0' } }],
    ['a time', { put: { 136: '14000000000' } }],
    ['the name of an owner', { put: { 265: 'root' } }],
    ['something behind the end of the path', { put: { 60: 'x' } }],
    ['a wrong sum', { sum: 5 }],
    ['a size in another notation', { put: { 124: '\x80\0\0\0\0\0\0\0\0\0\0\x01' } }],
    ['a size below zero', { put: { 124: '-0000000001\0' } }],
    ['a size with spaces', { put: { 124: '          1\0' } }],
  ])('with %s in a header', async (_, change) => {
    expect(refusal(rawArchive([{ ...head, ...change }]))).toBe('agent-package.yaml: This archive is damaged, or another program has made it. Pack the folder again with this program.')
  })

  test('with a name that is empty or cannot be read, or one that takes its whole field', () => {
    const nameless = ': This archive has an entry without a name that can be read.'
    expect(refusal(rawArchive([{ path: '' }]))).toBe(nameless)
    expect(refusal(rawArchive([{ path: 'x', put: { 0: '\xff\xfe' } }]))).toBe(nameless)
    // there is no zero between the name and the rights that follow it, and they do not belong to it
    const long = `agents/${'a'.repeat(88)}.yaml`
    expect(long).toHaveLength(100)
    expect(refusal(rawArchive([{ path: long }]))).toStartWith(`${long}: An id has`)
    expect(refusal(zipped(new Uint8Array(1_024).fill(65)))).toBe(`${'A'.repeat(155)}/${'A'.repeat(100)}: This is no plain file. An archive of a package holds files only. Pack the folder again with this program.`)
    expect(tarOf([{ path: long, bytes: new Uint8Array(0) }]).length).toBe(1_536)
    // one byte more, and the folder stands in the field for the first part of a path
    expect(tarOf([{ path: `${long}l`, bytes: new Uint8Array(0) }]).length).toBe(1_536)
    // no place to divide it: a name alone is too long, or everything before it is
    for (const path of [`agents/${'a'.repeat(101)}`, `${'b/'.repeat(80)}${'a'.repeat(100)}`]) {
      const said = (() => { try { return tarOf([{ path, bytes: new Uint8Array(0) }]).length } catch (error) { return (error as Error).message } })()
      expect(said).toBe('This path is too long for an archive.')
    }
    expect(tarOf([{ path: `${'b'.repeat(155)}/${'a'.repeat(100)}`, bytes: new Uint8Array(0) }]).length).toBe(1_536)
  })

  test('with bytes in the gaps or behind the end', async () => {
    const tar = rawTar([{ path: 'models.yaml', content: 'x' }])
    const gap = tar.slice()
    gap[600] = 1
    const damaged = 'This archive is damaged, or another program has made it. Pack the folder again with this program.'
    expect(refusal(zipped(gap))).toBe(`models.yaml: ${damaged}`)
    expect(refusal(rawArchive([head], new Uint8Array(1_536)))).toBe(`: ${damaged}`)
    expect(refusal(rawArchive([head], join([new Uint8Array(1_024), bytesOf('hello')])))).toBe(`: ${damaged}`)
    expect(refusal(rawArchive([head], join([new Uint8Array(512), new Uint8Array(512).fill(1)])))).toBe(`: ${damaged}`)
  })

  test('with megabytes between the end of the content and the last eight bytes', () => {
    const archive = pack(small())
    const long = new Watched(join([archive.subarray(0, -8), new Uint8Array(50_000_000), archive.subarray(-8)]))
    expect(refusal(long)).toBe(': This file is no archive of a package, or a part of it is missing or damaged.')
    expect(long.pieces).toBeLessThan(10)
  })

  const none = ': This file is no archive of a package, or a part of it is missing or damaged.'

  test('with bytes behind the packed data that nobody has signed, few or many', () => {
    // the archive is read in pieces of 16 KB: its end lies before, on and behind the end of one
    const lengths = [1, ...Array.from({ length: 70 }, (_, at) => 15_700 + at * 11), 40_000]
    const archives = [pack(small()), pack(large()), ...lengths.map((length) => rawArchive([{ path: 'models.yaml', content: noise(length) }]))]
    for (const level of [0, 1, 9]) archives.push(zipped(rawTar([head]), { level }), zipped(rawTar([head]), { level, strategy: constants.Z_FIXED }))
    for (const archive of archives) {
      expect(unpackPackage(archive).ok).toBe(true)
      for (const more of [new Uint8Array(1), new Uint8Array([255]), new Uint8Array(100).fill(65), new Uint8Array(16 * 1024), archive]) {
        expect(refusal(join([archive.subarray(0, -8), more, archive.subarray(-8)]))).toBe(none)
      }
      expect(refusal(join([archive, archive]))).toBe(none)
      expect(refusal(join([archive, new Uint8Array(1)]))).toBe(none)
    }
  })

  /** An archive whose blocks are not packed and have `each` bytes: 5 more for the head of each one, so its length can be chosen. */
  const stored = (tar: Uint8Array, each: number) => {
    const blocks = Array.from({ length: Math.ceil(tar.length / each) }, (_, at) => tar.subarray(at * each, (at + 1) * each))
    const headOf = ({ length }: Uint8Array, isLast: boolean) => new Uint8Array([isLast ? 1 : 0, length & 0xff, length >> 8, ~length & 0xff, (~length >> 8) & 0xff])
    const plain = zipped(tar)
    return join([plain.subarray(0, 10), ...blocks.flatMap((block, at) => [headOf(block, at === blocks.length - 1), block]), plain.subarray(-8)])
  }

  test('with a byte too many or too few, where the packed data end exactly with a piece of 16 KB', () => {
    for (const pieces of [1, 2]) {
      const tar = rawTar([{ path: 'models.yaml', content: noise(pieces * 16_384 - 2_560 - 1_536) }])
      const archive = stored(tar, tar.length / 512)
      expect(archive.length - 18).toBe(pieces * 16_384)
      expect(unpackPackage(archive).ok).toBe(true)
      for (const wrong of [join([archive.subarray(0, -8), new Uint8Array(1), archive.subarray(-8)]), join([archive.subarray(0, -9), archive.subarray(-8)])]) expect(refusal(wrong)).toBe(none)
    }
  })

  test('but not for a block of the largest size, which gives nothing before its end', () => {
    expect(unpackPackage(stored(rawTar([{ path: 'models.yaml', content: noise(150_000) }]), 65_535)).ok).toBe(true)
  })

  test('with another head of gzip than ours: a time, a name, a comment or a system', () => {
    for (let byte = 0; byte < 10; byte++) {
      for (const bit of [1, 8, 16, 128]) {
        const archive = pack(small())
        archive[byte]! ^= bit
        // the first three say that it is gzip at all
        expect([byte, bit, refusal(archive)]).toEqual([byte, bit, byte < 3 ? none : ': This archive is damaged, or another program has made it. Pack the folder again with this program.'])
      }
    }
  })

  test('with a wrong sum at its end', () => {
    for (let back = 1; back <= 8; back++) {
      const archive = pack(small())
      archive[archive.length - back]! ^= 1
      expect(refusal(archive)).toBe(none)
    }
  })

  test('without its end, wherever it was cut', async () => {
    const archive = pack(small())
    for (let length = 0; length < archive.length; length++) expect(refusal(archive.subarray(0, length))).toMatch(/is missing|is no archive of a package/)
    const tar = gunzipSync(archive)
    for (const length of [0, 100, 512, 700, 1_024, tar.length - 1_024, tar.length - 512, tar.length - 1]) expect(refusal(zipped(tar.subarray(0, length)))).toMatch(/end of this archive is missing|archive is damaged/)
  })

  test('that is none', async () => {
    for (const bytes of [new Uint8Array(0), bytesOf('hello'), new Uint8Array(5_000), bytesOf('PK\u0003\u0004'), zipped(bytesOf('hello')), zipped(new Uint8Array(700).fill(65))]) expect(refusal(bytes)).toMatch(/^[^:]*: This |^: The end of this archive is missing/)
  })

  test('with a test report that no statement names', async () => {
    expect(refusal(rawArchive([{ path: REPORT_PATH }, head]))).toBe(`${REPORT_PATH}: This archive has a test report, but no statement that names it.`)
  })
})

/** gzip that unpacks to `megabytes` of zeros behind `start`, made without unpacking so much here. */
function bomb(start: Uint8Array, megabytes: number): Uint8Array {
  const part = (bytes: Uint8Array) => deflateRawSync(bytes, { finishFlush: constants.Z_FULL_FLUSH, level: 9 })
  const zeros = part(new Uint8Array(1024 * 1024))
  return join([new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3]), part(start), ...Array.from({ length: megabytes }, () => zeros)])
}

describe('the limits hold while an archive is unpacked', () => {
  // To unpack 100 GB takes minutes. Each of these ends after the first bytes.
  const gigabytes = 100
  const zeros = bomb(new Uint8Array(0), gigabytes * 1024)

  test.each<[string, Uint8Array, string]>([
    ['a file that says how large it is', rawTar([{ path: 'agent-package.yaml', size: 8_589_934_591, content: '' }], new Uint8Array(0)), 'agent-package.yaml: This file has 8589934591 bytes. At most 1048576 are possible.'],
    ['a statement that is too large', rawTar([{ path: STATEMENT_PATH, size: RELEASE_LIMITS.statementBytes + 1, content: '' }], new Uint8Array(0)), `${STATEMENT_PATH}: This file has 65537 bytes. At most 65536 are possible.`],
    ['zeros behind the end', rawTar([head]), ': This archive is damaged, or another program has made it. Pack the folder again with this program.'],
    ['files without an end', rawTar(Array.from({ length: PACKAGE_LIMITS.files + 1 }, (_, at) => ({ path: `policies/p-${String(at).padStart(5, '0')}.cedar`, content: '' })), new Uint8Array(0)), ': A package has at most 2000 files. This archive has more.'],
    ['many files of the largest size', rawTar(Array.from({ length: 21 }, (_, at) => ({ path: `policies/p-${at + 10}.cedar`, content: new Uint8Array(at < 20 ? PACKAGE_LIMITS.fileBytes : 0), size: at < 20 ? PACKAGE_LIMITS.fileBytes : 1 })), new Uint8Array(0)), ': A package has at most 20971520 bytes (20 MB). This archive has more.'],
  ])(`${gigabytes} GB behind %s`, async (_, start, message) => {
    const archive = new Watched(join([bomb(start, 0), zeros.subarray(10)]))
    expect(refusal(archive)).toBe(message)
    // Of more than six thousand pieces
    expect(archive.pieces).toBeLessThan(40)
  })
})
