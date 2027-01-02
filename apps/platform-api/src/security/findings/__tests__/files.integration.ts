/** The list as a file for outside and the file of a scanner taken in, through the routes (SCN-1). */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { CodeFindingRow } from '@nexgile/platform-client'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE, type Answer, type Person } from '../../../../test/helpers/two-orgs.ts'
import { DAY, findingsWorld, type FindingsWorld, scan, weakFile } from './world.ts'

setDefaultTimeout(60_000)

let f: FindingsWorld
const P = () => f.ctx.members.A
const at = (path: string) => `/api/v1/orgs/${f.org}/security${path}`
const list = async (query = '&state=all'): Promise<CodeFindingRow[]> => (await f.w.call(P().viewer, 'GET', at(`/findings?limit=100&repositoryId=${f.repository}${query}`))).body.items
const send = (body: unknown, query = '', who: Person = P().editor): Promise<Answer> => f.w.call(who, 'POST', at(`/file?repositoryId=${f.repository}${query}`), body)
const file = async (query: string, who: Person = P().viewer): Promise<Answer> => f.w.call(who, 'GET', at(`/file?repositoryId=${f.repository}&${query}`))
const say = async (row: CodeFindingRow, state: string, more: object = {}) => {
  const answer = await f.w.call(P().editor, 'POST', at('/findings/state'), { findings: [{ id: row.id, version: row.version }], state, ...more })
  expect(answer.status).toBe(200)
}
const result = (path: string, line: number, more: object = {}) => ({ ruleId: 'sqli', level: 'error', message: { text: `A query out of texts in ${path}` }, locations: [{ physicalLocation: { artifactLocation: { uri: path }, region: { startLine: line } } }], ...more })
const sarif = (results: object[], run: object = {}, tool = 'Made-up Scanner') => ({
  version: '2.1.0', runs: [{ tool: { driver: { name: tool, rules: [{ id: 'sqli', shortDescription: { text: 'A query out of texts' }, properties: { tags: ['security', 'external/cwe/cwe-089'], 'security-severity': '8.8' } }] } }, results, ...run }],
})

beforeAll(async () => {
  f = await findingsWorld('findings-files')
})
afterAll(() => f?.close())
beforeEach(async () => {
  await f.anew()
  f.after(61_000)
})

