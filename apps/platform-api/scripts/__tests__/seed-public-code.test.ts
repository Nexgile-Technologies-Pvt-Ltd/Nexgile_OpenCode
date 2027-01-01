/** SCN-7: made-up checks of new code against public code for a local stack. It refuses outside development and test, and wrong entries, before a database is opened. */
import { describe, expect, test } from 'bun:test'
import { parseSeedPublicCodeArgs, runSeedPublicCodeScript } from '../seed-public-code.ts'
import { SeedUsageError } from '../seed-script.ts'

const NO_DB = 'postgres://nobody:nothing@127.0.0.1:1/none'
const args = (checks: unknown) => ['--org', 'acme-dev', '--checks', JSON.stringify(checks)]

test.each(['staging', 'production', 'prod'])('NEXGILE_ENV=%s is refused before the database', async (env) => {
  const err: string[] = []
  expect(await runSeedPublicCodeScript(args([{ repository: 'acme/shop' }]), { env: { NEXGILE_ENV: env, DATABASE_URL: NO_DB }, io: { out: () => undefined, err: (l: string) => err.push(l) } })).toBe(1)
  expect(err.join('\n')).toContain(`NEXGILE_ENV is ${env}`)
})

describe('what a check may be', () => {
  test('only its repository is needed', () => {
    expect(parseSeedPublicCodeArgs(args([{ repository: 'acme/shop' }]))).toEqual({
      org: 'acme-dev', checks: [{ repository: 'acme/shop', branch: 'feature/made-up', pullRequest: null, state: 'checked', whys: [], service: null, hoursAgo: 0, times: 1, newLines: 120, hits: [] }],
    })
  })
  test.each([
    ['nothing at all', []],
    ['a name without its owner', [{ repository: 'shop' }]],
    ['one that found something although nobody compared', [{ repository: 'acme/shop', state: 'not_checked', hits: [{ path: 'a.ts', project: 'lodash', licence: 'MIT' }] }]],
    ['a passage that ends before it begins', [{ repository: 'acme/shop', hits: [{ path: 'a.ts', project: 'lodash', licence: 'MIT', from: 9, to: 2 }] }]],
    ['a field too many', [{ repository: 'acme/shop', merges: true }]],
  ])('%s is refused', (_name, checks) => {
    expect(() => parseSeedPublicCodeArgs(args(checks))).toThrow(SeedUsageError)
  })
  test('it needs an organisation and a list', () => {
    for (const argv of [[], ['--org', 'acme-dev'], ['--checks', '[]'], ['--org', '../x', '--checks', '[]'], ['--org', 'acme-dev', '--checks', '{']]) expect(() => parseSeedPublicCodeArgs(argv)).toThrow(SeedUsageError)
  })
})
