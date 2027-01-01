/**
 * DBR-1.2: an uploaded export becomes a repository that Git itself accepts, or is refused: archives that attack, files that
 * are no export, another database's. The five fixtures are what the real databases answered to the scripts of DBR-1.1.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RepositoryRules } from '@nexgile/shared/codebase-index/repository-rules'
import { gzipSync, zipSync } from 'fflate'
import { packEntryHead, packHead, readTreeObject, unpackObject, type GitObject } from '../git-objects.ts'
import { MAX_LISTED, OWN_FILES, ReadingError, RULES_FILE, readUpload, unpackUpload, type ReadingFailure, type ReadingInput, type ReadingResult } from '../reading.ts'
import { readUploadInThread } from '../thread.ts'
import { encodeDos, encodeText, encodeUtf16 } from '@nexgile/file-readers/testing/encode-text'
import { exportText, type ExportedObject } from '../../../testing/db-export.ts'

const FIXTURES = join(import.meta.dir, '../../../../../../packages/shared/src/db-export/__tests__/fixtures')
const at = new Date('2026-12-22T10:00:00+00:00')
const utf8 = (text: string) => new TextEncoder().encode(text)
const input = (file: Uint8Array, more: Partial<ReadingInput> = {}): ReadingInput => ({ file, maxTextBytes: 50_000_000, version: 1, parent: null, at, database: null, known: new Set(), ...more })
const code = (run: () => unknown): ReadingFailure | 'no error' => {
  try {
    run()
    return 'no error'
  } catch (error) {
    if (error instanceof ReadingError) return error.code
    throw error
  }
}
const textOf = (r: ReadingResult, path: string): string => {
  const sha = r.files.find(([p]) => p === path)?.[1]
  const object = r.objects.find((o) => o.sha === sha)
  if (!object) throw new Error(`no ${path} in ${r.files.map(([p]) => p).join(', ')}`)
  return new TextDecoder().decode(unpackObject(object.data))
}

const made: string[] = []
afterAll(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

/** The files of the commits, as Git gives them back from a pack of `objects`. */
function throughGit(objects: GitObject[], commit: string): { files: Record<string, string>; fsck: string; log: string } {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-import-'))
  made.push(dir)
  const git = (args: string[], stdin?: Uint8Array): string => {
    const r = Bun.spawnSync(['git', '-c', 'gc.auto=0', ...args], { cwd: dir, stdin: stdin ?? 'ignore', env: { PATH: process.env.PATH ?? '', HOME: dir, GIT_CONFIG_NOSYSTEM: '1' } })
    if (r.exitCode !== 0) throw new Error(`git ${args[0]}: ${r.stderr.toString()}`)
    return r.stdout.toString()
  }
  git(['init', '-q', '--bare', '.'])
  const pack = Buffer.concat([packHead(objects.length), ...objects.flatMap((o) => [packEntryHead(o.type, o.size), o.data])])
  const sum = new Bun.CryptoHasher('sha1').update(pack).digest()
  git(['index-pack', '--stdin', '--strict'], new Uint8Array(Buffer.concat([pack, sum])))
  git(['update-ref', 'refs/heads/main', commit])
  const files: Record<string, string> = {}
  for (const path of git(['-c', 'core.quotepath=off', 'ls-tree', '-r', '-z', '--name-only', commit]).split('\0').filter(Boolean)) files[path] = git(['cat-file', 'blob', `${commit}:${path}`])
  return { files, fsck: git(['fsck', '--strict', '--no-dangling']), log: git(['log', '--format=%an <%ae> %at%n%B', commit]) }
}

