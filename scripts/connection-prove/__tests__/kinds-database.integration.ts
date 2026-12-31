/**
 * `bun run connection:prove database postgresql` (RDY-4), the real program at a terminal, against the PostgreSQL of the tests: with a second login, with a
 * schema of an administrator, with neither, stopped by somebody and killed.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type DatabaseToProve, openDatabaseToProve } from '../../../packages/agent-runtime/src/proof/__tests__/to-prove/databases.ts'
import type { Kept } from '../journal.ts'
import { programs, type Running } from './program.ts'

const its = programs()
const repository = join(its.folder, 'repository')
const LIST = join(repository, 'packages/agent-runtime/src/proof/tried.json')
let database: DatabaseToProve
const file = (name: string, settings: object): string => {
  const path = join(its.folder, `${name}.yaml`)
  writeFileSync(path, JSON.stringify(settings))
  return path
}
let args: { settings: string[]; setup: string[] }
beforeAll(async () => {
  mkdirSync(join(LIST, '..'), { recursive: true })
  writeFileSync(LIST, '[]\n')
  database = await openDatabaseToProve('postgresql')
  args = { settings: ['--settings', file('reader', database.settings)], setup: ['--setup', file('setup', database.setup.settings)] }
})
afterAll(async () => {
  await database.close()
  its.remove()
})
const start = (more: readonly string[]): Running => its.start(['database', 'postgresql', ...args.settings, ...more, '--repository', repository])
const theName = (): string => (database.settings as { database: string }).database
const schemasOf = async (): Promise<string[]> => ((await database.run("select nspname from pg_namespace where nspname like 'nexgile\\_check\\_%'")) as { rows: Array<{ nspname: string }> }).rows.map(({ nspname }) => nspname)

/** Types both passwords and, when something is made, the name of the database. Comes back when the check has begun. */
async function begins(one: Running, { setup = true }: { setup?: boolean } = {}): Promise<Running> {
  await one.says('The password of the connection')
  one.type(database.password)
  if (setup) {
    await one.says('The password of the login that may make a schema')
    one.type(database.setup.password)
    await one.says(`Then type its name, ${theName()}:`)
    one.type(theName())
  } else {
    await one.says('Is that the right place?')
    one.type('y')
  }
  await one.says('It begins.')
  return one
}
const kept = (): Kept[] => its.journals().map((name) => JSON.parse(readFileSync(join(its.folder, 'journal', name), 'utf8')) as Kept)
const silent = (one: Running): void => { for (const secret of [database.password, database.setup.password]) if (secret !== 'none') expect(one.read()).not.toContain(secret) }

