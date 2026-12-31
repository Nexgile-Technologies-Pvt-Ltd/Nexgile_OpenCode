/**
 * DBR-1.2 in the web app: which files may be picked, how one is sent (hash, address, bytes, complete) and stopped, the
 * sentence of everything that can go wrong, the addresses of an import and its files (as the platform writes them into
 * links), and what the pages show of versions, comparisons, files and changes. Names and code are text, never HTML.
 */
import { describe, expect, test } from 'bun:test'
import {
  CODE_IMPORT_FAILURES,
  CODE_IMPORT_LIMITS,
  COMPARISON_REPOSITORY_NOTES,
  PlatformApiError,
  type CodeComparison,
  type CodeImport,
  type CodeImportVersion,
} from '@nexgile/platform-client'
import enWords from '@nexgile/shared/i18n/locales/en.json'
import { SignedPutError } from '../../../host/files/signed-request'
import { en, render } from '../../__tests__/fixtures'
import { databaseFilePath, databaseImportPath, matchSpecsRoute } from '../../paths'
import { ComparisonResult, OpenList } from '../DatabaseComparison'
import { ImportedChanges, ImportedCode } from '../ImportedFile'
import {
  changedLines,
  comparisonIsWorking,
  databaseWithVersion,
  exportTime,
  databasesOf,
  hostedRepositories,
  IMPORT_PICK_KEYS,
  importContentType,
  importFailureKey,
  importIsWorking,
  importPickProblem,
  importProblem,
  linesOfHash,
  pendingVersion,
  REPOSITORY_NOTE_KEYS,
  routineName,
} from '../model'
import { ImportFullName, PendingUpload, VersionFacts } from '../parts'
import { ImportPickError, uploadDatabaseExport, type ImportUploadProgress } from '../upload'

const words = enWords as Record<string, string>
const ID = '01900000-0000-7000-8000-000000000001'
const SHA = 'a'.repeat(40)

const VERSION: CodeImportVersion = {
  id: ID,
  number: 2,
  state: 'ready',
  failure: null,
  failedPath: null,
  named: null,
  dated: null,
  fileName: 'shop.txt',
  sizeBytes: 10,
  createdAt: '2026-12-22T10:00:00.000Z',
  createdByName: 'Olivia',
  ready: { commitSha: SHA, at: '2026-12-22T10:01:00.000Z', database: 'postgresql', server: 'PostgreSQL 17.2', name: 'shop', exportedAt: '2026-12-22T09:00:00Z', objects: 1240, unreadable: 1, masked: 1, missing: 0, changes: { added: 1, changed: 1, removed: 0 } },
  code: null,
}
const IMPORT: CodeImport = { id: ID, projectId: ID, kind: 'database', name: 'shop', repositoryId: ID, fullName: 'database/shop', current: VERSION, latest: VERSION, createdAt: VERSION.createdAt, updatedAt: VERSION.createdAt }

describe('the picked file', () => {
  test('text, .zip and .gz in any case; not another type, an empty file, one that is too large or a name with a line break', () => {
    expect(['export.txt', 'EXPORT.TXT', 'a.b.zip', 'export.txt.gz'].map((name) => importContentType(name))).toEqual(['text/plain', 'text/plain', 'application/zip', 'application/gzip'])
    expect(importPickProblem({ name: ' nexgile-export.txt ', size: 1 })).toBeNull()
    expect(importPickProblem({ name: 'Größe 数据 🧾.txt', size: CODE_IMPORT_LIMITS.fileBytes })).toBeNull()
    expect(['dump.sql', 'export', '.txt.exe', 'txt'].map((name) => importPickProblem({ name, size: 1 }))).toEqual(['type', 'type', 'type', 'type'])
    expect(importPickProblem({ name: 'a.txt', size: 0 })).toBe('empty')
    expect(importPickProblem({ name: 'a.txt', size: CODE_IMPORT_LIMITS.fileBytes + 1 })).toBe('size')
    expect(['a\nb.txt', 'a/b.txt', `${'a'.repeat(252)}.txt`].map((name) => importPickProblem({ name, size: 1 }))).toEqual(['name', 'name', 'name'])
  })
})

