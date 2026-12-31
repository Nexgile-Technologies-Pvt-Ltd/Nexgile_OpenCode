/** What can happen to the check of a database, on a PostgreSQL. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type DatabaseToProve, doorOfDatabase, openDatabaseToProve } from '../../../../proof/__tests__/to-prove/databases.ts'
import { Proof } from '../../../../proof/proof.ts'
import type { ProofReport, StepResult } from '../../../../proof/results.ts'
import { databasePlan, newPlace, statementsToDrop, statementsToMake } from '../index.ts'
import { openOnes, prove } from './round.ts'

let database: DatabaseToProve
beforeAll(async () => { database = await openDatabaseToProve('postgresql') })
afterAll(() => database.close())
const at = ({ results }: ProofReport, step: string): StepResult => results.find((one) => one.step === step)!
const schemas = async (): Promise<string[]> => ((await database.run(`select nspname from pg_namespace where nspname like 'nexgile_check_%'`)) as { rows: Array<{ nspname: string }> }).rows.map(({ nspname }) => nspname)

describe('where it may make nothing', () => {
  test('it reads the types without a table, and says what it could not try', async () => {
    const { door, close } = doorOfDatabase(database)
    const report = await new Proof(databasePlan({ door, place: null, close })).run()
    expect(report.results.filter(({ state }) => state === 'differs' || state === 'refused')).toEqual([])
    expect(new Set(Object.values(openOnes(report.results)))).toEqual(new Set(['no_place']))
    expect(report.results.filter(({ step, state }) => step === 'type' && state === 'works').length).toBeGreaterThan(8)
    expect(report).toMatchObject({ isWhole: false, made: 0, takenAway: 0, left: [] })
  }, 60_000)

  test('a schema that the administrator has made with our statements: it is read, and stays', async () => {
    const name = newPlace()
    const reader = 'user' in database.settings ? String(database.settings.user) : ''
    for (const statement of statementsToMake({ system: 'postgresql', name, reader })) await database.run(statement)
    try {
      const { door, close } = doorOfDatabase(database)
      const report = await new Proof(databasePlan({ door, place: { name, isMade: false }, close })).run()
      expect(openOnes(report.results)).toEqual({})
      expect(report).toMatchObject({ made: 0, takenAway: 0, left: [] })
      expect(await schemas()).toContain(name)
    } finally {
      for (const statement of statementsToDrop({ system: 'postgresql', name })) await database.run(statement)
    }
  }, 120_000)
})

test('a login that may change something is named as a mistake of the setup, and the check goes on without writing with it', async () => {
  const { door, close } = doorOfDatabase({ settings: database.setup.settings, password: database.setup.password })
  const asked: string[] = []
  const report = await new Proof(databasePlan({ door: { ...door, read: (read, signal) => { asked.push(JSON.stringify(read.operation)); return door.read(read, signal) } }, place: null, close })).run()
  expect(at(report, 'rights')).toMatchObject({ state: 'differs', differs: [{ what: 'right' }] })
  expect(report.results.filter(({ step, state }) => step === 'type' && state === 'works').length).toBeGreaterThan(8)
  expect(asked.filter((one) => /\b(?:insert|update|delete|create|drop|alter|grant)\b/i.test(one))).toEqual([])
}, 60_000)

test('somebody stops it in the middle: the schema is taken away, and the rest was not tried', async () => {
  const names: string[] = []
  const stop = new AbortController()
  const report = await prove(database, { signal: stop.signal, journal: async (made) => void names.push(...made), tell: (said) => { if (said.kind === 'ends' && said.result.step === 'rows') stop.abort() } })
  expect(report).toMatchObject({ isStopped: true, made: 1, takenAway: 1, left: [] })
  expect(at(report, 'question')).toMatchObject({ state: 'not_tried', why: 'stopped' })
  expect(names[0]).toMatch(/^nexgile_check_\d{6}$/)
  expect(await schemas()).not.toContain(names[0]!)
}, 120_000)

test('a setup login that may make no schema: the statement and the word of the database, and everything that needs no table', async () => {
  const report = await prove(database, { setup: { ...database.setup, settings: database.settings, password: database.password } })
  expect(at(report, 'schema')).toMatchObject({ state: 'refused', facts: { statement: 1 } })
  expect(at(report, 'rows')).toMatchObject({ state: 'not_tried', why: 'before', because: 'schema' })
  expect(at(report, 'too_large').state).toBe('works')
  expect(report.left).toEqual([])
}, 60_000)

test('a wrong password: nothing after the first step', async () => {
  const { door, close } = doorOfDatabase({ settings: { ...database.settings, user: 'nobody_here' } as DatabaseToProve['settings'], password: 'not-it' })
  const report = await new Proof(databasePlan({ door, place: null, close }), { patienceMs: 0 }).run()
  expect(at(report, 'sign_in')).toMatchObject({ state: 'refused', because: 'no_login' })
  expect(new Set(report.results.slice(1).map(({ state }) => state))).toEqual(new Set(['not_tried']))
})

test('neither a value of a row nor a name of the company stands in the report: only which kind it has, and how long it is', async () => {
  const report = JSON.stringify(await prove(database))
  for (const secret of [database.password, database.setup.password, ...('user' in database.settings ? [String(database.settings.user)] : [])]) expect(report).not.toContain(secret)
}, 120_000)
