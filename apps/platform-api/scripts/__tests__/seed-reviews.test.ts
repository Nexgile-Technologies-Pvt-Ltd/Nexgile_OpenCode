/** PRQ-2: made-up reviews for a local stack. It refuses outside development and test, and wrong entries, before a database is opened. */
import { describe, expect, test } from 'bun:test'
import { parseSeedReviewsArgs, runSeedReviewsScript } from '../seed-reviews.ts'
import { SeedUsageError } from '../seed-script.ts'

const NO_DB = 'postgres://nobody:nothing@127.0.0.1:1/none'
const args = (reviews: unknown) => ['--org', 'acme-dev', '--reviews', JSON.stringify(reviews)]

test.each(['staging', 'production', 'prod'])('NEXGILE_ENV=%s is refused before the database', async (env) => {
  const err: string[] = []
  expect(await runSeedReviewsScript(args([{ repository: 'acme/shop' }]), { env: { NEXGILE_ENV: env, DATABASE_URL: NO_DB }, io: { out: () => undefined, err: (l: string) => err.push(l) } })).toBe(1)
  expect(err.join('\n')).toContain(`NEXGILE_ENV is ${env}`)
})

describe('what a month of a repository may be', () => {
  test('only its name is needed', () => {
    expect(parseSeedReviewsArgs(args([{ repository: 'acme/shop' }]))).toEqual({
      org: 'acme-dev', repositories: 0,
      reviews: [{ repository: 'acme/shop', monthsAgo: 0, isOn: true, reviewed: 0, must: 0, mustSolved: 0, should: 0, notes: 0, closed: 0, usd: 0, leftOut: null, kind: null }],
    })
    expect(parseSeedReviewsArgs(['--org', 'acme-dev', '--repositories', '1000'])).toMatchObject({ reviews: [], repositories: 1000 })
  })

  test.each([
    ['nothing at all', []],
    ['a name without its owner', [{ repository: 'shop' }]],
    ['a finding of no review', [{ repository: 'acme/shop', must: 1 }]],
    ['more repaired than found', [{ repository: 'acme/shop', reviewed: 1, must: 1, mustSolved: 2 }]],
    ['more closed than found', [{ repository: 'acme/shop', reviewed: 1, notes: 1, closed: 2 }]],
    ['a field too many', [{ repository: 'acme/shop', stars: 5 }]],
  ])('%s is refused', (_name, reviews) => {
    expect(() => parseSeedReviewsArgs(args(reviews))).toThrow(SeedUsageError)
  })
})
