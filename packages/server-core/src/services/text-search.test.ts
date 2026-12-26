import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveBackendHostTooling } from '@nexgile/shared/agent/backend'
import type { WorkbenchSearchQuery } from '@nexgile/shared/protocol'
import { replaceText, replaceTextInRoots, resolveInsideRoot, resolveSearchRoot, searchText, searchTextInRoots, splitGlobs } from './text-search'

const rgPath = resolveBackendHostTooling({ hostRuntime: { appRootPath: import.meta.dir, isPackaged: false } }).ripgrepPath!
let base: string
let n = 0

/** A fresh folder with the given files (relative path → content). */
function folder(files: Record<string, string | Buffer>): string {
  n += 1
  const dir = join(base, `case-${n}`)
  for (const [rel, content] of Object.entries(files)) {
    const path = join(dir, rel)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, content)
  }
  return dir
}

const search = (root: string, query: string, options: Partial<WorkbenchSearchQuery> = {}) =>
  searchText(rgPath, { root, query, ...options })

const summary = (result: Awaited<ReturnType<typeof search>>) =>
  result.files.map(f => `${f.relativePath}:${f.matches.map(m => `${m.line}.${m.column}`).join(',')}`)

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'kr11-text-search-')))
})

afterAll(() => {
  rmSync(base, { recursive: true, force: true })
})

describe('splitGlobs', () => {
  it('splits on commas outside braces and normalizes', () => {
    expect(splitGlobs(' src, *.{ts,tsx} ,./lib/** ,, ')).toEqual(['src', '*.{ts,tsx}', 'lib/**'])
    expect(splitGlobs(undefined)).toEqual([])
  })
})

