/** The bad days of a check of a database: another time zone, a login that runs out, a line that is cut in the middle of 100,000 rows, a warehouse that sleeps. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type DatabaseToProve, openDatabaseToProve } from '../../../../proof/__tests__/to-prove/databases.ts'
import type { ProofReport, StepResult } from '../../../../proof/results.ts'
import { openSnowflakeShop, startWarehouse } from '../../__tests__/warehouses-world.ts'
import { openOnes, prove } from './round.ts'

const at = ({ results }: ProofReport, step: string): StepResult => results.find((one) => one.step === step)!
const notAsItShould = ({ results }: ProofReport): StepResult[] => results.filter(({ state }) => state === 'differs' || state === 'refused')

describe('PostgreSQL', () => {
  let database: DatabaseToProve
  beforeAll(async () => { database = await openDatabaseToProve('postgresql') })
  afterAll(() => database.close())
  const reader = (): string => ('user' in database.settings ? String(database.settings.user) : '')
  /** Ends every line of the login that reads, as a restart of the database or of a firewall does. */
  const cut = (): Promise<unknown> => database.run(`select pg_terminate_backend(pid) from pg_stat_activity where usename = '${reader()}'`)
  const schemas = async (): Promise<number> => ((await database.run(`select nspname from pg_namespace where nspname like 'nexgile_check_%'`)) as { rows: unknown[] }).rows.length

  test('it works in another time zone than the Runtime, with a login that has a third one: every time is the same moment', async () => {
    const { rows } = (await database.run('select current_database() as name')) as { rows: Array<{ name: string }> }
    await database.run(`alter database ${rows[0]!.name} set timezone = 'Pacific/Chatham'`)
    await database.run(`alter role ${reader()} set timezone = 'Asia/Kathmandu'`)
    await cut()
    try {
      const report = await prove(database)
      expect(notAsItShould(report)).toEqual([])
      expect(openOnes(report.results)).toEqual({})
    } finally {
      await database.run(`alter database ${rows[0]!.name} reset timezone`)
      await database.run(`alter role ${reader()} reset timezone`)
    }
  }, 120_000)

  test('the login that reads runs out in the middle: the check says so and takes its schema away', async () => {
    let isOver: Promise<unknown> | null = null
    try {
      const report = await prove(database, {
        patienceMs: 0,
        tell: (said) => { if (said.kind === 'ends' && said.result.step === 'rows') isOver = database.run(`alter role ${reader()} valid until '2020-01-01' nologin`).then(cut) },
      })
      await isOver
      const after = report.results.slice(report.results.findIndex(({ step }) => step === 'rows') + 1).filter(({ state }) => state !== 'works')
      expect(after.length).toBeGreaterThan(3)
      expect(new Set(after.map(({ why, state }) => why ?? state))).toEqual(new Set(['sign_in']))
      expect(report).toMatchObject({ made: 1, takenAway: 1, left: [] })
      expect(await schemas()).toBe(0)
    } finally {
      await database.run(`alter role ${reader()} valid until 'infinity' login`)
    }
  }, 120_000)

  test('the line breaks in the middle of 100,000 rows: they are read once more, and the check goes on', async () => {
    let cuts = 0
    const report = await prove(database, { tell: (said) => { if (said.kind === 'begins' && said.step === 'rows') setTimeout(() => { cuts++; void cut() }, 60) } })
    expect(cuts).toBe(1)
    expect(notAsItShould(report)).toEqual([])
    expect(at(report, 'rows')).toMatchObject({ state: 'works' })
    expect(report).toMatchObject({ made: 1, takenAway: 1, left: [] })
  }, 120_000)
})

test('a warehouse that sleeps: the check waits until it is awake, and nothing is said to be wrong', async () => {
  const fake = await startWarehouse.snowflake()
  const shop = await openSnowflakeShop(fake)
  const database = await openDatabaseToProve('snowflake', shop)
  try {
    const name = String((shop.connections.warehouse!.settings as Record<string, unknown>).warehouse)
    Object.assign(fake.warehouse(name), { state: 'SUSPENDED', wakesInMs: 9_000 })
    const report = await prove(database)
    expect(fake.warehouse(name)).toMatchObject({ state: 'STARTED' })
    expect(notAsItShould(report)).toEqual([])
    expect(report.ms).toBeGreaterThan(9_000)
    expect(report).toMatchObject({ made: 1, takenAway: 1, left: [] })
  } finally {
    await database.close()
  }
}, 120_000)
