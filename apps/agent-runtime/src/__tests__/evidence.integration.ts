/** What the record of an area shows for the rules of a standard (GRD-1): counts, exceptions with their runs, who changed what, and the archive for an auditor. */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { PROOF_IDS } from '@nexgile/agent-spec/content-rules'
import { evidenceArchive } from '@nexgile/agent-runtime/evidence'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { ManualClock } from '@nexgile/agent-runtime/testing'
import { unzipSync } from 'fflate'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { addEvents, recordedRun, scopeOf } from './recorded-run.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const PATH = '/api/v1/areas/finance/evidence'
let t: TestInstallation
let program: Program
let clock: ManualClock
let ada: TestCaller
let max: TestCaller
let run: string
beforeAll(async () => {
  t = await createInstallation(withFeatures('organization_rules'))
  // eleven at night in Berlin, where it is tomorrow in an hour
  clock = new ManualClock(new Date('2027-01-31T22:00:00Z'))
  program = await t.start({ clock, parts: () => [] })
  ada = await addPerson(program, 'Ada Okoro', { finance: ['administrator'] })
  max = await addPerson(program, 'Max Bauer', { finance: ['auditor'] })
  run = await recordedRun(program)
  await addEvents(program, await scopeOf(program, run), [{ type: 'action.unknown', v: 1, requestKey: 'pay', attemptId: 'pay-1', problem: { code: 'timeout', message: 'The bank said nothing.' } }])
})
afterAll(() => t.drop())

const ask = async (query = '', who = ada, path = PATH) => await call(program, who, 'GET', `${path}${query}`)
const event = (type: string, details: Record<string, string | number | string[]>, by: { kind: 'person'; id: string } | { kind: 'system' } = { kind: 'person', id: ada.id }) =>
  program.runtime.store.inArea('finance', (tx) => addAreaEvent(tx, clock, { type, v: 1, actor: by, details }))
const countOf = (body: { counts: Array<{ kind: string; count: number; exceptions: number | null }> }, kind: string) => body.counts.find((one) => one.kind === kind)
const files = async (query: string, who = max): Promise<{ [name: string]: string }> => {
  const answer = await fetch(`${program.url}${PATH}/files?${query}`, { headers: who.headers })
  expect([answer.status, answer.headers.get('content-type')]).toEqual([200, 'application/zip'])
  expect(answer.headers.get('content-disposition')).toMatch(/^attachment; filename="evidence-finance-\d{4}-\d\d-\d\d-\d{4}-\d\d-\d\d\.zip"$/)
  const bytes = unzipSync(new Uint8Array(await answer.arrayBuffer()))
  // each file that the list names has the digest that stands there
  const listed = new TextDecoder().decode(bytes.SHA256SUMS).trim().split('\n').map((line) => line.split('  '))
  expect(listed.map(([, name]) => name).sort()).toEqual(Object.keys(bytes).filter((name) => name !== 'SHA256SUMS').sort())
  for (const [digest, name] of listed) expect(createHash('sha256').update(bytes[name!]!).digest('hex'), name!).toBe(digest!)
  return Object.fromEntries(Object.entries(bytes).map(([name, its]) => [name, new TextDecoder('utf-8', { ignoreBOM: true }).decode(its)]))
}

describe('the counts of a time', () => {
  test('without a time: this month, in the time zone of the area, with every kind', async () => {
    const { body } = await ask()
    expect(body).toMatchObject({ timeZone: 'Europe/Berlin', from: '2027-01-01', to: '2027-01-31', today: '2027-01-31' })
    expect(body.counts.map((one: { kind: string }) => one.kind)).toEqual([...PROOF_IDS])
    expect(countOf(body, 'faults')).toMatchObject({ exceptions: 1 })
    expect(countOf(body, 'runs')).toMatchObject({ exceptions: null })
    // the last day alone has the same; the day before has none
    expect(countOf((await ask('?from=2027-01-31&to=2027-01-31')).body, 'faults')).toMatchObject({ exceptions: 1 })
    expect(countOf((await ask('?from=2027-01-30&to=2027-01-30')).body, 'faults')).toEqual({ kind: 'faults', count: 0, exceptions: 0 })
    // only a last day: from the first of its month
    expect((await ask('?to=2026-12-05')).body).toMatchObject({ from: '2026-12-01', to: '2026-12-05', today: '2027-01-31' })
  })

  test('a time that is none, or too long, says so at its field', async () => {
    const wrong = async (query: string) => {
      const { status, body } = await ask(query)
      return [status, body.error.fields[0].field]
    }
    expect(await wrong('?from=2027-01-02&to=2027-01-01')).toEqual([400, 'from'])
    expect(await wrong('?from=2025-12-27&to=2027-01-31')).toEqual([400, 'from'])
    expect((await ask('?from=2025-12-28&to=2027-01-31')).status).toBe(200)
    expect(await wrong('?from=2027-02-30')).toEqual([400, 'from'])
    expect(await wrong('?to=yesterday')).toEqual([400, 'to'])
    for (const list of ['exceptions', 'changes', 'files']) expect((await ask(`/${list}?from=2027-01-02&to=2027-01-01`)).status, list).toBe(400)
  })
})

