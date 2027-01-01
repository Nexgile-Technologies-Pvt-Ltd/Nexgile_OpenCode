import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { large, rawTar, small, type RawEntry } from '../../release/__tests__/helpers.ts'
import { bytesOf, textOf } from '../../release/bytes.ts'
import { packPackage } from '../../release/index.ts'
import { PACKAGE_LIMITS } from '../../schema/index.ts'
import { MOST_FILE_BYTES, packAsFile, PACKAGE_FILE_KINDS, takeIn, type TakenIn, type TakenPackage } from '../index.ts'
import { rawZip, type RawZipEntry } from './raw-zip.ts'

const FIXTURES = join(import.meta.dir, '../../../fixtures/v1')
const folderOf = (name: string): Map<string, Uint8Array> =>
  new Map(readdirSync(join(FIXTURES, name), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => {
    const path = join(entry.parentPath, entry.name)
    return [path.slice(join(FIXTURES, name).length + 1).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))]
  }))
const texts = (files: ReadonlyMap<string, Uint8Array>) => Object.fromEntries([...files].map(([path, bytes]) => [path, textOf(bytes)]).sort())
const entriesOf = (files: ReadonlyMap<string, Uint8Array>, folder = ''): Array<{ name: string; content: Uint8Array }> => [...files].map(([path, content]) => ({ name: `${folder}${path}`, content }))
const tarred = (files: ReadonlyMap<string, Uint8Array>, folder = '', more: RawEntry[] = []) => rawTar([...entriesOf(files, folder).map(({ name, content }) => ({ path: name, content })), ...more])

function taken(result: TakenIn): TakenPackage {
  if (!result.ok || result.kind !== 'package') throw new Error(JSON.stringify(result))
  return result
}

describe('out and in again', () => {
  for (const kind of PACKAGE_FILE_KINDS) {
    test.each(['smallest', 'refund', 'complaints', 'credit', 'everything', 'notes'])(`%s as ${kind}: the same files, byte for byte`, (name) => {
      const files = folderOf(name)
      const packed = packAsFile(files, kind)
      if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
      const back = taken(takeIn(`${name}.${kind}`, packed.file))
      expect(texts(back.files)).toEqual(texts(files))
      expect(back).toMatchObject({ folder: '', renamed: [], left: [], hidden: 0, wasRelease: false })
      expect(packAsFile(new Map([...files].reverse()), kind)).toEqual(packed)
    })

    test(`${PACKAGE_LIMITS.files} files as ${kind} in under two seconds each way`, () => {
      const files = small()
      for (let at = files.size; at < PACKAGE_LIMITS.files; at++) files.set(at < 1000 ? `tests/t-${at}.yaml` : at < 1500 ? `policies/p-${at}.cedar` : `documents/d-${at}.md`, bytesOf(at < 1000 ? `id: t-${at}\ntitle: ${'word '.repeat(1000)}\n` : `---\ntitle: One\n---\n${'words and more '.repeat(600)}`))
      const start = performance.now()
      const packed = packAsFile(files, kind)
      const out = performance.now()
      if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
      const back = taken(takeIn('large', packed.file))
      const end = performance.now()
      console.log(`[take-in] ${files.size} files as ${kind}: out ${Math.round(out - start)} ms, in ${Math.round(end - out)} ms, ${packed.file.length} bytes`)
      expect(back.files.size).toBe(PACKAGE_LIMITS.files)
      expect(out - start).toBeLessThan(2_000)
      expect(end - out).toBeLessThan(2_000)
    })
  }

  test('too many files or bytes are not packed', () => {
    const files = small()
    for (let at = 0; at < PACKAGE_LIMITS.files; at++) files.set(`tests/t-${at}.yaml`, bytesOf('id: t'))
    expect(packAsFile(files, 'zip')).toMatchObject({ ok: false, problems: [{ code: 'too_large' }] })
  })

  test('a release goes in without its signature', () => {
    const packed = packPackage(small(), { statement: bytesOf('{}') })
    if (!packed.ok) throw new Error('not packed')
    expect(taken(takeIn('refund.tar.gz', packed.archive))).toMatchObject({ wasRelease: true, hidden: 1, left: [] })
  })
})

