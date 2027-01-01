/**
 * OPS-07 step 5 without PostgreSQL: the export archive (zip layout, entry names, streams, failure and clean-up), the
 * redaction of every part and of session bundles, the archive's file name, part registration, and the match between
 * what an export carries (`EXPORTED_COLUMNS`) and the data inventory's "Exported" column. The export job against a
 * real database and runner is in privacy-exports.integration.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { REDACTED_VALUE } from '@nexgile/shared/utils/redaction'
import { validateBundle } from '@nexgile/shared/sessions'
import { unzipSync, strFromU8 } from 'fflate'
import { zipMarks } from '../../doc-files/__tests__/word-files.ts'
import { credentialKey, entryName, ExportArchive, redactExportValue, redactSessionBundle, safeSegment } from '../export-archive.ts'
import { countsOfRow, exportFileName, PENDING_PARTS, registerExportPart } from '../export-job.ts'
import { EXPORTED_COLUMNS, OPENED_COLUMNS, TABLE_FILES } from '../export-tables.ts'

// Credential-shaped test values, built from parts so the repository holds none.
const SK = ['sk', 'live', 'Ab3dE5gH7jK9mN1pQ3sT'].join('-')
const GHP = `ghp_${'R2d2C3po'.repeat(4)}`
const BEARER = `Bearer ${'eyJhbGciOi'}${'x'.repeat(30)}`

let dirs: string[] = []
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'export-test-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
  dirs = []
})

const streamOf = (chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const s of chunks) c.enqueue(new TextEncoder().encode(s))
      c.close()
    },
  })

describe('credentialKey', () => {
  test('names that are credentials whatever the value', () => {
    for (const k of ['password', 'userPassword', 'db_passwd', 'passphrase', 'secret', 'clientSecret', 'client_secret', 'secrets', 'credentials', 'cookie', 'Authorization', 'apiKey', 'api_key', 'API-KEY', 'privateKey', 'private_key', 'signingKey', 'accessKey', 'encryption_key', 'sessionKey']) {
      expect({ k, rule: credentialKey(k) }).toEqual({ k, rule: 'strong' })
    }
  })

  test('names that are credentials only with a string value', () => {
    for (const k of ['token', 'accessToken', 'refresh_token', 'idToken', 'tokens', 'maxTokens', 'jwt', 'token_hash', 'tokenDigest']) {
      expect({ k, rule: credentialKey(k) }).toEqual({ k, rule: 'string' })
    }
  })

  test('names that are not credentials', () => {
    for (const k of ['author', 'authorId', 'tokenUsage', 'tokenCount', 'key', 'dimension_key', 'idempotency_key', 'keyboard', 'monkey', 'token_expires_at', 'hash', 'sha256', 'display_prefix', 'value_hint', '', '_']) {
      expect({ k, rule: credentialKey(k) }).toEqual({ k, rule: null })
    }
  })
})

describe('redactExportValue', () => {
  test('a credential key loses its value; an empty or null one stays as it is', () => {
    expect(redactExportValue<unknown>({ password: 'hunter22', apiKey: '', secret: null, credentials: { user: 'a', pass: 'b' } })).toEqual({
      password: REDACTED_VALUE,
      apiKey: '',
      secret: null,
      credentials: REDACTED_VALUE,
    })
  })

  test('a token key loses a string value, never a count', () => {
    expect(redactExportValue({ token: 'abc', accessToken: 'x', token_hash: 'deadbeef', maxTokens: 4000, tokens: 12, tokenUsage: { input: 3 } })).toEqual({
      token: REDACTED_VALUE,
      accessToken: REDACTED_VALUE,
      token_hash: REDACTED_VALUE,
      maxTokens: 4000,
      tokens: 12,
      tokenUsage: { input: 3 },
    })
  })

  test('credential shapes inside any string are redacted, keys that only contain "key" or "auth" are kept', () => {
    const out = redactExportValue({
      author: 'Ann',
      note: `use ${SK} and ${GHP}`,
      header: `Authorization: ${BEARER}`,
      url: 'https://bob:pa55word@example.com/x',
      nested: [{ text: `api_key=${'q'.repeat(20)}` }],
      keyboard: 'qwerty',
    })
    expect(out.author).toBe('Ann')
    expect(out.keyboard).toBe('qwerty')
    const text = JSON.stringify(out)
    expect(text).not.toContain(SK)
    expect(text).not.toContain(GHP)
    expect(text).not.toContain('eyJhbGciOi')
    expect(text).not.toContain('pa55word')
    expect(text).not.toContain('q'.repeat(20))
    expect(text.split(REDACTED_VALUE).length - 1).toBe(5)
  })

  test('dates become ISO strings, other values are kept, the input is not changed', () => {
    const input = { at: new Date('2026-12-01T10:00:00.000Z'), n: 1, ok: true, none: null, list: [1, 'a'], password: 'p' }
    expect(redactExportValue<unknown>(input)).toEqual({ at: '2026-12-01T10:00:00.000Z', n: 1, ok: true, none: null, list: [1, 'a'], password: REDACTED_VALUE })
    expect(input.password).toBe('p')
  })

  test('goes 100 levels deep, far past the 8 of redactSensitiveValues', () => {
    let deep: Record<string, unknown> = { password: 'p', text: SK }
    for (let i = 0; i < 50; i++) deep = { child: deep }
    expect(JSON.stringify(redactExportValue(deep))).not.toContain(SK)
    expect(JSON.stringify(redactExportValue(deep))).not.toContain('"p"')
    let deeper: Record<string, unknown> = { leaf: 1 }
    for (let i = 0; i < 120; i++) deeper = { c: deeper }
    expect(JSON.stringify(redactExportValue(deeper))).toContain('[MaxDepth]')
  })
})

describe('redactSessionBundle', () => {
  const bundle = () => ({
    version: 1 as const,
    session: {
      header: { id: 's-1', name: 'Fix login', createdAt: 1_764_000_000_000, author: 'Ann', tokenUsage: { inputTokens: 10 } },
      messages: [
        { id: 'm1', type: 'user', content: `deploy with ${SK}` },
        { id: 'm2', type: 'tool', toolInput: { command: 'curl', password: 'swordfish' }, toolResult: `Authorization: ${BEARER}` },
      ],
    },
    files: [
      { relativePath: 'plans/plan.md', contentBase64: Buffer.from(`# Plan\ntoken: ${GHP}\n`).toString('base64'), size: 0 },
      { relativePath: 'downloads/logo.png', contentBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]).toString('base64'), size: 8 },
    ],
  })

  test('messages and text files are redacted, a binary file is kept, and the bundle still imports', () => {
    const out = redactSessionBundle(bundle()) as ReturnType<typeof bundle>
    expect(validateBundle(out)).toBe(true)
    expect(out.session.header).toEqual({ id: 's-1', name: 'Fix login', createdAt: 1_764_000_000_000, author: 'Ann', tokenUsage: { inputTokens: 10 } })
    const json = JSON.stringify(out.session)
    expect(json).not.toContain(SK)
    expect(json).not.toContain('swordfish')
    expect(json).not.toContain('eyJhbGciOi')
    const plan = out.files[0]!
    const text = Buffer.from(plan.contentBase64, 'base64').toString('utf8')
    expect(text).toBe(`# Plan\ntoken: ${REDACTED_VALUE}\n`)
    expect(plan.size).toBe(Buffer.byteLength(text))
    expect(out.files[1]).toEqual(bundle().files[1]!)
  })

  test('anything that is not a bundle is redacted as JSON', () => {
    expect(redactSessionBundle({ password: 'x', files: 'no' })).toEqual({ password: REDACTED_VALUE, files: 'no' })
    expect(redactSessionBundle(null)).toBeNull()
    expect(redactSessionBundle(`text ${SK}`)).not.toContain(SK)
  })

  test('a file entry without content is redacted as JSON', () => {
    const out = redactSessionBundle({ version: 1, session: { header: { id: 'a', createdAt: 1 }, messages: [] }, files: [{ relativePath: 'x', secret: 's' }] }) as { files: unknown[] }
    expect(out.files).toEqual([{ relativePath: 'x', secret: REDACTED_VALUE }])
  })
})

describe('entry names', () => {
  test('safeSegment keeps letters, digits, dot, underscore and dash; never a dot name or a leading dot', () => {
    expect(safeSegment('session-01_a.json')).toBe('session-01_a.json')
    expect(safeSegment('../../etc/passwd')).toBe('_._.._etc_passwd')
    expect(safeSegment('a b/c\\d')).toBe('a_b_c_d')
    expect(safeSegment('.')).toBe('_.')
    expect(safeSegment('..')).toBe('_..')
    expect(safeSegment('.env')).toBe('_env')
    expect(safeSegment('')).toBe('_')
    expect(safeSegment('ｆｕｌｌ')).toBe('full')
    expect(safeSegment('x'.repeat(300))).toHaveLength(120)
  })

  test('entryName accepts relative paths of safe segments and refuses the rest', () => {
    expect(entryName('workspaces/abc/sessions/s1.json')).toBe('workspaces/abc/sessions/s1.json')
    for (const bad of ['/etc/passwd', '../x', 'a/../b', 'a//b', 'a/', '', 'a/./b', 'a b.json', 'a\\b', '.env']) {
      expect(() => entryName(bad)).toThrow(TypeError)
    }
  })
})

describe('ExportArchive', () => {
  test('writes a zip of every part, readable by any unzip, with the parts as given', async () => {
    const archive = new ExportArchive({ tmpDir: tmp(), mtime: new Date('2026-12-01T10:00:00.000Z') })
    archive.addJson('org.json', { name: 'Acme', apiKey: 'k' })
    archive.addRedactedJson('workspaces/w1/sessions/s1.json', { already: 'redacted', password: 'kept as given' })
    archive.addText('notes.txt', 'hello')
    archive.addBytes('objects/knowledge/o1-file.bin', new Uint8Array([0, 1, 2, 255]))
    expect(await archive.addStream('audit-log.jsonl', streamOf(['{"a":1}\n', '{"a":2}\n']))).toBe(16)
    expect(archive.entries).toEqual(['org.json', 'workspaces/w1/sessions/s1.json', 'notes.txt', 'objects/knowledge/o1-file.bin', 'audit-log.jsonl'])
    const done = await archive.finish()
    expect(done.entries).toBe(5)
    expect(done.sizeBytes).toBe(statSync(done.path).size)
    if (process.platform !== 'win32') expect(statSync(done.path).mode & 0o777).toBe(0o600)
    const files = unzipSync(readFileSync(done.path))
    expect(Object.keys(files)).toEqual(archive.entries)
    for (const { name, before, inList } of zipMarks(readFileSync(done.path))) expect({ name, marks: inList }).toEqual({ name, marks: before })
    expect(JSON.parse(strFromU8(files['org.json']!))).toEqual({ name: 'Acme', apiKey: REDACTED_VALUE })
    expect(strFromU8(files['org.json']!)).toBe(`{\n  "name": "Acme",\n  "apiKey": "${REDACTED_VALUE}"\n}\n`)
    expect(JSON.parse(strFromU8(files['workspaces/w1/sessions/s1.json']!))).toEqual({ already: 'redacted', password: 'kept as given' })
    expect(strFromU8(files['notes.txt']!)).toBe('hello')
    expect([...files['objects/knowledge/o1-file.bin']!]).toEqual([0, 1, 2, 255])
    expect(strFromU8(files['audit-log.jsonl']!)).toBe('{"a":1}\n{"a":2}\n')
    archive.dispose()
    expect(existsSync(done.path)).toBe(false)
    expect(existsSync(archive.dir)).toBe(false)
  })

  test('a large stream is written chunk by chunk and comes back whole', async () => {
    const archive = new ExportArchive({ tmpDir: tmp() })
    const chunk = 'x'.repeat(64 * 1024)
    const n = await archive.addStream('big.txt', streamOf(Array.from({ length: 64 }, () => chunk)))
    expect(n).toBe(64 * 64 * 1024)
    const done = await archive.finish()
    expect(done.sizeBytes).toBeLessThan(n / 10)
    expect(unzipSync(readFileSync(done.path))['big.txt']!.byteLength).toBe(n)
    archive.dispose()
  })

  test('a name given twice, an unsafe name, or a part after finish throws', async () => {
    const archive = new ExportArchive({ tmpDir: tmp() })
    archive.addText('a.txt', '1')
    expect(() => archive.addText('a.txt', '2')).toThrow('a.txt added twice')
    expect(() => archive.addText('../a.txt', '2')).toThrow(TypeError)
    await archive.finish()
    expect(() => archive.addText('b.txt', '2')).toThrow('already finished')
    await expect(archive.finish()).rejects.toThrow('already finished')
    archive.dispose()
  })

  test('a stream that fails leaves the archive unusable; dispose cleans up, twice is fine', async () => {
    const archive = new ExportArchive({ tmpDir: tmp() })
    let cancelled = false
    const failing = new ReadableStream<Uint8Array>({
      pull(c) {
        c.error(new Error('the store went away'))
      },
      cancel() {
        cancelled = true
      },
    })
    await expect(archive.addStream('a.bin', failing)).rejects.toThrow('the store went away')
    expect(() => archive.addText('b.txt', 'x')).toThrow('the store went away')
    await expect(archive.finish()).rejects.toThrow('the store went away')
    expect(cancelled).toBe(false)
    archive.dispose()
    archive.dispose()
    expect(existsSync(archive.dir)).toBe(false)
  })

  test('an aborted signal stops a stream and cancels its reader', async () => {
    const archive = new ExportArchive({ tmpDir: tmp() })
    const ac = new AbortController()
    ac.abort(new Error('taken over'))
    let cancelled = false
    const s = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(new Uint8Array([1]))
      },
      cancel() {
        cancelled = true
      },
    })
    await expect(archive.addStream('a.bin', s, ac.signal)).rejects.toThrow('taken over')
    expect(cancelled).toBe(true)
    archive.dispose()
  })

  test('dispose before finish removes the temporary folder', () => {
    const parent = tmp()
    const archive = new ExportArchive({ tmpDir: parent })
    archive.addText('a.txt', 'x')
    expect(readdirSync(parent)).toHaveLength(1)
    archive.dispose()
    expect(readdirSync(parent)).toHaveLength(0)
  })
})

describe('exportFileName', () => {
  test('names the organisation and the day, or says personal', () => {
    const at = new Date('2026-12-01T23:59:00.000Z')
    expect(exportFileName('org', 'acme', at)).toBe('nexgile-export-acme-2026-12-01.zip')
    expect(exportFileName('org', 'a/b c', at)).toBe('nexgile-export-a_b_c-2026-12-01.zip')
    expect(exportFileName('personal', null, at)).toBe('nexgile-export-personal-2026-12-01.zip')
  })
})

describe('countsOfRow', () => {
  test('keeps the counts of the parts, and of the table files how many they are and their rows together', () => {
    expect(countsOfRow({ members: 3, 'tables.spec_apis': 2, 'tables.word_changes': 0, objects: 0, 'tables.test_cases': 100_000 })).toEqual({ members: 3, objects: 0, tables: 3, tableRows: 100_002 })
    // a person's own export has no table files
    expect(countsOfRow({ memberships: 2, code_words: 5 })).toEqual({ memberships: 2, code_words: 5 })
  })

  test('is as small for ten times the tables of today: the row of an export takes 16 KB', () => {
    const many = Object.fromEntries(Array.from({ length: 10 * Object.keys(TABLE_FILES).length }, (_, n) => [`tables.a_table_with_a_long_name_${n}`, 9_999_999]))
    expect(JSON.stringify(countsOfRow({ ...many, members: 3 })).length).toBeLessThan(200)
  })
})

describe('registerExportPart', () => {
  test('a part name must be a safe name and registered once per kind', () => {
    const off = registerExportPart('org', 'testpart', async () => {})
    try {
      expect(() => registerExportPart('org', 'testpart', async () => {})).toThrow('registered twice')
      expect(() => registerExportPart('org', 'bad name', async () => {})).toThrow('safe name')
      const offPersonal = registerExportPart('personal', 'testpart', async () => {})
      offPersonal()
    } finally {
      off()
    }
    registerExportPart('org', 'testpart', async () => {})()
  })

  test('the parts other issues add are named with their issue', () => {
    expect(Object.keys(PENDING_PARTS.org)).toEqual(['specs'])
    expect(PENDING_PARTS.org.specs).toContain('SPC-13')
    expect(Object.keys(PENDING_PARTS.personal).sort()).toEqual(['agent_chats', 'attachments', 'comments', 'feedback', 'oauth_grants', 'saved_views'])
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// The data inventory's "Exported" column and EXPORTED_COLUMNS

interface InventoryRow {
  line: number
  table: string
  columns: string[]
  category: string
  exported: string
}

const INVENTORY = resolve(import.meta.dir, '../../../../../docs/privacy/data-inventory.md')

function inventoryRows(markdown: string): InventoryRow[] {
  const lines = markdown.split('\n')
  const start = lines.findIndex((l) => l.trim() === '<!-- postgres:start -->')
  const end = lines.findIndex((l) => l.trim() === '<!-- postgres:end -->')
  const rows: InventoryRow[] = []
  for (let i = start + 1; i < end; i++) {
    const line = lines[i]!
    if (!line.startsWith('| `')) continue
    const cells = line.slice(1, -1).split('|').map((c) => c.trim())
    const names = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!)
    rows.push({ line: i + 1, table: names(cells[0]!)[0]!, columns: names(cells[1]!), category: cells[3]!, exported: cells[7]! })
  }
  return rows
}

const KINDS = [
  ['org', 'org export'],
  ['personal', 'personal export'],
] as const

/** Every disagreement between the inventory and EXPORTED_COLUMNS, as a sentence. */
function exportProblems(rows: InventoryRow[], exported: typeof EXPORTED_COLUMNS): string[] {
  const problems: string[] = []
  for (const [kind, words] of KINDS) {
    const marked = new Set<string>()
    for (const row of rows) {
      if (!row.exported.includes(words)) continue
      for (const c of row.columns) {
        marked.add(`${row.table}.${c}`)
        if (!(exported[kind][row.table] ?? []).includes(c)) problems.push(`${row.table}.${c} is marked "${words}" (line ${row.line}) but the ${kind} export does not carry it`)
      }
    }
    for (const [table, columns] of Object.entries(exported[kind])) {
      for (const c of columns) if (!marked.has(`${table}.${c}`)) problems.push(`the ${kind} export carries ${table}.${c}, which the inventory does not mark "${words}"`)
    }
  }
  return problems
}