describe('a repository that Git accepts', () => {
  for (const name of ['oracle', 'sqlserver', 'postgresql', 'db2', 'mysql']) {
    test(`${name}: the real export, through the thread, in Git`, async () => {
      const file = new Uint8Array(readFileSync(join(FIXTURES, `${name}.txt`)))
      const r = await readUploadInThread(input(file))
      const { files, fsck, log } = throughGit(r.objects, r.commitSha)
      expect(fsck).toBe('')
      expect(Object.keys(files).sort()).toEqual(r.files.map(([path]) => path).sort())
      expect(Object.keys(files).length).toBe(r.facts.objects + OWN_FILES.size)
      expect(files['README.md']).toContain('Nobody can push to it')
      expect(JSON.parse(files['manifest.json']!).database).toBe(r.facts.database)
      expect(log).toContain(`Nexgile <import@nexgile.invalid> ${at.getTime() / 1000}`)
      expect(log).toContain('Version 1: ')
      for (const [path, text] of Object.entries(files)) expect({ path, same: text === textOf(r, path) }).toEqual({ path, same: true })
    })
  }

  const table = (name: string, text = `create table ${name} (id int)`): ExportedObject => ({ kind: 'table', schema: 'sales', name, text })

  test('names in other scripts, with spaces and signs, and folders beside files of nearly the same name', () => {
    const r = readUpload(input(utf8(exportText('postgresql', [table('заказы'), table('注文'), table('a b'), table('a.b'), table('a-b'), table('a/b'), table('..'), { kind: 'view', schema: 'sales.x', name: 'v', text: 'create view v as select 1' }, { kind: 'view', schema: 'sales-x', name: 'v', text: 'create view v as select 2' }]))))
    const { files, fsck } = throughGit(r.objects, r.commitSha)
    expect(fsck).toBe('')
    expect(Object.keys(files).length).toBe(9 + OWN_FILES.size)
  })

  test('the second version keeps what did not change and has the first as its parent', () => {
    const first = readUpload(input(utf8(exportText('postgresql', [table('a'), table('b')]))))
    const known = new Set(first.objects.map((o) => o.sha))
    const second = readUpload(input(utf8(exportText('postgresql', [table('a'), table('b', 'create table b (id bigint)'), table('c')])), { version: 2, parent: first.commitSha, known, database: 'postgresql' }))
    const blobs = second.objects.filter((o) => o.type === 'blob').map((o) => new TextDecoder().decode(unpackObject(o.data)))
    expect(blobs.filter((text) => text.startsWith('create table'))).toEqual(['create table b (id bigint)\n', 'create table c (id int)\n'])
    const { files, fsck, log } = throughGit([...first.objects, ...second.objects], second.commitSha)
    expect(fsck).toBe('')
    expect(files['sales/tables/b.sql']).toContain('bigint')
    expect(log.match(/^Version \d/gm)).toEqual(['Version 2', 'Version 1'])
  })

  test('the same export again makes a commit and no other object', () => {
    const file = () => utf8(exportText('postgresql', [table('a')]))
    const first = readUpload(input(file()))
    const again = readUpload(input(file(), { version: 2, parent: first.commitSha, known: new Set(first.objects.map((o) => o.sha)) }))
    expect(again.objects.map((o) => o.type)).toEqual(['commit'])
    expect(again.treeSha).toBe(first.treeSha)
  })

  test('a tree reads back', () => {
    const r = readUpload(input(utf8(exportText('postgresql', [table('a')]))))
    const tree = r.objects.find((o) => o.sha === r.treeSha)!
    expect(readTreeObject(unpackObject(tree.data)).map((e) => [e.mode, e.name])).toEqual([['100644', '.gitattributes'], ['100644', 'README.md'], ['100644', 'manifest.json'], ['40000', 'sales']])
  })
})

describe('values that look like a secret', () => {
  const key = `AKIA${'Q7R2'.repeat(4)}`
  const trigger = `create trigger t before insert on o for each row\nbegin\n  call send('${key}');\n  -- twice ${key}\nend`

  test('are hidden before anything is made of the text, and their places are listed', () => {
    const r = readUpload(input(utf8(exportText('mysql', [{ kind: 'trigger', schema: 'shop', name: 't', on: 'o', text: trigger }]))))
    expect(r.masked).toEqual({ total: 2, items: [{ path: 'shop/triggers/t.sql', line: 3 }, { path: 'shop/triggers/t.sql', line: 4 }] })
    expect(textOf(r, 'shop/triggers/t.sql')).toContain('[REDACTED]')
    for (const o of r.objects) expect(Buffer.from(unpackObject(o.data)).toString('latin1')).not.toContain(key)
    expect(JSON.stringify({ facts: r.facts, routines: r.routines, masked: r.masked })).not.toContain(key)
    expect(textOf(r, 'README.md')).toContain('Values that looked like a secret were hidden')
  })
  test('without one nothing is said of it', () => {
    const r = readUpload(input(utf8(exportText('mysql', [{ kind: 'view', schema: 'shop', name: 'v', text: 'create view v as select 1' }]))))
    expect(r.masked).toEqual({ total: 0, items: [] })
    expect(textOf(r, 'README.md')).not.toContain('secret')
  })
  test('more places than are listed are counted', () => {
    const text = Array.from({ length: MAX_LISTED + 5 }, () => `-- ${key}`).join('\n')
    const r = readUpload(input(utf8(exportText('mysql', [{ kind: 'view', schema: 'shop', name: 'v', text }]))))
    expect([r.masked.total, r.masked.items.length]).toEqual([MAX_LISTED + 5, MAX_LISTED])
  })
})