describe('sending it', () => {
  const FILE = new File(['@@ {}\n'], ' shop.txt ', { type: 'text/plain' })
  const answer = { import: { ...IMPORT, id: 'i1', current: null }, version: VERSION, upload: { objectId: 'o1', url: 'https://storage.test/put', method: 'PUT', headers: { 'x-sum': 'abc' }, expiresAt: VERSION.createdAt } }
  function client(fail: Record<string, unknown> = {}) {
    const calls: Array<[string, unknown]> = []
    return {
      calls,
      client: {
        call: (async (id: string, input: unknown) => {
          calls.push([id, input])
          if (fail[id]) throw fail[id]
          return id === 'objects.complete' || id === 'specs.codeImports.delete' ? undefined : answer
        }) as never,
      },
    }
  }

  test('its hash, the address from the platform, the bytes with the headers it asks for, then complete; the progress on the way', async () => {
    const { client: c, calls } = client()
    const puts: unknown[] = []
    const progress: ImportUploadProgress[] = []
    const started: string[] = []
    const done = await uploadDatabaseExport(
      {
        client: c,
        hash: async () => 'b'.repeat(64),
        put: async (url, headers, file, options) => {
          puts.push([url, headers, file.size])
          options.onProgress?.(3, 6)
          options.onProgress?.(6, 6)
        },
      },
      { orgId: 'org', projectId: 'p1' },
      FILE,
      { onProgress: (p) => progress.push(p), onStarted: (i) => started.push(i.id) },
    )
    expect(done.id).toBe('i1')
    expect(calls).toEqual([
      ['specs.codeImports.create', { params: { orgId: 'org', projectId: 'p1' }, body: { fileName: 'shop.txt', contentType: 'text/plain', sizeBytes: 6, sha256: 'b'.repeat(64) } }],
      ['objects.complete', { params: { orgId: 'org', objectId: 'o1' } }],
    ])
    expect(puts).toEqual([['https://storage.test/put', { 'x-sum': 'abc' }, 6]])
    expect(started).toEqual(['i1'])
    expect(progress).toEqual([{ phase: 'hashing', percent: 0 }, { phase: 'uploading', percent: 0 }, { phase: 'uploading', percent: 50 }, { phase: 'uploading', percent: 100 }])
  })

  test('the next version of an import goes to it', async () => {
    const { client: c, calls } = client()
    await uploadDatabaseExport({ client: c, hash: async () => 'b'.repeat(64), put: async () => {} }, { orgId: 'org', importId: 'i1' }, FILE)
    expect(calls[0]).toMatchObject(['specs.codeImports.addVersion', { params: { orgId: 'org', importId: 'i1' } }])
  })

  test('a file that cannot be one is refused before any request', async () => {
    const { client: c, calls } = client()
    await expect(uploadDatabaseExport({ client: c }, { orgId: 'org', projectId: 'p1' }, new File(['x'], 'dump.sql'))).rejects.toMatchObject({ reason: 'type' } satisfies Partial<ImportPickError>)
    expect(calls).toEqual([])
  })

  test('stopped on its way: a new import goes again, an import with versions stays; a failure of storage leaves the row, which says so', async () => {
    for (const [to, gone] of [[{ orgId: 'org', projectId: 'p1' }, true], [{ orgId: 'org', importId: 'i1' }, false]] as const) {
      const { client: c, calls } = client()
      const stop = new AbortController()
      const put = async () => {
        stop.abort()
        throw new DOMException('stopped', 'AbortError')
      }
      await expect(uploadDatabaseExport({ client: c, hash: async () => 'b'.repeat(64), put }, to, FILE, { signal: stop.signal })).rejects.toThrow('stopped')
      expect(calls.some(([id]) => id === 'specs.codeImports.delete')).toBe(gone)
      expect(calls.some(([id]) => id === 'objects.complete')).toBe(false)
    }
    const { client: c, calls } = client()
    await expect(uploadDatabaseExport({ client: c, hash: async () => 'b'.repeat(64), put: async () => { throw new SignedPutError(0) } }, { orgId: 'org', projectId: 'p1' }, FILE)).rejects.toBeInstanceOf(SignedPutError)
    expect(calls.map(([id]) => id)).toEqual(['specs.codeImports.create', 'objects.complete'])
  })
})