describe('searchText', () => {
  it('is case-insensitive by default and honours match case, whole word and regex', async () => {
    const root = folder({
      'a.txt': 'Foo foo food\nbar\n',
      'b.txt': 'nothing here\nFOO\n',
    })
    const all = await search(root, 'foo')
    expect(all.totalMatches).toBe(4)
    expect(summary(all)).toEqual(['a.txt:1.1,1.5,1.9', 'b.txt:2.1'])

    expect(summary(await search(root, 'foo', { matchCase: true }))).toEqual(['a.txt:1.5,1.9'])
    expect(summary(await search(root, 'foo', { wholeWord: true }))).toEqual(['a.txt:1.1,1.5', 'b.txt:2.1'])
    // Without regex, metacharacters are literal
    expect((await search(root, 'fo+')).totalMatches).toBe(0)
    const regex = await search(root, 'fo+d?$', { isRegex: true, matchCase: true })
    expect(summary(regex)).toEqual(['a.txt:1.9'])
    expect(regex.files[0]!.matches[0]).toMatchObject({ text: 'food', length: 4, before: 'Foo foo ', after: '' })
  })

  it('reports an invalid regular expression instead of no results', async () => {
    const root = folder({ 'a.txt': 'x\n' })
    const result = await search(root, 'foo(', { isRegex: true })
    expect(result.files).toEqual([])
    expect(result.error).toBe('Not a valid regular expression: unclosed group')
  })

  it('counts columns in UTF-16 units after multi-byte text and a BOM', async () => {
    const root = folder({
      'u.txt': '\uFEFFhéllo wörld 🎉 needle\r\nnext needle\r\n',
    })
    const result = await search(root, 'needle')
    const [first, second] = result.files[0]!.matches
    // "héllo wörld 🎉 " is 15 UTF-16 units (the emoji is two), and the BOM is not counted
    expect(first).toMatchObject({ line: 1, column: 16, length: 6, before: 'héllo wörld 🎉 ', after: '' })
    expect(second).toMatchObject({ line: 2, column: 6, after: '' })
  })

  it('shows only the end of the text before a hit, so that a narrow list still shows the hit', async () => {
    const root = folder({ 'Claims.java': '        return refuse(accountId, receivedAt, Reason.TOO_LATE, minutes);\n' })
    const [match] = (await search(root, 'TOO_LATE')).files[0]!.matches
    expect(match).toMatchObject({ column: 53, before: '…tId, receivedAt, Reason.', text: 'TOO_LATE', after: ', minutes);' })
  })

  it('applies include and exclude globs relative to the folder', async () => {
    const root = folder({
      'src/a.ts': 'needle\n',
      'src/sub/b.md': 'needle\n',
      'lib/c.ts': 'needle\n',
      'top.md': 'needle\n',
    })
    const files = async (options: Partial<WorkbenchSearchQuery>) => (await search(root, 'needle', options)).files.map(f => f.relativePath)
    expect(await files({ include: 'src' })).toEqual(['src/a.ts', 'src/sub/b.md'])
    expect(await files({ include: '*.ts' })).toEqual(['lib/c.ts', 'src/a.ts'])
    expect(await files({ include: '*.md', exclude: 'src/sub' })).toEqual(['top.md'])
    expect(await files({ exclude: 'src, *.md' })).toEqual(['lib/c.ts'])
    expect(await files({ include: 'src/**/*.{md,txt}' })).toEqual(['src/sub/b.md'])
  })

  it('respects .gitignore, skips sensitive files and git\'s own, and searches the other files that start with a dot', async () => {
    const root = folder({
      '.gitignore': 'build/\n*.log\n',
      'build/out.js': 'needle\n',
      'debug.log': 'needle\n',
      '.env': 'KEY=needle\n',
      'secrets.json': 'needle\n',
      '.git/description': 'needle\n',
      'sub/.git': 'gitdir: needle\n',
      '.github/workflows/test.yml': 'needle\n',
      '.nexgile/specs/fees/requirements.md': 'needle\n',
      'keep.txt': 'needle\n',
    })
    expect((await search(root, 'needle')).files.map(f => f.relativePath).sort())
      .toEqual(['.github/workflows/test.yml', '.nexgile/specs/fees/requirements.md', 'keep.txt'])
  })

  it('leaves out a session folder\'s own data', async () => {
    const root = folder({
      'keep.txt': 'needle\n',
      'session.jsonl': '{"needle":1}\n',
      'checkpoints/1/keep.txt': 'needle\n',
      '.pi-sessions/1.jsonl': '{"needle":1}\n',
    })
    expect((await search(root, 'needle')).files.map(f => f.relativePath)).toEqual(['keep.txt'])
  })

  it('stops at the result and file caps and says so', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 6; i++) files[`f${i}.txt`] = 'x x x\n'
    const root = folder(files)
    const byResults = await search(root, 'x', { maxResults: 7 })
    expect(byResults.totalMatches).toBe(7)
    expect(byResults.limitHit).toBe('results')
    const byFiles = await search(root, 'x', { maxFiles: 2 })
    expect(byFiles.files).toHaveLength(2)
    expect(byFiles.totalMatches).toBe(6)
    expect(byFiles.limitHit).toBe('files')
    expect((await search(root, 'x')).limitHit).toBeUndefined()
  })

  it('stops when cancelled', async () => {
    const root = folder({ 'a.txt': 'needle\n' })
    const controller = new AbortController()
    const pending = searchText(rgPath, { root, query: 'needle' }, { signal: controller.signal })
    controller.abort()
    expect(await pending).toMatchObject({ cancelled: true, files: [] })
  })

  it('shows what each match would be replaced with, expanding regex groups', async () => {
    const root = folder({ 'a.txt': 'get_name get_value\n' })
    const literal = await search(root, 'get_', { replacement: '$1fetch_' })
    expect(literal.files[0]!.matches.map(m => m.replacement)).toEqual(['$1fetch_', '$1fetch_'])
    const regex = await search(root, 'get_(\\w+)', { isRegex: true, replacement: '${1}_getter' })
    expect(regex.files[0]!.matches.map(m => m.replacement)).toEqual(['name_getter', 'value_getter'])
  })
})