describe('the exceptions', () => {
  test('each with its run, by the name that it has everywhere', async () => {
    const { body } = await ask('/exceptions', max)
    expect(body).toEqual({ exceptions: [{ kind: 'faults', at: expect.any(String), run: { id: run, caseKey: expect.any(String), subject: null }, number: expect.any(Number), about: 'pay' }], next: null })
    expect((await ask('/exceptions?kind=texts', max)).body.exceptions).toEqual([])
    expect((await ask('/exceptions?kind=runs', max)).status).toBe(400)
  })

  test('page by page, each once, and a place that no list has given is refused', async () => {
    for (let n = 0; n < 5; n++) await event('settings_file.changed', { file: 'x', before: 'y', changed: [`fact_${n}`, 'idle_minutes'] }, { kind: 'system' })
    await event('release.activated', { package: 'refund', version: '1.4.0', releaseId: 'r', tests: ['no_report'], reason: 'In a hurry' })
    const seen: string[] = []
    let next: string | null = null
    do {
      const { body } = await ask(`/exceptions?limit=2${next === null ? '' : `&before=${encodeURIComponent(next)}`}`)
      seen.push(...body.exceptions.map((one: { about: string }) => one.about))
      next = body.next
    } while (next !== null)
    expect(seen).toHaveLength(7)
    expect(new Set(seen)).toEqual(new Set(['pay', 'refund 1.4.0: no_report', ...[0, 1, 2, 3, 4].map((n) => `fact_${n}, idle_minutes`)]))
    for (const place of ['x', '2027-01-01T00:00:00.000Z~x', '2027-01-01T00:00:00.000Z~runs/1/', `2027-01-01T00:00:00.000Z~faults/${'9'.repeat(12)}/`]) expect((await ask(`/exceptions?before=${encodeURIComponent(place)}`)).status, place).toBe(400)
  })
})

describe('who changed what', () => {
  test('every kind of change in words of names, and never a value', async () => {
    await clock.advance(3 * 3_600_000)
    const key = await addKey(program, 'finance', 'auditor', { name: 'Nightly import' })
    const by = { kind: 'person', id: ada.id } as const
    await event('role.given', { person: max.id, role: 'operator', source: 'hand', reason: 'Stands in for Lea' }, by)
    await event('key.created', { id: key.id, name: 'Nightly import', role: 'auditor' }, by)
    await event('connection.secret_stored', { connection: 'crm', version: 2 }, by)
    await event('channel.secret_removed', { channel: 'slack', name: 'bot_token' }, by)
    await event('setting.changed', { number: 7, name: 'models.main', value: 'digest-of-the-value', reason: 'Cheaper' }, by)
    await event('encryption_key.changed', { key: 'k2027', before: 'k2026' }, { kind: 'system' })
    await event('organization_rules.taken', { number: 4, organization: 'Acme', by: 'studio', reason: 'x' }, { kind: 'system' })
    await event('organization_rules.ended', { by: 'server:ops', reason: 'Moved' }, { kind: 'system' })
    const { body } = await ask('/changes?from=2027-02-01&to=2027-02-28', max)
    const person = { kind: 'person', name: 'Ada Okoro' }
    expect(body.changes.map(({ kind, by, about, more, reason }: Record<string, unknown>) => [kind, by, about, more, reason])).toEqual([
      ['rules_ended', { kind: 'server', name: 'ops' }, null, null, 'Moved'], ['rules', { kind: 'studio', name: null }, 'Acme', '4', 'x'], ['encryption_key', { kind: 'program', name: null }, null, 'k2027', null],
      ['setting', person, 'models.main', '7', 'Cheaper'], ['secret_removed', person, 'slack', 'bot_token', null], ['secret_given', person, 'crm', null, null], ['key_made', person, 'Nightly import', 'auditor', null],
      ['role_given', person, 'Max Bauer', 'operator', 'Stands in for Lea'],
    ])
    expect(JSON.stringify(body)).not.toContain('digest-of-the-value')
    const kinds = async (group: string) => (await ask(`/changes?from=2027-02-01&group=${group}`)).body.changes.map(({ kind }: { kind: string }) => kind)
    expect([await kinds('roles'), await kinds('keys'), await kinds('settings')]).toEqual([['role_given'], ['encryption_key', 'secret_removed', 'secret_given', 'key_made'], ['rules_ended', 'rules', 'setting']])
    expect((await ask('/changes?group=runs')).status).toBe(400)
    const first = (await ask('/changes?from=2027-02-01&limit=3')).body
    const second = (await ask(`/changes?from=2027-02-01&limit=5&before=${encodeURIComponent(first.next)}`)).body
    expect([...first.changes, ...second.changes]).toEqual(body.changes)
    expect(second.next).toBeNull()
    expect((await ask('/changes?before=2027-01-01T00:00:00.000Z~x')).status).toBe(400)
  })
})