describe('archives of other programs', () => {
  const files = small()
  const MAC: RawZipEntry[] = [
    { name: 'Refund/', content: '', way: 0, madeBy: 3, rights: 0o040755 },
    ...entriesOf(files, 'Refund/').map((entry) => ({ ...entry, madeBy: 3, rights: 0o100644, later: true })),
    { name: 'Refund/.DS_Store', content: 'Bud1', madeBy: 3, rights: 0o100644, later: true },
    { name: '__MACOSX/Refund/._agent-package.yaml', content: 'com.apple', madeBy: 3, rights: 0o100644, later: true },
  ]

  test('a zip of macOS: a folder around, sizes behind the data, and files of its own', () => {
    const found = taken(takeIn('Refund.zip', rawZip(MAC)))
    expect(texts(found.files)).toEqual(texts(files))
    expect(found).toMatchObject({ folder: 'Refund', hidden: 2, left: [], renamed: [] })
  })

  test('a zip of Windows: "\\" between the folders, and files of its own', () => {
    const windows = rawZip([...entriesOf(files, 'Neuer Ordner (2)/').map(({ name, content }) => ({ name: name.replaceAll('/', '\\'), content })), { name: 'Neuer Ordner (2)\\desktop.ini' }, { name: 'Neuer Ordner (2)\\Thumbs.db' }])
    expect(taken(takeIn('Refund.ZIP', windows))).toMatchObject({ folder: 'Neuer Ordner (2)', hidden: 2, left: [] })
    expect(texts(taken(takeIn('Refund.ZIP', windows)).files)).toEqual(texts(files))
  })

  test('names in other spelling: capital letters, .yml, a letter in two parts, and letters of a country', () => {
    const [head, agent] = [files.get('agent-package.yaml')!, files.get('agents/reader.yaml')!]
    const found = taken(takeIn('x.zip', rawZip([
      { name: 'Größe/Agent-Package.YML', content: head },
      { name: 'Gro\u0308ße/Agents/Reader.yaml'.replace('Gro\u0308ße', 'Größe'), content: agent },
      { name: Uint8Array.from([0x47, 0x72, 0xf6, 0xdf, 0x65, 0x2f, 0xfc, 0x62, 0x65, 0x72, 0x2e, 0x74, 0x78, 0x74]) },
    ])))
    expect([...found.files.keys()]).toEqual(['agent-package.yaml', 'agents/reader.yaml'])
    expect(found.renamed).toEqual([{ from: 'Agent-Package.YML', to: 'agent-package.yaml' }, { from: 'Agents/Reader.yaml', to: 'agents/reader.yaml' }])
    expect(found.left).toMatchObject([{ path: 'über.txt', why: 'no_part' }])
    // macOS writes "ö" as "o" and two points
    const apart = taken(takeIn('x.zip', rawZip(entriesOf(files, 'Gro\u0308ße/'))))
    expect(apart.folder).toBe('Größe')
  })

  test('a project that has no head yet, also in a folder; with one file that is not of a package it is none', () => {
    const files = new Map([['agents/a.yaml', bytesOf('id: a\n')], ['notes/ask.yaml', bytesOf('id: ask\n')]])
    const packed = packAsFile(files, 'zip')
    if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
    expect(texts(taken(takeIn('a.zip', packed.file)).files)).toEqual(texts(files))
    expect(taken(takeIn('a.zip', rawZip(entriesOf(files, 'draft/'))))).toMatchObject({ folder: 'draft', left: [], files })
    expect(takeIn('a.zip', rawZip([...entriesOf(files), { name: 'photos/a.jpg', content: bytesOf('x') }]))).toEqual({ ok: false, why: 'no_package' })
  })

  test('two spellings of one file are told', () => {
    expect(takeIn('x.zip', rawZip([...entriesOf(files), { name: 'Models.yaml', content: 'models: {}' }]))).toMatchObject({ ok: false, why: 'files', problems: [{ file: 'Models.yaml', message: expect.stringContaining('"models.yaml" is there as well') }] })
    expect(takeIn('x.zip', rawZip([...entriesOf(files), { name: 'models.yaml', content: 'models: {}' }]))).toMatchObject({ ok: false, why: 'files', problems: [{ file: 'models.yaml', message: 'This file is in the archive twice.' }] })
  })

  test('a remark behind the end, words before the beginning, and an empty file', () => {
    expect(taken(takeIn('x.zip', rawZip(entriesOf(files), { remark: 'PK\u0005\u0006 made by hand' }))).files.size).toBe(3)
    const withEmpty = taken(takeIn('x.zip', rawZip([...entriesOf(files), { name: 'policies/none.cedar', content: '' }])))
    expect(withEmpty.files.get('policies/none.cedar')).toEqual(new Uint8Array(0))
  })

  test('a tar file with and without gzip, with "./", folders, and the headers of pax', () => {
    const pax = (fields: Record<string, string>) => Object.entries(fields).map(([name, value]) => {
      const rest = ` ${name}=${value}\n`
      let length = Buffer.byteLength(rest) + 1
      while (String(length).length + Buffer.byteLength(rest) !== length) length = String(length).length + Buffer.byteLength(rest)
      return `${length}${rest}`
    }).join('')
    const entries: RawEntry[] = [
      { path: 'pax_global_header', kind: 'g', content: pax({ comment: '0123456789abcdef' }) },
      { path: './', kind: '5', content: '' },
      ...entriesOf(files, './').flatMap(({ name, content }): RawEntry[] => [{ path: './PaxHeader/x', kind: 'x', content: pax({ mtime: '1798761600.5', path: name }) }, { path: name.slice(0, 20), content }]),
      { path: './._agent-package.yaml', content: 'com.apple' },
      { path: '././@LongLink', kind: 'L', content: `notes-of-ours/${'long-name/'.repeat(14)}readme.txt\0` },
      { path: 'notes-of-ours/long' },
    ]
    for (const file of [rawTar(entries), new Uint8Array(gzipSync(rawTar(entries)))]) {
      const found = taken(takeIn('x.tgz', file))
      expect(texts(found.files)).toEqual(texts(files))
      expect(found).toMatchObject({ folder: '', hidden: 1, left: [{ path: `notes-of-ours/${'long-name/'.repeat(14)}readme.txt`, why: 'no_part' }] })
    }
  })

  test('gzip with the name of the file in its head, as `gzip package.tar` writes it', () => {
    const plain = gzipSync(tarred(files))
    const named = Buffer.concat([plain.subarray(0, 3), Buffer.from([plain[3]! | 8]), plain.subarray(4, 10), Buffer.from('package.tar\0'), plain.subarray(10)])
    expect(taken(takeIn('x.tar.gz', new Uint8Array(named))).files.size).toBe(3)
  })

  test('what is no part of a package stays out, with its reason, and is never unpacked', () => {
    const found = taken(takeIn('x.zip', rawZip([
      ...entriesOf(files, 'p/'), { name: 'p/README.md' }, { name: 'p/agents/notes.txt' }, { name: 'p/documents/handbook.docx', way: 99 }, { name: 'p/node_modules/a/index.js', sum: 1 },
      { name: 'p/agents/other.yaml', madeBy: 3, rights: 0o120777, content: '/etc/passwd' }, { name: 'invoice.pdf' }, { name: 'p/.git/config' },
    ])))
    expect(found.left.map(({ path, why }) => [path, why])).toEqual([['README.md', 'no_part'], ['agents/notes.txt', 'no_part'], ['documents/handbook.docx', 'no_part'], ['node_modules/a/index.js', 'no_part'], ['agents/other.yaml', 'link'], ['invoice.pdf', 'outside']])
    expect(found.left[1]!.message).toBe('Files in agents/ are called "agents/<id>.yaml".')
    expect(found).toMatchObject({ folder: 'p', hidden: 1 })
    expect([...found.files.keys()].sort()).toEqual([...files.keys()].sort())
  })
})