describe('replaceText', () => {
  it('replaces every match byte-exactly, keeping CRLF and multi-byte text', async () => {
    const root = folder({
      'crlf.txt': 'naïve café\r\ncafé au lait, café\r\n',
      'lf.txt': '日本語 café\n',
      'none.txt': 'tea\n',
    })
    const result = await replaceText(rgPath, { root, query: 'café', replacement: 'コーヒー' })
    expect(result.totalReplacements).toBe(4)
    expect(result.files.map(f => [f.relativePath, f.replacements])).toEqual([['crlf.txt', 3], ['lf.txt', 1]])
    expect(readFileSync(join(root, 'crlf.txt'), 'utf8')).toBe('naïve コーヒー\r\nコーヒー au lait, コーヒー\r\n')
    expect(readFileSync(join(root, 'lf.txt'), 'utf8')).toBe('日本語 コーヒー\n')
    expect(readFileSync(join(root, 'none.txt'), 'utf8')).toBe('tea\n')
  })

  it('replaces in files that start with a byte order mark, as Visual Studio writes them, and keeps the mark', async () => {
    const mark = Buffer.from([0xef, 0xbb, 0xbf])
    const utf16 = (text: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])
    const root = folder({
      'Options.cs': Buffer.concat([mark, Buffer.from('int GraceTime;\r\n// 望 GraceTime')]),
      'strings.rc': utf16('GraceTime 望\r\nThe GraceTime\r\n'),
      'strings-be.rc': utf16('GraceTime\n').swap16(),
    })
    const found = await search(root, 'GraceTime')
    const matches = found.files.flatMap(file => file.matches.map(match => ({ path: file.path, line: match.line, column: match.column, text: match.text })))
    expect(matches).toHaveLength(5)
    const result = await replaceText(rgPath, { root, query: 'Grace(Time)', isRegex: true, replacement: 'Wait$1望', matches })
    expect(result).toMatchObject({ totalReplacements: 5, skipped: [], staleMatches: 0 })
    expect(readFileSync(join(root, 'Options.cs'))).toEqual(Buffer.concat([mark, Buffer.from('int WaitTime望;\r\n// 望 WaitTime望')]))
    expect(readFileSync(join(root, 'strings.rc'))).toEqual(utf16('WaitTime望 望\r\nThe WaitTime望\r\n'))
    expect(readFileSync(join(root, 'strings-be.rc'))).toEqual(utf16('WaitTime望\n').swap16())

    // A byte that is not UTF-8 stays as it is
    const mixed = (word: string) => Buffer.concat([mark, Buffer.from('// caf'), Buffer.from([0xe9]), Buffer.from(`\n${word}\n`)])
    const other = folder({ 'Mixed.cs': mixed('GraceTime') })
    expect(await replaceText(rgPath, { root: other, query: 'GraceTime', replacement: 'WaitTime' })).toMatchObject({ totalReplacements: 1, skipped: [] })
    expect(readFileSync(join(other, 'Mixed.cs'))).toEqual(mixed('WaitTime'))
  })

  it('expands capture groups in regex mode, case-insensitively, and can insert newlines', async () => {
    const root = folder({ 'a.ts': 'const A = getName()\r\nconst b = GETvalue()\r\n' })
    await replaceText(rgPath, { root, query: 'get(\\w+)\\(\\)', isRegex: true, replacement: 'read$1()' })
    expect(readFileSync(join(root, 'a.ts'), 'utf8')).toBe('const A = readName()\r\nconst b = readvalue()\r\n')
    await replaceText(rgPath, { root, query: '^const (\\w)', isRegex: true, matchCase: true, replacement: 'let $1\n//' })
    expect(readFileSync(join(root, 'a.ts'), 'utf8')).toBe('let A\n// = readName()\r\nlet b\n// = readvalue()\r\n')
  })

  it('previews without writing (dry run)', async () => {
    const root = folder({ 'a.txt': 'one foo two foo\nfoo\n' })
    const preview = await replaceText(rgPath, { root, query: 'foo', replacement: 'bar', dryRun: true })
    expect(preview.dryRun).toBe(true)
    expect(preview.totalReplacements).toBe(3)
    expect(preview.files[0]!.lines).toEqual([
      { line: 1, before: 'one foo two foo', after: 'one bar two bar' },
      { line: 2, before: 'foo', after: 'bar' },
    ])
    // Three results on two lines, and both lines are there: nothing is left out.
    expect(preview.files[0]!.moreLines).toBe(false)
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('one foo two foo\nfoo\n')
  })

  it('says when a file changes in more lines than the preview shows', async () => {
    const root = folder({ 'a.txt': 'foo\n'.repeat(21), 'b.txt': 'foo foo\n'.repeat(20) })
    const preview = await replaceText(rgPath, { root, query: 'foo', replacement: 'bar', dryRun: true })
    expect(preview.files.map(file => [file.relativePath, file.replacements, file.lines.length, file.moreLines]))
      .toEqual([['a.txt', 21, 20, true], ['b.txt', 40, 20, false]])
  })

  it('replaces one picked match, or every match in picked files, and only those', async () => {
    const root = folder({ 'a.txt': 'foo foo\nfoo\n', 'b.txt': 'foo\n', 'c.txt': 'foo\n' })
    const one = await replaceText(rgPath, {
      root, query: 'foo', replacement: 'X',
      matches: [{ path: join(root, 'a.txt'), line: 1, column: 5, text: 'foo' }],
    })
    expect(one.totalReplacements).toBe(1)
    expect(one.staleMatches).toBe(0)
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('foo X\nfoo\n')

    const files = await replaceText(rgPath, { root, query: 'foo', replacement: 'Y', paths: [join(root, 'a.txt'), join(root, 'b.txt')] })
    expect(files.totalReplacements).toBe(3)
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('Y X\nY\n')
    expect(readFileSync(join(root, 'b.txt'), 'utf8')).toBe('Y\n')
    expect(readFileSync(join(root, 'c.txt'), 'utf8')).toBe('foo\n')
  })

  it('does not touch a match that moved or changed since the search', async () => {
    const root = folder({ 'a.txt': 'foo foo\n' })
    const searched = await search(root, 'foo')
    const second = searched.files[0]!.matches[1]!
    writeFileSync(join(root, 'a.txt'), 'xx foo foo\n')
    const result = await replaceText(rgPath, {
      root, query: 'foo', replacement: 'bar',
      matches: [{ path: join(root, 'a.txt'), line: second.line, column: second.column, text: second.text }],
    })
    expect(result.totalReplacements).toBe(0)
    expect(result.staleMatches).toBe(1)
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('xx foo foo\n')
  })

  it("writes a replacement in the file's own character set, or leaves the file alone", async () => {
    const root = folder({ 'plain.txt': 'groesse\n' })
    const latin = join(root, 'latin.properties')
    writeFileSync(latin, Buffer.from('a=Pr\xfcfung groesse\nb=groesse \xe4\n', 'latin1'))
    const result = await replaceText(rgPath, { root, query: 'groesse', replacement: 'Größe' })
    expect(result.totalReplacements).toBe(3)
    expect(readFileSync(latin)).toEqual(Buffer.from('a=Pr\xfcfung Gr\xf6\xdfe\nb=Gr\xf6\xdfe \xe4\n', 'latin1'))
    expect(readFileSync(join(root, 'plain.txt'), 'utf8')).toBe('Größe\n')

    const found = await search(root, 'Gr')
    expect(found.files.find(f => f.path === latin)!.matches[0]).toMatchObject({ line: 1, column: 11, before: 'a=Prüfung ', after: 'öße' })

    const before = readFileSync(latin)
    const group = await replaceText(rgPath, { root, query: 'a=((?-u:\\S)+)', isRegex: true, replacement: '$1=a' })
    expect(group.skipped.map(s => s.reason)).toEqual(['characters'])
    expect(readFileSync(latin)).toEqual(before)
    const refused = await replaceText(rgPath, { root, query: 'a=', replacement: '日=' })
    expect(refused.skipped).toEqual([{ path: latin, reason: 'characters', message: 'Windows-1252' }])
    expect(readFileSync(latin)).toEqual(before)
  })

  it('skips files with unsaved edits in the editor', async () => {
    const root = folder({ 'open.txt': 'foo\n', 'closed.txt': 'foo\n' })
    const result = await replaceText(rgPath, { root, query: 'foo', replacement: 'bar', skipPaths: [join(root, 'open.txt')] })
    expect(result.totalReplacements).toBe(1)
    expect(result.skipped).toEqual([{ path: join(root, 'open.txt'), reason: 'unsaved' }])
    expect(readFileSync(join(root, 'open.txt'), 'utf8')).toBe('foo\n')
    expect(readFileSync(join(root, 'closed.txt'), 'utf8')).toBe('bar\n')
  })

  it('refuses files outside the folder, through .. or a symlink, and sensitive files', async () => {
    const outside = folder({ 'victim.txt': 'foo\n' })
    const root = folder({ 'a.txt': 'foo\n', '.env.local': 'foo\n' })
    symlinkSync(join(outside, 'victim.txt'), join(root, 'link.txt'))
    const result = await replaceText(rgPath, {
      root, query: 'foo', replacement: 'bar',
      paths: [join(root, '..', `case-${n - 1}`, 'victim.txt'), join(root, 'link.txt'), join(root, '.env.local'), 'relative.txt'],
    })
    expect(result.totalReplacements).toBe(0)
    expect(result.skipped.map(s => s.reason)).toEqual(['outsideRoot', 'outsideRoot', 'outsideRoot', 'outsideRoot'])
    expect(readFileSync(join(outside, 'victim.txt'), 'utf8')).toBe('foo\n')
    expect(readFileSync(join(root, '.env.local'), 'utf8')).toBe('foo\n')
  })
})

