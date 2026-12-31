/** Runs are found with "or" and "not", by tokens, conversations, scores and more (SEE-2, #2195), through HTTP. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomFrom } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { type Known, knownRuns, type MadeUpFilter, madeUpFilters, meantRows, SORTS } from './found-runs.ts'
import { recordedRun } from './recorded-run.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

let t: TestInstallation
let program: Program
let known: Known[]
let auditor: TestCaller
let employee: TestCaller

beforeAll(async () => {
  t = await createInstallation(withFeatures('runs'))
  program = await t.start({ parts: () => [] })
  auditor = await addPerson(program, 'auditor', { finance: ['auditor'] })
  employee = await addPerson(program, 'employee', { finance: ['employee'] })
  known = await knownRuns(t, program, { person: employee.id })
}, 60_000)
afterAll(() => t?.drop())

const get = (path: string, caller = auditor, area = 'finance') => call(program, caller, 'GET', `/api/v1/areas/${area}${path}`)
const answer = async (path: string, caller = auditor) => {
  const { status, body } = await get(path, caller)
  expect([path, status, body.error?.message]).toEqual([path, 200, undefined])
  return body
}

const answerIn = async (area: string, path: string, caller: TestCaller) => (await get(path, caller, area)).body
/** All rows, page by page. */
async function everyRow(query: string, caller = auditor, limit = 200) {
  const rows: any[] = []
  const pages: any[] = []
  for (let after = ''; pages.length < 100; ) {
    const page = await answer(`/runs/rows?${query}&limit=${limit}${after && `&after=${encodeURIComponent(after)}`}`, caller)
    pages.push(page)
    rows.push(...page.rows)
    if (page.next === null) return { rows, pages }
    after = page.next
  }
  throw new Error('these pages have no end')
}
const BY = ['run', 'conversation', 'case'] as const
const unique = (all: ReadonlyArray<string | null | undefined>): string[] => [...new Set(all.filter((one) => typeof one === 'string'))].sort()

describe('200 filters that nobody has thought of', () => {
  const COUNT = 200
  test('mean the same runs in the list and in the numbers above it, for whoever sees all of them and for whoever sees their own', async () => {
    const filters = madeUpFilters(known)
    let some = 0
    for (let index = 0; index < COUNT; index++) {
      const { query, means } = filters.next().value as MadeUpFilter
      const [who, seesAll] = index % 4 === 3 ? [employee, false] : [auditor, true]
      const runs = means(seesAll)
      if (runs.length > 0 && runs.length < known.length) some++
      const words = new URLSearchParams(query).toString()
      const list = await answer(`/runs?${words}&limit=200`, who)
      expect({ query, seesAll, ids: list.runs.map(({ id }: { id: string }) => id) }).toEqual({ query, seesAll, ids: runs.map(({ id }) => id) })
      const numbers = await answer(`/runs/numbers?${words}`, who)
      expect({ query, runs: numbers.runs, errors: numbers.errors, cost: Number(numbers.costUsd) }).toEqual({ query, runs: runs.length, errors: runs.filter(({ state }) => state === 'failed' || state === 'overdue').length, cost: Math.round(runs.reduce((sum, { costUsd }) => sum + costUsd, 0) * 1000) / 1000 })
    }
    // most of them find some of the runs and not all: otherwise this would say little
    expect(some).toBeGreaterThan(COUNT / 2)
  }, 120_000)
})