describe('a file of a scanner', () => {
  test('comes in under the name of the tool, and the same file again adds nothing', async () => {
    const content = sarif([result('src/a.ts', 4), result('src/b.ts', 9)])
    expect((await send(content)).body).toEqual({ sources: ['Made-up Scanner'], found: 2, added: 2, back: 0, gone: 0, quiet: 0, leftOut: 0 })
    expect((await send(content)).body).toMatchObject({ found: 2, added: 0, gone: 0 })
    expect((await list()).map((r) => [r.kind, r.severity, r.path, r.startLine, r.foundBy])).toEqual([
      ['sql_injection', 'high', 'src/b.ts', 9, [{ kind: 'scanner', name: 'Made-up Scanner', ref: null }]], ['sql_injection', 'high', 'src/a.ts', 4, [{ kind: 'scanner', name: 'Made-up Scanner', ref: null }]],
    ].sort((a, b) => (String(a[2]) < String(b[2]) ? 1 : -1)) as never)
    const rows = [...(await f.w.t.admin`select action, details from audit_events where org_id = ${f.org} and target_id = ${f.repository} order by id`)]
    expect(rows[0]).toEqual({ action: 'security.findings_taken', details: { source: 'scanner:Made-up Scanner', branch: 'main', whole: false, found: 2, added: 2, back: 0, gone: 0 } })
  })

  test('twice at the same moment: one entry for each', async () => {
    const content = sarif([result('src/a.ts', 4), result('src/b.ts', 9)])
    const answers = await Promise.all([1, 2, 3, 4].map(() => send(content)))
    expect([answers.map((a) => a.status), answers.reduce((n, a) => n + a.body.added, 0), (await list()).length]).toEqual([[200, 200, 200, 200], 2, 2])
  })

  test('the whole result closes what is not there any more; a part does not, and a tool that broke off does not', async () => {
    await send(sarif([result('src/a.ts', 4), result('src/b.ts', 9)]))
    f.after(DAY)
    expect((await send(sarif([result('src/a.ts', 4)]))).body.gone).toBe(0)
    expect((await send(sarif([result('src/a.ts', 4)], { invocations: [{ executionSuccessful: false }] }), '&whole=true')).body.gone).toBe(0)
    // without results nothing was looked at, and a list that is none is no empty one
    for (const results of [undefined, null]) expect((await send(sarif([], { results }), '&whole=true')).body.gone).toBe(0)
    expect((await send(sarif([], { results: 'none' }), '&whole=true')).status).toBe(400)
    expect((await send(sarif([result('src/a.ts', 4)]), '&whole=true')).body.gone).toBe(1)
    expect((await list()).map((r) => [r.path, r.state]).sort()).toEqual([['src/a.ts', 'new'], ['src/b.ts', 'repaired']])
    // another tool closes nothing of this one
    f.after(DAY)
    expect((await send(sarif([], {}, 'Other Scanner'), '&whole=true')).body.gone).toBe(0)
  })

  test('two runs of one tool are one look, and two tools on the same line one entry that names both', async () => {
    const [js, py] = [sarif([result('src/a.ts', 4)]), sarif([result('src/b.py', 9)])]
    expect((await send({ ...js, runs: [...js.runs, ...py.runs] }, '&whole=true')).body).toMatchObject({ found: 2, added: 2, gone: 0 })
    expect((await send(sarif([result('src/a.ts', 4)], {}, 'Other Scanner'))).body).toMatchObject({ found: 1, added: 0 })
    expect((await list('&state=all&query=a.ts'))[0]!.foundBy.map((s) => s.name)).toEqual(['Made-up Scanner', 'Other Scanner'])
  })

  test('on a branch and at a commit: by the address, by the file, and else the default branch', async () => {
    const places = async () => [...(await f.w.t.admin`select p.branch, p.commit_sha as commit from security_finding_places p join security_findings s on s.id = p.finding_id where s.repository_id = ${f.repository} order by p.first_seen_at, p.branch`)]
    await send(sarif([result('src/a.ts', 4)], { versionControlProvenance: [{ repositoryUri: 'https://git.example.test/x', branch: 'refs/heads/feature/a', revisionId: 'c'.repeat(40) }] }))
    await send(sarif([result('src/a.ts', 4)]), `&branch=release/1&commit=${'d'.repeat(40)}`)
    await send(sarif([result('src/a.ts', 4)]))
    expect((await places()).sort((a, b) => (a.branch < b.branch ? -1 : 1))).toEqual([{ branch: 'feature/a', commit: 'c'.repeat(40) }, { branch: 'main', commit: null }, { branch: 'release/1', commit: 'd'.repeat(40) }])
    expect(await list()).toHaveLength(1)
  })

  test('a report of before a repair opens nothing again', async () => {
    const old = sarif([result('src/a.ts', 4)], { invocations: [{ executionSuccessful: true, endTimeUtc: new Date(f.w.clock.now).toISOString() }] })
    await send(old)
    f.after(DAY)
    await send(sarif([]), '&whole=true')
    expect((await send(old)).body).toMatchObject({ added: 0, back: 0 })
    expect((await list()).map((r) => r.state)).toEqual(['repaired'])
  })

  test('paths of a build server, a key in the lines, and signs of every kind', async () => {
    const key = `AKIA${'Q7Z3X8W2V6T1R9PD'}`
    await send(sarif([
      result(`file:///home/runner/work/${(await f.w.t.admin`select split_part(full_name, '/', 2) as name from repositories where id = ${f.repository}`)[0].name}/x/../src/pay.ts`, 3, {
        ruleId: 'secret', message: { text: `The key ${key} <b>stands</b> here 🧨 مرحبا\u0000` },
        locations: [{ physicalLocation: { artifactLocation: { uri: 'src/pay.ts' }, region: { startLine: 3, snippet: { text: `const key = "${key}"` } } } }],
      }),
    ]))
    const [row] = await list()
    expect(row!.path).toBe('src/pay.ts')
    const kept = [...(await f.w.t.admin`select to_jsonb(f)::text as row from security_findings f where repository_id = ${f.repository}`)].map((r) => r.row).join()
    expect([kept.includes(key), kept.includes('<b>stands</b> here 🧨 مرحبا')]).toEqual([false, true])
    for (const format of ['csv', 'sarif']) expect((await file(`format=${format}`)).text).not.toContain(key)
  })

  test('the files of five real scanners: everything they found, once, also when they come again', async () => {
    let wanted = 0
    for (const again of [false, true]) {
      for (const [name, results] of [['bandit', 9], ['ruff', 9], ['flawfinder', 9], ['gosec', 34], ['zizmor', 8]] as const) {
        const { status, body } = await send(await Bun.file(new URL(`./fixtures/${name}.sarif`, import.meta.url)).json())
        expect([name, status, body.found, body.gone, body.leftOut]).toEqual([name, 200, results, 0, 0])
        if (again) expect([name, body.added]).toEqual([name, 0])
        else wanted += body.added
      }
      expect(await list()).toHaveLength(wanted)
    }
  })

  test('what is no such file is refused with the reason, and nothing comes in', async () => {
    const raw = async (body: Uint8Array | string, type: string) => {
      const response = await f.w.fetch(`${BASE}${at(`/file?repositoryId=${f.repository}`)}`, { method: 'POST', headers: { ...authHeaders(P().editor, new URL(BASE).origin), 'content-type': type }, body: body as string })
      return [response.status, await response.text()] as const
    }
    expect((await raw('{"version":', 'application/json'))[1]).toContain('is not JSON in UTF-8')
    expect((await raw(JSON.stringify({ version: '2.0.0', runs: [] }), 'application/sarif+json'))[1]).toContain('must be SARIF 2.1.0')
    expect((await raw('x', 'text/plain'))[0]).toBe(415)
    expect((await raw('', 'application/json'))[0]).toBe(400)
    expect((await raw(new Uint8Array(20 * 1024 * 1024 + 1).fill(32), 'application/json'))[0]).toBe(413)
    expect((await send(sarif([]), `&commit=nonsense`)).status).toBe(400)
    expect((await f.w.call(P().editor, 'POST', at('/file'), sarif([]))).status).toBe(400)
    expect((await f.w.call(P().editor, 'POST', at(`/file?repositoryId=${Bun.randomUUIDv7()}`), sarif([]))).status).toBe(404)
    const tooMany = await send(sarif(Array.from({ length: 10_001 }, (_, i) => result(`src/${i}.ts`, 1))))
    expect([tooMany.status, tooMany.body.error.code]).toEqual([422, 'limit_reached'])
    expect(await list()).toEqual([])
  })
})