describe('what is refused before anything is stored', () => {
  const files = small()
  const zip = (more: RawZipEntry[]) => takeIn('x.zip', rawZip([...entriesOf(files), ...more]))

  test('files that nobody can read, all of them with their places and their names in the archive', () => {
    const result = takeIn('x.zip', rawZip([
      ...entriesOf(files, 'p/').filter(({ name }) => !name.endsWith('models.yaml')), { name: 'p/models.yml', content: 'models:\n  main: {\n' }, { name: 'p/agents/Größe.yaml', content: 'id: x' }, { name: 'p/tests/one.yaml', content: Uint8Array.from([0xff, 0xfe, 0xfd]) },
    ]))
    if (result.ok || result.why !== 'files') throw new Error(JSON.stringify(result))
    expect(result.problems.map(({ file }) => file).sort()).toEqual(['agents/Größe.yaml', 'models.yml', 'tests/one.yaml'])
    expect(result.problems.find(({ file }) => file === 'models.yml')).toMatchObject({ line: expect.any(Number), column: expect.any(Number) })
  })

  test.each(['../agents/x.yaml', 'agents/../../x.yaml', '/etc/passwd', 'C:/x.yaml', '..\\x.yaml'])('a name that leads out of the folder: %s', (name) => {
    expect(zip([{ name }])).toMatchObject({ ok: false, why: 'files', problems: [{ file: name.replaceAll('\\', '/') }] })
    expect(takeIn('x.tar', tarred(files, '', [{ path: name.replaceAll('\\', '/') }]))).toMatchObject({ ok: false, why: 'files' })
  })

  test('a zip bomb: more comes out than it says, or it says too much', () => {
    const zeros = new Uint8Array(30 * 1024 * 1024)
    expect(zip([{ name: 'agents/a.yaml', content: zeros, size: 1000 }])).toEqual({ ok: false, why: 'too_much' })
    expect(zip([{ name: 'agents/a.yaml', content: zeros }])).toMatchObject({ ok: false, why: 'files', problems: [{ code: 'too_large' }] })
    const many = Array.from({ length: 40 }, (_, nth) => ({ name: `agents/a-${nth}.yaml`, content: zeros.subarray(0, PACKAGE_LIMITS.fileBytes) }))
    expect(zip(many)).toMatchObject({ ok: false, why: 'files', problems: [{ file: '', code: 'too_large' }] })
    const start = performance.now()
    expect(takeIn('x.tar.gz', new Uint8Array(gzipSync(Buffer.alloc(300 * 1024 * 1024))))).toMatchObject({ ok: false })
    expect(performance.now() - start).toBeLessThan(5_000)
  })

  test('a file is larger than one of a package may be, and exactly as large', () => {
    const line = `id: a\ntitle: "${'x'.repeat(PACKAGE_LIMITS.fileBytes - 16)}"\n`
    expect(line.length).toBe(PACKAGE_LIMITS.fileBytes)
    expect(taken(zip([{ name: 'agents/a.yaml', content: line }])).files.get('agents/a.yaml')!.length).toBe(PACKAGE_LIMITS.fileBytes)
    expect(zip([{ name: 'agents/a.yaml', content: `${line} ` }])).toMatchObject({ ok: false, why: 'files', problems: [{ file: 'agents/a.yaml', code: 'too_large' }] })
  })

  test('damaged, locked, packed in another way, too many, empty, and too large', () => {
    const whole = rawZip(entriesOf(files))
    expect(takeIn('x.zip', whole.subarray(0, whole.length - 30))).toEqual({ ok: false, why: 'damaged' })
    expect(zip([{ name: 'agents/a.yaml', sum: 5 }])).toEqual({ ok: false, why: 'damaged' })
    expect(zip([{ name: 'agents/a.yaml', flags: 1 }])).toEqual({ ok: false, why: 'locked' })
    expect(zip([{ name: 'agents/a.yaml', way: 14 }])).toEqual({ ok: false, why: 'other_way' })
    expect(takeIn('x.zip', rawZip(entriesOf(files), { count: 65_535 }))).toEqual({ ok: false, why: 'too_many' })
    expect(takeIn('x.zip', rawZip(entriesOf(files), { count: 9 }))).toEqual({ ok: false, why: 'damaged' })
    expect(takeIn('x.zip', rawZip([]))).toEqual({ ok: false, why: 'empty' })
    expect(takeIn('x.zip', new Uint8Array(0))).toEqual({ ok: false, why: 'empty' })
    expect(takeIn('x.zip', new Uint8Array(MOST_FILE_BYTES + 1))).toEqual({ ok: false, why: 'too_large' })
    const tar = new Uint8Array(gzipSync(tarred(files)))
    expect(takeIn('x.tar.gz', tar.subarray(0, tar.length - 40))).toEqual({ ok: false, why: 'damaged' })
    const flipped = tar.slice()
    flipped[flipped.length - 6]! ^= 1
    expect(takeIn('x.tar.gz', flipped)).toEqual({ ok: false, why: 'damaged' })
    expect(takeIn('x.tar', tarred(files, '', [{ path: 'agents/a.yaml', sum: 1 }]))).toEqual({ ok: false, why: 'damaged' })
  })

  test('a damaged byte anywhere is found, and never ends in anything but an answer', () => {
    for (const whole of [rawZip(entriesOf(files)), new Uint8Array(gzipSync(tarred(files)))]) {
      for (let at = 0; at < whole.length; at += 3) {
        const broken = whole.slice()
        broken[at]! ^= 0x41
        const result = takeIn('x', broken)
        if (result.ok && result.kind === 'package') for (const [path, bytes] of result.files) expect([path, textOf(bytes)]).toEqual([path, textOf(files.get(path)!)])
      }
    }
  })

  test('no package, two packages, and a drawing in an archive', () => {
    expect(takeIn('x.zip', rawZip([{ name: 'a.txt' }]))).toEqual({ ok: false, why: 'no_package' })
    expect(takeIn('x.zip', rawZip([{ name: 'a/order.bpmn' }]))).toEqual({ ok: false, why: 'no_package', inside: 'a/order.bpmn' })
    expect(takeIn('x.zip', rawZip([...entriesOf(files, 'one/'), ...entriesOf(files, 'two/')]))).toEqual({ ok: false, why: 'several', folders: ['one', 'two'] })
    // One that stands deeper is another matter
    expect(taken(takeIn('x.zip', rawZip([...entriesOf(files), ...entriesOf(files, 'examples/one/')]))).left.length).toBe(3)
    expect(taken(takeIn('x.tar', tarred(large(), 'deep/er/')))).toMatchObject({ folder: 'deep/er' })
  })
})