describe('the rows of a table', () => {
  test('are those of the runs that 200 filters find, by run, by conversation and by case, in the order of each number, whatever the size of a page is', async () => {
    const filters = madeUpFilters(known, 7)
    const { below, pick } = randomFrom(8)
    const seen = new Set<string>()
    for (let index = 0; index < 200; index++) {
      const { query, means } = filters.next().value as MadeUpFilter
      const [who, seesAll] = index % 4 === 3 ? [employee, false] : [auditor, true]
      const [by, order] = [BY[index % 3]!, pick(['desc', 'desc', 'asc'] as const)]
      const sort = pick(SORTS.filter((one) => seesAll || !['cost', 'saved', 'score'].includes(one)))
      const meant = meantRows(means(seesAll), by, sort, order)
      const words = new URLSearchParams({ ...query, rows: by, sort, order }).toString()
      const { rows, pages } = await everyRow(words, who, 1 + below(40))
      expect({ words, keys: rows.map(({ id }) => id) }).toEqual({ words, keys: meant.map(({ key }) => key) })
      if (meant.length > 1) seen.add(`${by} ${sort}`)
      for (const [place, { runs, number }] of meant.entries()) {
        const row = rows[place]
        const every = known.filter(({ caseId, isOwn }) => caseId === runs[0]!.caseId && (seesAll || isOwn))
        expect({ words, runs: row.runs, of: row.of, errors: row.errors, newest: row.run.id, firstAt: row.firstAt, lastAt: row.lastAt, numbers: row.numbers, files: row.files })
          .toEqual({ words, runs: runs.length, of: every.length, errors: number('errors'), newest: runs[0]!.id, firstAt: runs.at(-1)!.at.toISOString(), lastAt: runs[0]!.at.toISOString(), numbers: Object.fromEntries(Object.keys(row.numbers).map((name) => [name, number(name as 'worked')])), files: runs.reduce((sum, { files }) => sum + files, 0) })
        expect([row.agents.map(({ package: name, id }: any) => `${name}/${id}`).sort(), row.tools.map(({ id }: any) => id).filter((id: string, at: number, all: string[]) => all.indexOf(id) === at).sort(), row.models.toSorted(), row.errorCodes.toSorted(), row.channels.toSorted(), row.languages.toSorted(), row.packages.map(({ id }: any) => id).sort()])
          .toEqual([unique(runs.flatMap((run) => run.agents.map((id) => `${run.package}/${id}`))), unique(runs.flatMap(({ tools }) => tools)), unique(runs.map(({ model }) => model)), unique(runs.map(({ error }) => error)), unique(runs.map(({ talk }) => talk?.channel)), unique(runs.map(({ talk }) => talk?.language)), unique(runs.map((run) => run.package))])
        expect([row.untold.includes('tokens'), row.untold.includes('tokens_thinking'), row.untold.includes('worked')]).toEqual([runs.some(({ tokens }) => tokens === null), runs.some(({ tokens }) => (tokens?.thinking ?? null) === null), runs.some(({ workedMs }) => workedMs === null)])
        const shown = [row.costUsd === null ? null : Number(row.costUsd), row.savedUsd === null ? null : Number(row.savedUsd), row.score, row.marks, row.tags.toSorted(), row.people.map(({ id }: any) => id), row.costCentres.map(({ id }: any) => id).sort(), row.startedBy.map(({ kind }: any) => kind)]
        // whoever has only a role that a package names learns nothing of these
        expect(shown).toEqual(seesAll
          ? [number('cost'), number('saved'), number('score'), { good: runs.filter(({ marks }) => marks.includes('good')).length, bad: runs.filter(({ marks }) => marks.includes('bad')).length }, unique(runs.flatMap(({ tags }) => tags)), runs.some(({ isOwn }) => isOwn) ? [employee.id] : [], unique(runs.map(({ centre }) => centre)), ['event']]
          : [null, null, null, null, [], [], [], []])
        expect(row.conversation === null ? null : [row.conversation.id, row.conversation.isMine, row.conversation.person]).toEqual(runs[0]!.talk === null ? null : [runs[0]!.talk.id, !seesAll, seesAll ? 'employee' : null])
      }
      expect([pages[0].outside, pages.slice(1).filter(({ outside }) => outside !== null)]).toEqual([by === 'conversation' ? means(seesAll).filter(({ talk }) => talk === null).length : null, []])
    }
    // each kind of row was there in nearly every order, and with more than one row
    expect(seen.size).toBeGreaterThan(35)
  }, 240_000)

  test('stay as they were when the first page was read: runs that begin while somebody goes on are in none of its pages, and no row is missing or comes twice', async () => {
    const mine = known.filter(({ state }) => state === 'done')
    for (const by of BY) for (const sort of ['at', 'cost', 'worked'] as const) {
      const query = `rows=${by}&sort=${sort}&state=done`
      const meant = meantRows(mine, by, sort)
      const rows: any[] = []
      const made: string[] = []
      for (let after = ''; ; ) {
        const page = await answer(`/runs/rows?${query}&limit=7${after && `&after=${encodeURIComponent(after)}`}`)
        rows.push(...page.rows)
        if (page.next === null) break
        after = page.next
        // one run for itself, and one in a conversation that is on a page to come, so its sums would be others
        const talk = meant.at(-1)!.runs[0]!
        const id = await recordedRun(program, { at: new Date(), release: { id: talk.release, package: 'refunds' } })
        await t.owner`update run_facts set case_id = ${talk.caseId}, cost_usd = 5, worked_ms = 1000000 where area_id = 'finance' and run_id = ${id}`
        made.push(id)
      }
      expect({ query, keys: rows.map(({ id }) => id), runs: rows.map(({ runs }) => runs) }).toEqual({ query, keys: meant.map(({ key }) => key), runs: meant.map(({ runs }) => runs.length) })
      // whoever looks again sees them all
      expect((await answer('/runs/rows?state=done&limit=200')).rows.slice(0, made.length).map(({ id }: any) => id)).toEqual(made.reverse())
      await t.owner.begin(async (sql) => {
        await sql`set local session_replication_role = replica`
        await sql`delete from run_facts where area_id = 'finance' and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(made)}::text::jsonb)))`
      })
    }
  }, 60_000)

  test('of a run that works keeps its place while somebody goes from page to page, with the time that it had at the first one', async () => {
    const [one] = known
    await t.owner`update run_facts set working_since = now() - interval '2 hours', worked_ms = 0 where area_id = 'finance' and run_id = ${one!.id}`
    try {
      const first = await answer('/runs/rows?sort=worked&limit=1')
      expect([first.rows[0].id, Math.round(first.rows[0].numbers.worked / 3_600_000)]).toEqual([one!.id, 2])
      await Bun.sleep(30)
      const again = await answer(`/runs/rows?sort=worked&limit=200&after=${encodeURIComponent(first.next)}`)
      expect(again.rows.map(({ id }: any) => id)).not.toContain(one!.id)
    } finally {
      await t.owner`update run_facts set working_since = null, worked_ms = ${one!.workedMs} where area_id = 'finance' and run_id = ${one!.id}`
    }
  })

  test('name their tools by how long all of their calls took together, the longest first, as the list has it of one run', async () => {
    const { runs } = await answer('/runs?limit=200&with=facts')
    const took = new Map<string, Array<{ id: string; tookMs: number }>>(runs.flatMap(({ id, facts }: any) => (facts === null ? [] : [[id, facts.tools]])))
    const { rows: alone } = await everyRow('rows=run')
    const seen = alone.filter(({ id }) => took.has(id))
    expect(seen.length).toBeGreaterThan(50)
    expect(took.size).toBeGreaterThan(50)
    for (const { id, tools } of seen) expect({ id, tools: tools.map((one: any) => [one.id, one.tookMs]) }).toEqual({ id, tools: took.get(id)!.map((one) => [one.id, one.tookMs]) })
    const { rows: cases } = await everyRow('rows=case')
    for (const { caseId, tools } of cases) {
      const sums = new Map<string, number>()
      for (const one of alone.filter((run) => run.caseId === caseId).flatMap((run) => run.tools.map((tool: any) => ({ key: `${tool.package}/${tool.id}`, ms: tool.tookMs })))) sums.set(one.key, (sums.get(one.key) ?? 0) + one.ms)
      expect(Object.fromEntries(tools.map((one: any) => [`${one.package}/${one.id}`, one.tookMs]))).toEqual(Object.fromEntries(sums))
      expect(tools.map(({ tookMs }: any) => tookMs)).toEqual(tools.map(({ tookMs }: any) => tookMs).toSorted((a: number, b: number) => b - a))
    }
  }, 60_000)

  test('by something that is not shown to a person are refused to them, and so is a page that nobody has given', async () => {
    for (const sort of ['cost', 'saved', 'score']) {
      const { status, body } = await get(`/runs/rows?sort=${sort}`, employee)
      expect([sort, status, body.error.reason, body.error.fields[0].field]).toEqual([sort, 403, 'not_shown', 'sort'])
    }
    expect((await get('/runs/rows?sort=tokens', employee)).status).toBe(200)
    const { next } = await answer('/runs/rows?limit=1')
    for (const [query, field] of [['after=1', 'after'], [`after=${encodeURIComponent(next.replace(/^\d{4}/, '2999'))}`, 'after'], [`after=${encodeURIComponent(next.replace('~~', '~1 or 1=1~'))}`, 'after'], ['sort=name', 'sort'], ['rows=person', 'rows'], ['order=up', 'order'], ['limit=201', 'limit'], ['moreTokensThan=x', 'moreTokensThan']] as const) {
      const { status, body } = await get(`/runs/rows?${query}`)
      expect([query, status, body.error.fields?.[0].field]).toEqual([query, 400, field])
    }
  })

  test('of another area say nothing of this one', async () => {
    const abroad = await addPerson(program, 'abroad', { sales: ['auditor'] })
    expect((await get('/runs/rows', abroad)).status).toBe(404)
    const { rows, outside, next } = await answerIn('sales', `/runs/rows?rows=conversation&conversation=${known.find(({ talk }) => talk)!.talk!.id}`, abroad)
    expect([rows, outside, next]).toEqual([[], 0, null])
  })
})