describe('paths', () => {
  it('accepts an allowed folder and rejects files, relative and disallowed paths', async () => {
    const root = folder({ 'a.txt': 'x\n' })
    expect(await resolveSearchRoot(root, [])).toBe(root)
    await expect(resolveSearchRoot(join(root, 'a.txt'), [])).rejects.toThrow('Not a folder')
    await expect(resolveSearchRoot('relative/dir', [])).rejects.toThrow('absolute')
    await expect(resolveSearchRoot('', [])).rejects.toThrow()
    const system = process.platform === 'win32' ? 'C:\\Windows' : '/usr'
    await expect(resolveSearchRoot(system, [])).rejects.toThrow('outside allowed')
    expect(await resolveSearchRoot(system, [system]).catch(() => null)).toBeTruthy()
  })

  it('keeps paths inside the folder', async () => {
    const root = folder({ 'a.txt': 'x\n', 'sub/b.txt': 'x\n' })
    expect(await resolveInsideRoot(root, join(root, 'sub', 'b.txt'))).toBe(join(root, 'sub', 'b.txt'))
    expect(await resolveInsideRoot(root, join(root, 'sub', '..', '..'))).toBeNull()
    expect(await resolveInsideRoot(root, root)).toBeNull()
    expect(await resolveInsideRoot(root, join(root, 'missing.txt'))).toBeNull()
  })
})

