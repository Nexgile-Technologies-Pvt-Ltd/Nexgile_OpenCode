/** Runs are found with "or" and "not", by tokens, conversations, scores and more (SEE-2, #2195), through HTTP. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { type Known, knownRuns, type MadeUpFilter, madeUpFilters } from './found-runs.ts'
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
  const without = await createInstallation()
  try {
    const plain = await without.start({ parts: () => [] })
    const person = await addPerson(plain, 'auditor', { finance: ['auditor'] })
    for (const query of ['moreTokensThan=1', 'state=done&not=state', 'package=a,b', 'conversation=c']) expect([query, (await call(plain, person, 'GET', `/api/v1/areas/finance/runs?${query}`)).body.error?.reason]).toEqual([query, 'feature_off'])
    expect((await call(plain, person, 'GET', '/api/v1/areas/finance/runs?package=refunds&state=done,failed')).status).toBe(200)
  } finally {
    await without.drop()
  }
})
