/** PRQ-9: made-up rules and their records for a local stack. It refuses outside development and test, and wrong entries, before a database is opened. */
import { describe, expect, test } from 'bun:test'
import { parseSeedApprovalsArgs, runSeedApprovalsScript } from '../seed-approvals.ts'
import { SeedUsageError } from '../seed-script.ts'

const NO_DB = 'postgres://nobody:nothing@127.0.0.1:1/none'
const args = (rules: unknown) => ['--org', 'acme-dev', '--rules', JSON.stringify(rules)]

test.each(['staging', 'production', 'prod'])('NEXGILE_ENV=%s is refused before the database', async (env) => {
  const err: string[] = []
  expect(await runSeedApprovalsScript(args([{ repository: 'acme/shop' }]), { env: { NEXGILE_ENV: env, DATABASE_URL: NO_DB }, io: { out: () => undefined, err: (l: string) => err.push(l) } })).toBe(1)
  expect(err.join('\n')).toContain(`NEXGILE_ENV is ${env}`)
})

describe('what a rule may be', () => {
  test('only its repository is needed', () => {
    expect(parseSeedApprovalsArgs(args([{ repository: 'acme/shop' }]))).toEqual({
      org: 'acme-dev', lock: null,
      rules: [{ repository: 'acme/shop', paths: ['docs/**'], maxLines: 50, authors: [], checks: [], maxPerDay: 10, state: 'watch', watched: 0, agreed: 0, differed: 0, open: 0, leftOut: 0, own: 0 }],
    })
    expect(parseSeedApprovalsArgs(['--org', 'acme-dev', '--lock', 'open'])).toEqual({ org: 'acme-dev', lock: 'open', rules: [] })
  })

  test.each([
    ['nothing at all', []],
    ['a name without its owner', [{ repository: 'shop' }]],
    ['one that approves before it watched for 14 days', [{ repository: 'acme/shop', state: 'approve', watched: 13 }]],
    ['one without a file', [{ repository: 'acme/shop', paths: [] }]],
    ['a field too many', [{ repository: 'acme/shop', merges: true }]],
  ])('%s is refused', (_name, rules) => {
    expect(() => parseSeedApprovalsArgs(args(rules))).toThrow(SeedUsageError)
  })
  test('a lock is open or closed', () => {
    expect(() => parseSeedApprovalsArgs(['--org', 'acme-dev', '--lock', 'ajar'])).toThrow(SeedUsageError)
  })
})