describe('multi-root sessions (E2-10)', () => {
  it('searches every folder, says which folder each file is in, and shares the caps', async () => {
    const app = folder({ 'src/a.ts': 'const needle = 1\n' })
    const api = folder({ 'lib/b.ts': 'needle()\nneedle()\n', 'c.ts': 'nothing\n' })
    const result = await searchTextInRoots(rgPath, { root: app, query: 'needle' }, [app, api])
    expect(result.totalMatches).toBe(3)
    expect(result.files.map(f => `${f.root === app ? 'app' : 'api'}:${f.relativePath}:${f.matches.length}`)).toEqual(['app:src/a.ts:1', 'api:lib/b.ts:2'])
    expect(result.files[1]!.path).toBe(join(api, 'lib', 'b.ts'))

    const capped = await searchTextInRoots(rgPath, { root: app, query: 'needle', maxResults: 1 }, [app, api])
    expect(capped.totalMatches).toBe(1)
    expect(capped.limitHit).toBe('results')

    // One folder: as before, with the folder on each file
    const single = await searchTextInRoots(rgPath, { root: api, query: 'needle' }, [api])
    expect(single.files.map(f => f.root)).toEqual([api])
  })

  it('replaces in the folder that holds each picked file, and everywhere when nothing is picked', async () => {
    const app = folder({ 'a.txt': 'old\n' })
    const api = folder({ 'b.txt': 'old old\n' })
    const outside = folder({ 'c.txt': 'old\n' })
    const picked = await replaceTextInRoots(rgPath, { root: app, query: 'old', replacement: 'new', paths: [join(api, 'b.txt'), join(outside, 'c.txt')] }, [app, api])
    expect(picked.totalReplacements).toBe(2)
    expect(picked.files.map(f => f.root)).toEqual([api])
    expect(picked.skipped).toEqual([{ path: join(outside, 'c.txt'), reason: 'outsideRoot' }])
    expect(readFileSync(join(api, 'b.txt'), 'utf8')).toBe('new new\n')
    expect(readFileSync(join(app, 'a.txt'), 'utf8')).toBe('old\n')

    const all = await replaceTextInRoots(rgPath, { root: app, query: 'new', replacement: 'done' }, [app, api])
    expect(all.totalReplacements).toBe(2)
    expect(readFileSync(join(api, 'b.txt'), 'utf8')).toBe('done done\n')
    expect(readFileSync(join(outside, 'c.txt'), 'utf8')).toBe('old\n')
  })
})
