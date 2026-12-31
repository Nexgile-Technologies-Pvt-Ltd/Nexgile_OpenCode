/** CTL-1: made-up use of models for a local stack. It refuses outside development and test, and wrong uses, before a database is opened. */
import { describe, expect, test } from 'bun:test'
import { parseSeedSpendArgs, runSeedSpendScript } from '../seed-spend.ts'
import { SeedUsageError } from '../seed-script.ts'

const NO_DB = 'postgres://nobody:nothing@127.0.0.1:1/none'
const args = (uses: unknown) => ['--org', 'acme-dev', '--uses', JSON.stringify(uses)]

function capture() {
  const err: string[] = []
  return { err, io: { out: () => undefined, err: (l: string) => err.push(l) } }
}

test.each(['staging', 'production', 'prod'])('NEXGILE_ENV=%s is refused before the database', async (env) => {
  const c = capture()
  expect(await runSeedSpendScript(args([{ usd: 1 }]), { env: { NEXGILE_ENV: env, DATABASE_URL: NO_DB }, io: c.io })).toBe(1)
  expect(c.err.join('\n')).toContain(`NEXGILE_ENV is ${env}`)
})

describe('what a use may be', () => {
  test('only the amount is needed', () => {
    expect(parseSeedSpendArgs(args([{ usd: 1.5 }]))).toEqual({ org: 'acme-dev', uses: [{ usd: 1.5, userId: null, work: 'chat', model: 'made-up-model', priced: true, minutesAgo: 0 }] })
  })

  test.each([
    ['no list', { usd: 1 }],
    ['an empty list', []],
    ['no amount', [{}]],
    ['less than nothing', [{ usd: -1 }]],
    ['a kind of work that is not one', [{ usd: 1, work: 'sleep' }]],
    ['somebody who is no id', [{ usd: 1, userId: 'owner@acme.test' }]],
    ['a field too many', [{ usd: 1, price: 2 }]],
  ])('%s is refused', (_name, uses) => {
    expect(() => parseSeedSpendArgs(args(uses))).toThrow(SeedUsageError)
  })

  test('text that is no JSON, and a missing organisation, exit 2 with the usage', async () => {
    const c = capture()
    expect(await runSeedSpendScript(['--org', 'acme-dev', '--uses', 'x'], { env: { NEXGILE_ENV: 'test', DATABASE_URL: NO_DB }, io: c.io })).toBe(2)
    expect(await runSeedSpendScript(['--uses', '[{"usd":1}]'], { env: { NEXGILE_ENV: 'test', DATABASE_URL: NO_DB }, io: c.io })).toBe(2)
    expect(c.err.join('\n')).toContain('Usage')
  })
})