describe('the archive', () => {
  test('has each file with its digest, and says what happened, by whom and where the run is', async () => {
    const all = await files('from=2027-01-01&to=2027-02-28')
    expect(Object.keys(all).sort()).toEqual(['README.txt', 'SHA256SUMS', 'changes.csv', 'counts.csv', 'days.csv', 'exceptions.csv', 'keys.csv', 'requests.csv', 'roles.csv'])
    expect(all['README.txt']).toContain('From 2027-01-01 to 2027-02-28, in the time zone Europe/Berlin.')
    expect(all['README.txt']).toContain('by Max Bauer')
    expect(all['README.txt']).toContain('record check --area finance')
    expect(all['counts.csv']).toContain('\ufeffKind,How many,Exceptions\r\n')
    expect(all['exceptions.csv']).toContain(`,"Faults, and what followed",pay,${run},`)
    expect(all['exceptions.csv']).toContain(`/areas/finance/runs/${run}\r\n`)
    expect(all['changes.csv']).toContain(',Role given,Max Bauer,operator,Ada Okoro,Stands in for Lea,')
    expect(all['changes.csv']).toContain(',Rules of the organization ended,,,At the server: ops,Moved,')
    expect(all['roles.csv']).toMatch(/\r\nMax Bauer,[^,]*,auditor,/)
    expect(all['keys.csv']).toContain('Nightly import,')
    // a line for each day, also for those on which nobody looked
    expect(all['days.csv']!.trim().split('\r\n')).toHaveLength(1 + 59)
    expect(JSON.stringify(all)).not.toContain('digest-of-the-value')
    expect(t.lines.filter(({ event }) => event === 'evidence_saved').at(-1)).toMatchObject({ area: 'finance', from: '2027-01-01', to: '2027-02-28', by: max.id })
  })

  test('in German with semicolons, for a time in which nothing was', async () => {
    const all = await files('from=2026-06-01&to=2026-06-30&language=de&separator=semicolon')
    expect(all['README.txt']).toContain('Von 2026-06-01 bis 2026-06-30, in der Zeitzone Europe/Berlin.')
    expect(all['counts.csv']).toContain('\ufeffArt;Wie oft;Ausnahmen\r\n')
    for (const name of ['exceptions.csv', 'changes.csv', 'keys.csv', 'requests.csv']) expect(all[name]!.trim().split('\r\n'), name).toHaveLength(1)
    expect((await ask('/files?language=fr')).status).toBe(400)
  })

  test('no name becomes a formula of a spreadsheet, and a table that is too long says where it ends', async () => {
    await event('setting.changed', { number: 8, name: 'usage', reason: '=HYPERLINK("https://example.test";"x")' })
    const all = await files('from=2027-02-01&to=2027-02-28')
    expect(all['changes.csv']).toContain(`,"'=HYPERLINK(""https://example.test"";""x"")",`)
    const question = { area: { id: 'finance', name: 'Finance', timeZone: 'Europe/Berlin', settings: {} }, from: '2027-02-01', to: '2027-02-28', at: clock.now(), by: null, language: 'en', separator: 'comma', runPage: (id: string) => id, mostLines: 3 } as const
    const pieces: Uint8Array[] = []
    for await (const piece of evidenceArchive(program.runtime.store, question)) pieces.push(piece)
    const cut = unzipSync(Buffer.concat(pieces))
    expect(new TextDecoder().decode(cut['changes.csv']).trim().split('\r\n')).toHaveLength(1 + 3)
    const readme = new TextDecoder().decode(cut['README.txt'])
    expect([readme.includes('changes.csv ends after 3 lines.'), readme.includes('keys.csv ends'), readme.includes(' by ')]).toEqual([true, false, false])
  })
})

test('only administrators and auditors read it, and it is nowhere without the switch', async () => {
  const lea = await addPerson(program, 'Lea', { finance: ['operator', 'builder', 'approver'], sales: ['auditor'] })
  for (const path of ['', '/exceptions', '/changes', '/files']) expect((await ask(path, lea)).status, path).toBe(403)
  // what stands in one area is not in another
  expect((await ask('/changes?from=2027-01-01', lea, '/api/v1/areas/sales/evidence')).body).toEqual({ changes: [], next: null })
  const off = await t.start({ clock, parts: () => [] }, t.settings((text) => text.replace(/^ +features: .*\n/gm, ''), 'as-written'))
  expect((await call(off, ada, 'GET', PATH)).status).toBe(404)
}, 60_000)