describe('words', () => {
  test('every failure, note and refusal has its own sentence', () => {
    // those after it are of an uploaded archive (`uploads/`), which this page does not show
    const ofExports = CODE_IMPORT_FAILURES.slice(0, CODE_IMPORT_FAILURES.indexOf('not_an_archive'))
    const keys = [...ofExports.map(importFailureKey), ...COMPARISON_REPOSITORY_NOTES.map((n) => REPOSITORY_NOTE_KEYS[n]), ...Object.values(IMPORT_PICK_KEYS)]
    expect(new Set(keys).size).toBe(keys.length)
    for (const key of keys) expect([key, typeof words[key]]).toEqual([key, 'string'])
    expect([importFailureKey(null), importFailureKey('no_space')]).toEqual(['specs.database.failure.failed', 'specs.database.failure.failed'])
    expect(databasesOf([IMPORT, { ...IMPORT, kind: 'archive' }])).toEqual([IMPORT])
    const api = (code: string, status: number, details?: Record<string, unknown>) => importProblem(new PlatformApiError({ code: code as never, status, message: 'x', details })).key
    expect(api('feature_disabled', 403)).toBe('specs.database.errors.off')
    expect(api('limit_reached', 409)).toBe('specs.database.errors.limit')
    expect(api('conflict', 409, { reason: 'import_running' })).toBe('specs.database.errors.running')
    expect(api('not_found', 404)).toBe('specs.project.errors.notFound')
  })

  test('the newest upload is told while it is no version, with what stays; a version says what it is', () => {
    expect(pendingVersion(IMPORT)).toBeNull()
    expect(importIsWorking(IMPORT)).toBe(false)
    const reading = { ...IMPORT, latest: { ...VERSION, number: 3, state: 'processing' as const, ready: null, fileName: '<b>new</b>.txt' } }
    expect(importIsWorking(reading)).toBe(true)
    expect(render(<PendingUpload item={reading} />)).toContain('&lt;b&gt;new&lt;/b&gt;.txt is being read.')
    const failed = render(<PendingUpload item={{ ...IMPORT, latest: { ...VERSION, number: 3, state: 'failed', failure: 'cut_off', ready: null } }} />)
    expect(failed).toContain('data-import-failure="cut_off"')
    expect(failed).toContain('Version 2 stays as it is.')
    expect(render(<PendingUpload item={{ current: null, latest: { ...VERSION, number: 1, state: 'failed', failure: null, ready: null } }} />)).not.toContain('stays as it is')
    expect(render(<PendingUpload item={IMPORT} />)).toBe('')
    expect(render(<VersionFacts version={VERSION} />)).toContain('Version 2, PostgreSQL, 1,240 objects.')
    expect(render(<VersionFacts version={{ ...VERSION, ready: { ...VERSION.ready!, objects: 1, exportedAt: 'yesterday' } }} />)).toMatch(/1 object\.<\/p>$/)
  })

  test('#1120: two databases of one name are told apart by what documents name them', () => {
    expect(render(<ImportFullName item={{ fullName: 'database/shop-2' }} />)).toContain('Documents and answers name it <code class="font-mono" data-database-full-name="">database/shop-2</code>')
    expect(render(<ImportFullName item={{ fullName: null }} />)).toBe('')
  })

  test('when the script ran, as it wrote it; another text is no time', () => {
    expect(exportTime('2026-12-22T10:00:00Z')).toBe('2026-12-22T10:00:00Z')
    expect(['', 'yesterday', '2026-99-99T10:00:00Z', '1'].map(exportTime)).toEqual([null, null, null, null])
  })

  test('the pickers of repositories leave imports out', () => {
    expect(hostedRepositories([{ provider: 'import' }, { provider: 'gitlab' }, {}])).toEqual([{ provider: 'gitlab' }, {}])
  })
})