describe('files that are no archive', () => {
  const BPMN = '<?xml version="1.0"?>\n<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"/>'
  const DMN = '<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/"/>'
  test('drawings and tables of other programs are known by what they say', () => {
    expect(takeIn('order.xml', bytesOf(BPMN))).toMatchObject({ ok: true, kind: 'bpmn' })
    expect(takeIn('limits.bpmn', bytesOf(DMN))).toMatchObject({ ok: true, kind: 'dmn' })
    expect(takeIn('order.bpmn', new Uint8Array(Buffer.from(`\ufeff${BPMN}`, 'utf16le')))).toMatchObject({ ok: true, kind: 'bpmn' })
  })
  test.each([
    ['flow.json', '{"nodes":[]}', 'json'], ['agent.yaml', 'id: a', 'yaml'], ['agent.py', 'x = 1', 'code'], ['order.xml', '<?xml version="1.0"?><order/>', 'xml'], ['read.md', '# Read', 'text'], ['page.htm', '<!DOCTYPE html><html>', 'text'],
    ['handbook.pdf', '%PDF-1.7', 'pdf'], ['drawing.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>', 'picture'], ['x.7z', '7z\u00bc\u00af', 'archive'], ['x.rar', 'Rar!', 'archive'], ['drawing.vsdx', 'x', 'office'], ['thing', 'x', 'unknown'],
  ])('%s', (name, content, what) => {
    expect(takeIn(name, bytesOf(content))).toEqual({ ok: false, why: 'other', what: what as 'json' })
  })
  test('a document of an office program is a zip file too', () => {
    expect(takeIn('letter.docx', rawZip([{ name: '[Content_Types].xml' }, { name: 'word/document.xml' }]))).toEqual({ ok: false, why: 'other', what: 'office' })
  })
})