describe('the list as a file', () => {
  test('written out as SARIF and taken in again: not one entry more, and no state is another one', async () => {
    const files = { 'src/größe/orders.ts': weakFile('orders', 20), 'src/users.ts': weakFile('users', 20) }
    await f.take(scan(files))
    await f.take([{ title: 'left-pad 1.0.0 has a known weakness', severity: 'critical', path: 'package-lock.json', dependency: { ecosystem: 'npm', name: 'left-pad', version: '1.0.0', fixedIn: null }, advisories: ['CVE-2026-1234'] }], { whole: null })
    const rows = await list()
    await say(rows[1]!, 'confirmed')
    await say(rows[2]!, 'not_a_problem', { reason: 'It is made up.' })
    await say(rows[3]!, 'accepted', { reason: 'Later', until: new Date(f.w.clock.now + 5 * DAY).toISOString().slice(0, 10) })
    await say(rows[4]!, 'repaired')
    const before = (await list()).map((r) => [r.id, r.state, r.version, r.foundBy.length])
    expect(before).toHaveLength(41)
    const written = await file('format=sarif&state=all')
    expect([written.headers.get('content-type'), written.headers.get('cache-control'), written.headers.get('content-disposition')]).toEqual(['application/sarif+json', 'private, no-store', expect.stringMatching(/''[a-z0-9-]+-security-findings-\d{4}-\d\d-\d\d\.sarif/)])
    f.after(DAY)
    for (const whole of ['false', 'true']) {
      const taken = await send(written.body, `&whole=${whole}`)
      expect([taken.status, taken.body]).toEqual([200, { sources: ['Nexgile'], found: 41, added: 0, back: 0, gone: 0, quiet: 0, leftOut: 0 }])
    }
    expect((await list()).map((r) => [r.id, r.state, r.version, r.foundBy.length])).toEqual(before)
    // into another repository of the organisation: it says that these are of another one
    await f.anew()
    expect((await send(written.body)).body).toMatchObject({ found: 0, added: 0, leftOut: 41 })
  })

  test('a file of ours that another installation wrote comes in like the file of a scanner', async () => {
    await f.take(scan({ 'src/users.ts': weakFile('users', 3) }))
    const { body } = await file('format=sarif')
    for (const one of body.runs[0].results) one.partialFingerprints['nexgileFinding/v1'] = Bun.randomUUIDv7()
    await f.anew()
    body.runs[0].versionControlProvenance[0].repositoryUri = 'https://git.example.test/somewhere/else'
    expect((await send(body)).body).toMatchObject({ found: 3, added: 3 })
    expect((await list())[0]).toMatchObject({ kind: 'sql_injection', cwe: [89], severity: 'high', foundBy: [{ kind: 'scanner', name: 'Nexgile' }] })
  })

  test('as a table: with the words of the page, no formula, and the filter of the list', async () => {
    await f.take([
      { cwe: [89], title: '=HYPERLINK("https://evil.example.test")', description: 'Two\nlines, "with" quotes', path: 'src/a.ts', startLine: 4, severity: 'high' }, { cwe: [79], title: 'Größe 🧨', path: 'src/b.ts', startLine: 5, severity: 'low' },
    ])
    const csv = await file('format=csv&severity=high&separator=semicolon')
    expect(csv.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    const lines = csv.text.replace(/^\uFEFF/, '').split('\r\n')
    expect(lines[0]).toStartWith('Severity;Finding;Kind;CWE;Repository;File;Line;')
    expect(lines[1]).toStartWith(`High;"'=HYPERLINK(""https://evil.example.test"")";A database query that a person can change;CWE-89;acme/shop-`)
    expect(csv.text).toContain('"Two\nlines, ""with"" quotes"')
    expect(csv.text).toMatch(/http:\/\/localhost:8080\/o\/[^/]+\/agents\/security\/[0-9a-f-]{36}\r\n$/)
    expect(csv.text).not.toContain('Größe')
    expect((await file('format=csv')).text).toContain('Größe 🧨')
    const exported = [...(await f.w.t.admin`select details from audit_events where org_id = ${f.org} and action = 'security.findings_exported' order by id desc limit 2`)].map((r) => r.details)
    expect(exported).toEqual([{ format: 'csv', findings: 2, repositories: 1 }, { format: 'csv', findings: 1, repositories: 1 }])
    // a person gets times that the spreadsheet can sort, by their own clock
    const here = (await file('format=csv&timeZone=Asia/Kolkata')).text
    expect(here).toContain(',First seen (Asia/Kolkata),Open since (Asia/Kolkata),Repaired on (Asia/Kolkata),Why,')
    expect(here).toMatch(/,\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,,/)
    expect(here).not.toMatch(/,\d{4}-\d\d-\d\dT/)
  })

  test('an empty list is a file too', async () => {
    expect((await file('format=sarif')).body).toEqual({ $schema: 'https://json.schemastore.org/sarif-2.1.0.json', version: '2.1.0', runs: [] })
    expect((await file('format=csv')).text.split('\r\n')).toHaveLength(2)
  })
})