describe('addresses', () => {
  test('the database with its version, once by name', () => {
    expect([databaseWithVersion('postgresql', '17.2'), databaseWithVersion('mariadb', '11.4.2-MariaDB'), databaseWithVersion('oracle', 'Oracle Database 19c'), databaseWithVersion('db2', '')]).toEqual(['PostgreSQL 17.2', '11.4.2-MariaDB', 'Oracle Database 19c', 'Db2'])
  })

  test('an import, one of its versions and a file, whose path is in the query: a path that ends in .sql is a file for the web server', () => {
    expect(databaseImportPath('acme', 'NEX', ID)).toBe(`/o/acme/specs/NEX/database/${ID}`)
    expect(databaseImportPath('acme', 'NEX', ID, 3)).toBe(`/o/acme/specs/NEX/database/${ID}?version=3`)
    expect(databaseFilePath('acme', 'NEX', ID, 'sales/a b&c.sql', { commit: SHA, lines: { from: 5, to: 9 } })).toBe(`/o/acme/specs/NEX/database/${ID}?file=sales%2Fa+b%26c.sql&commit=${SHA}#L5-L9`)
    expect(databaseFilePath('acme', 'NEX', ID, 'a.sql', { commit: SHA, before: 'b'.repeat(40) })).toBe(`/o/acme/specs/NEX/database/${ID}?file=a.sql&commit=${SHA}&before=${'b'.repeat(40)}`)
    expect(databaseFilePath('acme', 'NEX', ID, 'a.sql', { lines: { from: 5, to: 5 } })).toEndWith('?file=a.sql#L5')
    expect(new URL(databaseFilePath('acme', 'NEX', ID, 'sales/Größe+1%.sql'), 'https://app.test').searchParams.get('file')).toBe('sales/Größe+1%.sql')
  })

  test('the route takes an id only', () => {
    expect(matchSpecsRoute(`NEX/database/${ID.toUpperCase()}`)).toEqual({ page: 'databaseImport', key: 'NEX', importId: ID })
    for (const rest of ['NEX/database', 'NEX/database/shop', `NEX/database/${ID}/blob`, `nex/database/${ID}`]) expect(matchSpecsRoute(rest)).toEqual({ page: 'notFound' })
  })

  test('the marked lines of a fragment', () => {
    expect(['#L5', '#L5-L9', '#L9-L5', '#L5-9'].map(linesOfHash)).toEqual([{ from: 5, to: 5 }, { from: 5, to: 9 }, { from: 5, to: 9 }, { from: 5, to: 9 }])
    expect(['', '#L0', '#5', '#L5-', '#L5x', '#code-folders', `#L${'9'.repeat(12)}`].map(linesOfHash)).toEqual([null, null, null, null, null, null, null])
  })
})