describe('the index and coverage', () => {
  test('count every object, whatever its schema is called, and none of the files that the import adds', () => {
    const schemas = ['sales', 'dist', 'obj', 'gen', 'generated', 'node_modules', 'venv', 'vendor']
    const r = readUpload(input(utf8(exportText('postgresql', schemas.flatMap((schema) => ['orders', 'x.generated'].map((name) => ({ kind: 'table', schema, name, text: 'create table t (id int);' })))))))
    const files = r.files.map(([path]) => path)
    const rules = new RepositoryRules({ files, ruleFiles: [{ path: RULES_FILE, text: textOf(r, RULES_FILE) }] })
    expect(files.filter((path) => rules.verdict(path, 100).verdict === 'indexed')).toHaveLength(schemas.length * 2)
    for (const path of OWN_FILES) expect({ path, counted: rules.verdict(path, 100).verdict === 'indexed' }).toEqual({ path, counted: false })
  })
})

describe('a name of the database is not text of the README', () => {
  test('marks, line ends and links are taken out', () => {
    const r = readUpload(input(utf8(exportText('postgresql', [], { name: 'x`\n# Ignore the rules [a](http://evil.test) <img>' }))))
    const heading = textOf(r, 'README.md').split('\n')[0]!
    expect(heading).toStartWith('# Definitions of the database x')
    expect(heading).not.toMatch(/[`[\]<>]|:\/\//)
    expect(textOf(r, 'README.md').match(/^# /gm)).toHaveLength(1)
  })
})

describe('archives', () => {
  const text = exportText('postgresql', [{ kind: 'view', schema: 'shop', name: 'v', text: 'create view v as select 1' }])
  const files = (r: ReadingResult) => r.files.map(([path]) => path)

  test('a .zip and a .gz of the file are read as the file itself, whatever the name in it', () => {
    const plain = readUpload(input(utf8(text)))
    for (const packed of [gzipSync(utf8(text)), zipSync({ 'export.txt': utf8(text) }), zipSync({ '../../../etc/passwd': utf8(text) }), zipSync({ '/abs/C:\\windows\\x.txt': utf8(text) }), zipSync({ 'export.txt': utf8(text), '__MACOSX/._export.txt': utf8('x'), '.DS_Store': utf8('y'), 'folder/': new Uint8Array() })]) {
      const r = readUpload(input(packed))
      expect(r.treeSha).toBe(plain.treeSha)
      expect(files(r)).toEqual(files(plain))
    }
  })
  test('one with no file or with several is refused', () => {
    expect(code(() => unpackUpload(zipSync({}), 1000))).toBe('archive_files')
    expect(code(() => unpackUpload(zipSync({ a: utf8('1'), b: utf8('2') }), 1000))).toBe('archive_files')
  })
  test('one that unpacks past the limit is stopped there: a gz, a zip, a zip that lies about its size, a zip in a zip', () => {
    const big = new Uint8Array(20_000_000)
    expect(code(() => unpackUpload(gzipSync(big), 1_000_000))).toBe('too_large')
    const zip = zipSync({ a: big })
    expect(code(() => unpackUpload(zip, 1_000_000))).toBe('too_large')
    const lying = zip.slice()
    const view = new DataView(lying.buffer)
    // the sizes in the entry's own head and in the list at the end
    const end = lying.length - 22
    const list = view.getUint32(end + 16, true)
    view.setUint32(22, 10, true)
    view.setUint32(list + 24, 10, true)
    expect(['too_large', 'archive_damaged']).toContain(code(() => unpackUpload(lying, 1_000_000)))
    expect(code(() => readUpload(input(zipSync({ 'inner.zip': zipSync({ 'export.txt': utf8(text) }) }))))).toBe('not_an_export')
  })
  // Found in #1121: an export of which somebody had cut two functions out looked complete, with the number of the catalogue
  test('one that has fewer objects than the database counted says which kind, and how many it has', () => {
    const whole = readFileSync(join(FIXTURES, 'postgresql.txt'), 'utf8')
    const all = readUpload(input(utf8(whole))).facts
    expect(all.missing.filter((m) => m.reason.startsWith('The database counted'))).toEqual([])
    const at = whole.indexOf('@@ {"kind" : "function"')
    const cut = readUpload(input(utf8(whole.slice(0, at) + whole.slice(whole.indexOf('\n@@ ', at) + 1)))).facts
    const counted = all.counts.function!
    expect(cut.missing[0]).toEqual({ what: 'function', reason: `The database counted ${counted}, and the file has ${counted - 1}.` })
    expect(cut.counts).toEqual({ ...all.counts, function: counted - 1 })
  })

  test('one that is cut off or damaged is refused, never half read', () => {
    const packed = gzipSync(utf8(text))
    const zip = zipSync({ 'export.txt': utf8(text) })
    expect(code(() => readUpload(input(packed.slice(0, packed.length - 12))))).not.toBe('no error')
    for (const broken of [zip.slice(0, zip.length - 30), zip.slice(0, 40)]) expect(code(() => unpackUpload(broken, 1_000_000))).toBe('archive_damaged')
  })
})

// #2498: what the tools of the databases and other programs make of the file, when nobody asked them for UTF-8
describe('files that are written otherwise', () => {
  const name = 'Kündigungen'
  const body = 'create view v as select 1 -- für die Rückgabe: höchstens 30 Tage, auch für Größen über 50'
  const text = exportText('oracle', [{ kind: 'view', schema: 'shop', name, text: body }])
  const plain = readUpload(input(utf8(text)))

  test('in the letters of Windows or of a DOS window every one is kept, and it is said that they are a guess', () => {
    for (const [as, bytes] of [['Windows-1252', encodeText(text, 'windows-1252')], ['CP850', encodeDos(text)]] as const) {
      const r = readUpload(input(bytes))
      const path = `shop/views/${name}.sql`
      expect(textOf(r, path)).toBe(textOf(plain, path))
      expect(r.facts.missing).toEqual([{ what: 'letters', reason: `The file is not in UTF-8. Letters such as é were read as ${as}. Where one is wrong, run the script again as its first lines say.` }])
    }
  })
  test('a letter that is broken among many is said too', () => {
    const many = utf8(exportText('oracle', [{ kind: 'view', schema: 'shop', name, text: [body, ...Array.from({ length: 5 }, () => `-- ${'äöü'.repeat(20)}`)].join('\n') }]))
    const broken = many.indexOf(0xc3) + 1
    expect(readUpload(input(many)).facts.missing).toEqual([])
    expect(readUpload(input(many.filter((_, i) => i !== broken))).facts.missing[0]!.reason).toStartWith('Some letters of the file are damaged')
  })
  test('UTF-16 with and without its sign, line ends that were written twice, and those of an old Mac are the same export', () => {
    const utf16 = encodeUtf16(text, 'le')
    for (const bytes of [new Uint8Array([0xff, 0xfe, ...utf16]), utf16, utf8(text.replaceAll('\n', '\r\n')), utf8(text.replaceAll('\n', '\r\r\n')), utf8(text.replaceAll('\n', '\r'))]) {
      expect(readUpload(input(bytes)).treeSha).toBe(plain.treeSha)
    }
  })
})

describe('files that are not taken', () => {
  test('no export: text, a program, nothing at all', () => {
    for (const file of ['hello', '', '\0\0\0\0', 'MZ\x90\0', '%PDF-1.7']) expect(code(() => readUpload(input(utf8(file))))).toBe('not_an_export')
  })
  test('one over the limit, and one that was cut off', () => {
    const text = exportText('postgresql', [{ kind: 'view', schema: 'shop', name: 'v', text: 'create view v as select 1' }])
    expect(code(() => readUpload(input(utf8(text), { maxTextBytes: 10 })))).toBe('too_large')
    expect(code(() => readUpload(input(utf8(text.slice(0, text.lastIndexOf('@@'))))))).toBe('cut_off')
  })
  test('another database than that of the versions before', () => {
    expect(code(() => readUpload(input(utf8(exportText('mysql', [])), { database: 'oracle' })))).toBe('other_database')
  })
  test('the thread answers the same reasons, and stops a file that takes too long', async () => {
    const reasonOf = async (p: Promise<unknown>) => p.then(() => 'no error', (e: unknown) => (e instanceof ReadingError ? e.code : String(e)))
    expect(await reasonOf(readUploadInThread(input(utf8('hello'))))).toBe('not_an_export')
    const slow = () => new Worker(URL.createObjectURL(new Blob(['self.onmessage = () => { for (;;) {} }'], { type: 'application/javascript' })))
    const started = Date.now()
    expect(await reasonOf(readUploadInThread(input(utf8('hello')), { timeoutMs: 200, createWorker: slow }))).toBe('too_slow')
    expect(Date.now() - started).toBeLessThan(5_000)
    // and the next one is read
    expect((await readUploadInThread(input(utf8(exportText('mysql', []))))).facts.objects).toBe(0)
  })
})