describe('the data inventory and what an export carries', () => {
  const rows = inventoryRows(readFileSync(INVENTORY, 'utf8'))

  test('every column marked "org export" or "personal export" is in that archive, and nothing else is', () => {
    expect(rows.length).toBeGreaterThan(90)
    expect(exportProblems(rows, EXPORTED_COLUMNS)).toEqual([])
  })

  test('no credential column is exported, and no "no" row is', () => {
    for (const row of rows) {
      if (!/\bcredential\b/.test(row.category) && row.exported !== 'no') continue
      for (const kind of ['org', 'personal'] as const) {
        for (const c of row.columns) expect({ kind, column: `${row.table}.${c}`, exported: (EXPORTED_COLUMNS[kind][row.table] ?? []).includes(c) }).toEqual({ kind, column: `${row.table}.${c}`, exported: false })
      }
    }
    const credentialColumns = ['api_tokens.token_hash', 'org_domains.token_hash', 'org_domains.token_enc', 'org_identity_providers.oidc_client_secret_enc', 'secrets.ciphertext', 'git_token_credentials.token_encrypted']
    for (const col of credentialColumns) {
      const [table, c] = col.split('.') as [string, string]
      expect({ col, org: EXPORTED_COLUMNS.org[table]?.includes(c) ?? false, personal: EXPORTED_COLUMNS.personal[table]?.includes(c) ?? false }).toEqual({ col, org: false, personal: false })
    }
  })

  test('the check names a column the inventory marks but the export leaves out, and one the export adds', () => {
    const fewer = { org: { ...EXPORTED_COLUMNS.org, secrets: TABLE_FILES.secrets!.columns.filter((c) => c !== 'value_hint') }, personal: EXPORTED_COLUMNS.personal }
    expect(exportProblems(rows, fewer)).toEqual([expect.stringMatching(/^secrets\.value_hint is marked "org export" \(line \d+\) but the org export does not carry it$/)])
    const more = { org: { ...EXPORTED_COLUMNS.org, api_tokens: [...TABLE_FILES.api_tokens!.columns, 'token_hash'] }, personal: EXPORTED_COLUMNS.personal }
    expect(exportProblems(rows, more)).toEqual(['the org export carries api_tokens.token_hash, which the inventory does not mark "org export"'])
  })

  test('the table files carry exactly the columns they declare, each once', () => {
    for (const [table, file] of Object.entries(TABLE_FILES)) {
      expect({ table, dupes: file.columns.length - new Set(file.columns).size }).toEqual({ table, dupes: 0 })
      expect({ table, inExported: EXPORTED_COLUMNS.org[table] }).toEqual({ table, inExported: [...file.columns, ...(OPENED_COLUMNS[table] ?? [])] })
    }
  })

  test('only what a checksum, a signature or a test of Studio is about, and one day, is written without a search for secrets', () => {
    const exact = Object.entries(TABLE_FILES).flatMap(([table, file]) => (file.exact ?? []).map((column) => ({ name: `${table}.${column}`, isWritten: file.columns.includes(column) })))
    // whoever adds one says in the file of the tables why nobody can put a secret there that the reader of the export does not see anyway
    expect(exact.map(({ name }) => name).sort()).toEqual([
      'publish_targets.credential_expires_at', 'studio_case_tests.test', 'studio_decision_table_versions.rule', 'studio_files.content', 'studio_given_versions.files', 'studio_judge_versions.code', 'studio_judge_versions.file', 'studio_mail_design_versions.design', 'studio_mail_designs.draft', 'studio_map_entries.content', 'studio_releases.statement', 'studio_store_versions.files', 'studio_test_cases.input', 'studio_test_cases.right_answer', 'studio_test_cases.run', 'studio_test_cases.said', 'studio_test_cases.start',
      'studio_test_reports.report', 'studio_test_sets.reading', 'studio_text_files.content', 'studio_text_versions.file',
    ])
    expect(exact.filter(({ isWritten }) => !isWritten)).toEqual([])
  })
})
