/** Made-up members for a local stack. It refuses outside development and test, and wrong words, before a database is opened. */
import { expect, test } from 'bun:test'
import { parseSeedPeopleArgs, runSeedPeopleScript } from '../seed-people.ts'
import { SeedUsageError } from '../seed-script.ts'

test.each(['staging', 'production', 'prod'])('NEXGILE_ENV=%s is refused before the database', async (env) => {
  const err: string[] = []
  const io = { out: () => undefined, err: (l: string) => err.push(l) }
  expect(await runSeedPeopleScript(['--org', 'acme-dev', '--people', '3'], { env: { NEXGILE_ENV: env, DATABASE_URL: 'postgres://nobody:nothing@127.0.0.1:1/none' }, io })).toBe(1)
  expect(err.join('\n')).toContain(`NEXGILE_ENV is ${env}`)
})

test('viewers without a budget, unless it is said', () => {
  expect(parseSeedPeopleArgs(['--org', 'acme-dev', '--people', '1000'])).toEqual({ org: 'acme-dev', people: 1000, role: 'viewer', dayBudget: null, groupBudget: null, directoryGroup: null })
  expect(parseSeedPeopleArgs(['--org', 'acme-dev', '--people=3', '--role=editor', '--day-budget=25', '--group-budget=100', '--directory-group', 'Payroll'])).toEqual({ org: 'acme-dev', people: 3, role: 'editor', dayBudget: 25, groupBudget: 100, directoryGroup: 'Payroll' })
})

test.each([
  ['no organisation', ['--people', '3']],
  ['no number', ['--org', 'acme-dev']],
  ['none', ['--org', 'acme-dev', '--people', '0']],
  ['too many', ['--org', 'acme-dev', '--people', '5001']],
  ['an owner', ['--org', 'acme-dev', '--people', '3', '--role', 'owner']],
  ['a budget of a group that is too large', ['--org', 'acme-dev', '--people', '3', '--group-budget', '10001']],
  ['a group of the directory without a name', ['--org', 'acme-dev', '--people', '3', '--directory-group', ' ']],
  ['a budget that is no number', ['--org', 'acme-dev', '--people', '3', '--day-budget', '-1']],
])('%s is refused', (_name, argv) => {
  expect(() => parseSeedPeopleArgs(argv)).toThrow(SeedUsageError)
})