test('there is to choose from what the messages of these runs have, and for whoever sees only their own runs what theirs have', async () => {
  const sorted = (all: Array<string | null | undefined>) => [...new Set(all.filter((one) => one != null))].sort()
  const all = await answer('/runs/choices')
  expect([all.channels, all.languages]).toEqual([sorted(known.map(({ talk }) => talk?.channel)), sorted(known.map(({ talk }) => talk?.language))])
  const own = await answer('/runs/choices', employee)
  const theirs = known.filter(({ isOwn }) => isOwn)
  expect([own.channels, own.languages, own.tags]).toEqual([sorted(theirs.map(({ talk }) => talk?.channel)), sorted(theirs.map(({ talk }) => talk?.language)), []])
})

test('what cannot be asked is refused by the name of its field', async () => {
  for (const [query, field] of [['not=last', 'not'], ['mark=fine', 'mark'], ['has=file,-luck', 'has'], ['language=german', 'language'], ['moreTokensThan=', 'moreTokensThan'], ['agent=a,,b', 'agent'], ['scoreFrom=0', 'scoreFrom']] as const) {
    for (const route of ['/runs', '/runs/numbers']) {
      const { status, body } = await get(`${route}?${query}`)
      expect([route, query, status, body.error.fields?.[0].field]).toEqual([route, query, 400, field])
    }
  }
})

test('a view keeps them, and an area without the part `runs` knows none of them', async () => {
  const filter = { agent: 'refunds/clerk,letters/clerk', has: 'file,-wait', tag: 'a, b\nlate', not: 'tag', moreTokensThan: '4000' }
  const made = await call(program, auditor, 'POST', '/api/v1/areas/finance/run-views', { name: 'Two clerks', filter, isShared: true })
  expect([made.status, made.body.filter]).toEqual([201, filter])
  const without = await createInstallation(undefined, undefined, { off: ['runs'] })
  try {
    const plain = await without.start({ parts: () => [] })
    const person = await addPerson(plain, 'auditor', { finance: ['auditor'] })
    for (const query of ['moreTokensThan=1', 'state=done&not=state', 'package=a,b', 'conversation=c']) expect([query, (await call(plain, person, 'GET', `/api/v1/areas/finance/runs?${query}`)).body.error?.reason]).toEqual([query, 'feature_off'])
    expect((await call(plain, person, 'GET', '/api/v1/areas/finance/runs?package=refunds&state=done,failed')).status).toBe(200)
  } finally {
    await without.drop()
  }
})
