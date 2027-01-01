/** The check of a connection to a system that is no database, on our made-up copies. */
import { expect, test } from 'bun:test'
import { doorOfDatabase, openDatabaseToProve } from '../../../../proof/__tests__/to-prove/databases.ts'
import { Proof } from '../../../../proof/index.ts'
import { APP_SYSTEMS } from '../../settings.ts'
import { databasePlan } from '../index.ts'
import { openOnes, prove } from './round.ts'

const NOT_THERE = Object.fromEntries(['schema', 'type', 'zone', 'clock', 'too_large', 'too_slow', 'person', 'row_rights', 'question'].map((step) => [step, 'not_there']))

test.each(APP_SYSTEMS.map((system) => [system] as const))('%s: what it counts is what it gives, and nothing is made', async (system) => {
  const database = await openDatabaseToProve(system)
  try {
    const report = await prove(database)
    const isSap = system === 'sap'
    expect(openOnes(report.results)).toEqual({ ...NOT_THERE, ...(isSap && { rights: 'not_said', count: 'no_place', rows: 'no_place', find: 'no_place', more: 'no_place', stop: 'no_place' }) })
    expect(report).toMatchObject({ kind: 'database', system, isWhole: !isSap, made: 0, takenAway: 0, left: [] })
    if (!isSap) return
    const { door, close } = doorOfDatabase(database)
    const own = await new Proof(databasePlan({ door, close, place: { name: database.object!, isMade: false } })).run()
    expect(openOnes(own.results)).toEqual({ ...NOT_THERE, rights: 'not_said' })
    expect(own.isWhole).toBe(true)
  } finally {
    await database.close()
  }
}, 60_000)

test('an account that can change something, and an object that is not there, are said', async () => {
  const database = await openDatabaseToProve('salesforce')
  try {
    const { door, close } = doorOfDatabase(database)
    const writes = { ...door, account: async (signal: AbortSignal) => { const said = await door.account(signal); return said.ok ? { ...said, report: { ...said.report, canChange: 'change records of Account' } } : said } }
    const report = await new Proof(databasePlan({ door: writes, close, place: { name: 'NoSuchThing', isMade: false } })).run()
    expect(report.results.filter(({ state }) => state === 'differs').map(({ step }) => step)).toEqual(['rights'])
    expect(report.results.filter(({ state }) => state === 'refused').map(({ step }) => step)).toEqual(['count', 'rows', 'find', 'more', 'stop'])
  } finally {
    await database.close()
  }
}, 60_000)
