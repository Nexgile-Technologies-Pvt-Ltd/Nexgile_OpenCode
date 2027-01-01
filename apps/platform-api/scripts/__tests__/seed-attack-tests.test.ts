/** SCN-6: made-up attack tests for a local stack. It refuses outside development and test, and wrong numbers, before a database is opened. */
import { expect, test } from 'bun:test'
import { parseSeedAttackTestsArgs, runSeedAttackTestsScript } from '../seed-attack-tests.ts'
import { SeedUsageError } from '../seed-script.ts'

const NO_DB = 'postgres://nobody:nothing@127.0.0.1:1/none'

test.each(['staging', 'production', 'prod'])('NEXGILE_ENV=%s is refused before the database', async (env) => {
  const err: string[] = []
  expect(await runSeedAttackTestsScript(['--org', 'acme-dev'], { env: { NEXGILE_ENV: env, DATABASE_URL: NO_DB }, io: { out: () => undefined, err: (l: string) => err.push(l) } })).toBe(1)
  expect(err.join('\n')).toContain(`NEXGILE_ENV is ${env}`)
})
test('how many of each', () => {
  expect(parseSeedAttackTestsArgs(['--org', 'acme-dev'])).toEqual({ org: 'acme-dev', targets: 1, runs: 1, requests: 0, holes: 0 })
  expect(parseSeedAttackTestsArgs(['--org', 'acme-dev', '--targets', '1000', '--runs', '1000', '--requests', '400', '--holes', '200'])).toEqual({ org: 'acme-dev', targets: 1000, runs: 1000, requests: 400, holes: 200 })
})
test.each([[['--targets', '0']], [['--runs', '5001']], [['--requests', '401']], [['--requests', '5', '--holes', '6']], [['--targets', 'many']]])('%p is refused', (more) => {
  expect(() => parseSeedAttackTestsArgs(['--org', 'acme-dev', ...more])).toThrow(SeedUsageError)
})