describe('with a login that may make a schema', () => {
  test('everything is tried, nothing is left, and the report says nothing of the place', async () => {
    const one = await begins(start(args.setup))
    expect([await one.ended, one.read()]).toEqual([0, expect.stringContaining('0 refused, 0 not as they should be, 0 not tried')])
    expect(one.read()).toContain('It made 1 thing and took 1 away again.')
    expect(its.journals()).toEqual([])
    const report = its.files('.md').at(-1)!
    for (const word of [theName(), database.password, '127.0.0.1', (database.settings as { user: string }).user]) expect(report).not.toContain(word)
    expect(JSON.parse(readFileSync(LIST, 'utf8'))).toEqual([expect.objectContaining({ kind: 'database', system: 'postgresql', with: 'real_account', without: [], version: expect.stringMatching(/^\d+/) })])
    silent(one)
  }, 60_000)
  test('Ctrl+C: it ends the question that runs, takes the schema away and says so', async () => {
    const one = await begins(start(args.setup))
    await one.says('✓ a schema with tables of the check')
    one.stop()
    expect(await one.ended).toBe(130)
    expect(one.read()).toContain('It made 1 thing and took 1 away again.')
    expect(its.journals()).toEqual([])
  }, 60_000)
  test('10 times kill -9 at a random moment: what is there stands in the journal, and "--clean-up" takes it away', async () => {
    for (let n = 0; n < 10; n++) {
      const one = await begins(start(args.setup))
      const wait = Math.floor(Math.random() * 1_500)
      await Bun.sleep(wait)
      one.kill()
      await one.ended
      const names = kept().flatMap(({ made }) => made.map(({ name }) => name))
      const again = start([...args.setup, '--clean-up'])
      await again.says('The password of the connection')
      again.type(database.password)
      await again.says('The password of the login that may make a schema')
      again.type(database.setup.password)
      if (names.length > 0) {
        await again.says('Is that the right place?')
        again.type('y')
      }
      expect([wait, await again.ended, again.read()]).toEqual([wait, 0, expect.stringContaining(names.length > 0 ? 'An earlier check has left 1 thing here. That goes first.' : 'has nothing of an earlier check')])
      expect(its.journals()).toEqual([])
      // the server is one for many tests, which make schemas of this kind, too
      const there = await schemasOf()
      expect([wait, names.filter((name) => there.includes(name))]).toEqual([wait, []])
    }
  }, 120_000)
  test('the next check takes away first what the one before has left', async () => {
    const one = await begins(start(args.setup))
    await one.says('✓ a schema with tables of the check')
    one.kill()
    await one.ended
    const [name] = kept().flatMap(({ made }) => made.map((made) => made.name))
    expect(await schemasOf()).toContain(name!)
    const next = await begins(start(args.setup))
    expect([await next.ended, next.read()]).toEqual([0, expect.stringContaining('An earlier check has left 1 thing here. That goes first.')])
    expect(await schemasOf()).not.toContain(name!)
  }, 60_000)
  test('the name of another database: it does not begin', async () => {
    const one = start(args.setup)
    await one.says('The password of the connection')
    one.type(database.password)
    await one.says('The password of the login that may make a schema')
    one.type(database.setup.password)
    await one.says('Then type its name')
    one.type('production')
    expect(await one.ended).toBe(2)
    expect(one.read()).toContain('Nothing was changed.')
  })
  test('a second login for another place, and "--clean-up" without one', async () => {
    const other = start(['--setup', file('elsewhere', { ...database.setup.settings, port: 1 })])
    expect([await other.ended, other.read()]).toEqual([2, expect.stringContaining('Both logins have to lead to the same database.')])
    const alone = start(['--clean-up'])
    expect([await alone.ended, alone.read()]).toEqual([2, expect.stringContaining('Only the login that may make a schema can take one away')])
  })
})

describe('without such a login', () => {
  test('an administrator runs the script, the check only reads in this schema, and the second script takes it away', async () => {
    const script = its.start(['database', 'postgresql', ...args.settings, '--script', '--schema', 'nexgile_check_by_hand'])
    expect([await script.ended, script.read()]).toEqual([0, expect.stringContaining('--schema nexgile_check_by_hand')])
    const [drop, make] = its.files('.sql') as [string, string]
    await database.run(make)
    try {
      const one = await begins(start(['--schema', 'nexgile_check_by_hand']), { setup: false })
      expect([await one.ended, one.read()]).toEqual([0, expect.stringContaining('It made nothing.')])
      expect(one.read()).toMatch(/✓ 100,000 rows/)
    } finally {
      await database.run(drop)
    }
    expect(await schemasOf()).not.toContain('nexgile_check_by_hand')
  }, 60_000)
  test('only reads: values that stand in the question itself, and nothing is made', async () => {
    const one = await begins(start(['--reads-only']), { setup: false })
    expect([await one.ended, one.read()]).toEqual([0, expect.stringContaining('It made nothing.')])
    silent(one)
  }, 60_000)
  test('a login that may write: the check names it as a mistake of the setup, goes on and writes nothing', async () => {
    const one = its.start(['database', 'postgresql', '--settings', file('too-much', { ...database.settings, user: (database.setup.settings as { user: string }).user }), '--reads-only', '--repository', repository])
    await begins(one, { setup: false })
    expect([await one.ended, one.read()]).toEqual([1, expect.stringMatching(/≠ the login can only read: the login has to read only, and it may do more/)])
    expect(one.read()).toContain('It made nothing.')
    expect(one.read()).toMatch(/✓ values of the type/)
  }, 60_000)
})