describe('the comparison', () => {
  const routine = (name: string) => ({ kind: 'procedure', schema: 'sales', name, detail: null, path: `sales/procedures/${name}.sql` })
  const RESULT: NonNullable<CodeComparison['result']> = {
    version: 2,
    at: '2026-12-22T10:05:00.000Z',
    same: 4,
    different: { total: 1, items: [{ ...routine('close_day'), other: { repositoryId: ID, path: 'db/day.sql', line: 2, endLine: 9, url: 'https://github.com/acme/api/blob/abc/db/day.sql#L2-L9' } }] },
    onlyInDatabase: { total: 25, items: Array.from({ length: 25 }, (_, i) => routine(`only_${i}`)) },
    unreadable: { total: 1, items: [{ ...routine('<img src=x>'), kind: 'trigger', detail: 'orders' }] },
    repositories: [{ repositoryId: ID, fullName: 'acme/api', commitSha: 'c'.repeat(40), files: 1200, routines: 45, note: 'part' }],
  }
  const show = (result: CodeComparison['result']) => render(<ComparisonResult comparison={{ state: 'ready', result }} fileHref={(path) => `/f/${path}`} />)

  test('the counts, the ones that differ open with both places, what was read and what was not', () => {
    const html = show(RESULT)
    expect(html).toContain('The same in both: 4. Different: 1. Only in the database: 25.')
    expect(html).toContain('href="/f/sales/procedures/close_day.sql"')
    expect(html).toContain('href="https://github.com/acme/api/blob/abc/db/day.sql#L2-L9"')
    expect(html).toContain('db/day.sql:2')
    expect(html).toContain('acme/api at ccccccc: 45 routines in SQL files (1,200).')
    expect(html).toContain('Some of its files could not be read')
    // the longer lists are closed at first
    expect(html).toContain('Only in the database (25)')
    expect(html).not.toContain('only_0')
    expect(html).not.toContain('<img')
  })

  test('without a difference the routines only in the database are open, 20 at first; the address of a repository that is gone is text', () => {
    const only = show({ ...RESULT, different: { total: 0, items: [] } })
    expect(only.match(/data-database-routine=/g)).toHaveLength(20)
    expect(only).toContain('Show all 25')
    expect(only).not.toContain('data-database-list="different"')
    const gone = show({ ...RESULT, different: { total: 1, items: [{ ...RESULT.different.items[0]!, other: { ...RESULT.different.items[0]!.other, url: null } }] } })
    expect(gone).toContain('>db/day.sql:2</span>')
  })

  test('no repository, one that could not be read, and a database without a routine say so', () => {
    const none = { total: 0, items: [] }
    expect(show({ ...RESULT, different: none, repositories: [] })).toContain('No repository of this project was read')
    const unread = show({ ...RESULT, different: none, repositories: [{ ...RESULT.repositories[0]!, commitSha: null, files: 0, routines: 0, note: 'not_read' }] })
    expect(unread).toContain('acme/api could not be read')
    expect(unread).toContain('No repository of this project was read')
    expect(show({ ...RESULT, same: 0, different: none, onlyInDatabase: none, unreadable: none })).toContain('no procedures, functions, packages or triggers')
    expect(show(null)).toBe('')
  })

  test('a list cut by the platform says how many there are; a trigger names its table', () => {
    expect(routineName({ schema: null, name: 'watch', detail: 'orders' })).toBe('watch (orders)')
    expect(render(<OpenList name="x" title="X" total={0} items={[]} row={() => null} />)).toBe('')
    expect([comparisonIsWorking({ state: 'waiting' }), comparisonIsWorking({ state: 'running' }), comparisonIsWorking({ state: 'none' })]).toEqual([true, true, false])
  })
})

describe('a file', () => {
  test('its text as it is, a number for each line, the marked lines told in words; lines past the end mark nothing', () => {
    const html = render(<ImportedCode text={'create trigger <script>\r\n\tbegin\r\nend;\r\n'} marked={{ from: 2, to: 99 }} />)
    expect(html).toContain('create trigger &lt;script&gt;\n\tbegin\nend;\n')
    expect(html).toContain('>1\n2\n3</pre>')
    expect(html).toContain('Lines 2 to 3 are marked.')
    // a line that is not there, and one of a part that is not shown
    const past = render(<ImportedCode text="one" marked={{ from: 5, to: 6 }} />)
    expect(past).not.toContain('data-database-marked')
    expect(past).toContain(en('specs.database.file.lineMissing', { line: '5', lines: '1' }))
    expect(render(<ImportedCode text="one" marked={{ from: 5, to: 6 }} truncated />)).toContain(en('specs.database.file.lineCut', { line: '5' }))
    expect(render(<ImportedCode text="one" marked={null} />)).toContain('>1</pre>')
  })

  test('what changed: the changed lines with three around them, the rest left out', () => {
    const before = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`)
    const after = before.with(14, 'line <15>')
    const rows = changedLines(before.join('\n'), after.join('\n'))
    expect(rows.map((r) => (r === null ? '…' : `${r.kind[0]} ${r.text}`))).toEqual(['…', 's line 12', 's line 13', 's line 14', 'r line 15', 'a line <15>', 's line 16', 's line 17', 's line 18', '…'])
    const html = render(<ImportedChanges before={before.join('\n')} after={after.join('\n')} />)
    expect(html).toContain('data-database-changes="2"')
    expect(html).toContain('line &lt;15&gt;')
    expect(html).toContain(en('specs.database.file.removedLine'))
    expect(render(<ImportedChanges before="a" after="a" />)).toContain('The file is the same in both versions.')
  })
})
