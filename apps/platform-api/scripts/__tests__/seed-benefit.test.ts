/** CTL-11: a made-up past for Settings, Benefit. It refuses outside development and test, and wrong files, before a database is opened. */
import { describe, expect, test } from 'bun:test'
import type { SeedPast } from '../seed-benefit-past.ts'
import { parseSeedBenefitArgs, runSeedBenefitScript } from '../seed-benefit.ts'
import { SeedUsageError } from '../seed-script.ts'

const NO_DB = 'postgres://nobody:nothing@127.0.0.1:1/none'
const AT = '2026-11-02T09:00:00.000Z'
const SMALL: SeedPast = { people: [{ name: 'Somebody', groups: [0] }], groups: ['Shop team'], repositories: ['acme-shop/web'], requests: [{ repository: 0, madeBy: 'agent', openedAt: AT, hours: 3, person: 0, usd: 1.9 }], use: [{ person: 0, at: AT }] }
const parse = (past: unknown) => parseSeedBenefitArgs(['--org', 'acme-dev', '--file', 'past.json'], () => JSON.stringify(past))

function capture() {
  const err: string[] = []
  return { err, io: { out: () => undefined, err: (line: string) => err.push(line) } }
}

test.each(['staging', 'production', 'prod'])('NEXGILE_ENV=%s is refused before the database', async (env) => {
  const c = capture()
  expect(await runSeedBenefitScript(['--org', 'acme-dev', '--file', 'nowhere.json'], { env: { NEXGILE_ENV: env, DATABASE_URL: NO_DB }, io: c.io })).toBeGreaterThan(0)
  const file = `${import.meta.dir}/../../package.json`
  expect(await runSeedBenefitScript(['--org', 'acme-dev', '--file', file], { env: { NEXGILE_ENV: env, DATABASE_URL: NO_DB }, io: c.io })).toBeGreaterThan(0)
  const past = `${process.env.TMPDIR ?? '/tmp'}/seed-benefit-${Bun.randomUUIDv7()}.json`
  await Bun.write(past, JSON.stringify(SMALL))
  try {
    expect(await runSeedBenefitScript(['--org', 'acme-dev', '--file', past], { env: { NEXGILE_ENV: env, DATABASE_URL: NO_DB }, io: c.io })).toBe(1)
  } finally {
    await Bun.file(past).delete()
  }
  expect(c.err.join('\n')).toContain(`NEXGILE_ENV is ${env}`)
})

describe('what a past may be', () => {
  test('what is not said: merged, a thread, nobody, no cost', () => {
    const { org, past } = parse({ repositories: ['acme-shop/web'], requests: [{ repository: 0, madeBy: 'person', openedAt: AT }], finished: [{ at: AT }] })
    expect(org).toBe('acme-dev')
    expect(past).toEqual({
      people: [], groups: [], repositories: ['acme-shop/web'], use: [],
      requests: [{ repository: 0, madeBy: 'person', openedAt: AT, hours: null, isMerged: true, isChanged: false, takesBack: null, work: 'thread', person: null, usd: 0 }], finished: [{ at: AT, person: null, repository: null, work: 'thread' }],
    })
  })

  test('a whole one', () => {
    expect(parse(SMALL).past.requests).toHaveLength(1)
  })

  test.each<[string, unknown]>([
    ['no repository', { repositories: [] }],
    ['a person in a group that is not there', { ...SMALL, people: [{ name: 'Somebody', groups: [1] }] }],
    ['a request in a repository that is not there', { ...SMALL, requests: [{ repository: 1, madeBy: 'agent', openedAt: AT }] }],
    ['a request of somebody who is not there', { ...SMALL, requests: [{ repository: 0, madeBy: 'agent', openedAt: AT, person: 1 }] }],
    ['a request that takes back one that is not there', { ...SMALL, requests: [{ repository: 0, madeBy: 'agent', openedAt: AT, takesBack: 1 }] }],
    ['a use of somebody who is not there', { ...SMALL, use: [{ person: 1, at: AT }] }],
    ['a finished thread in a repository that is not there', { ...SMALL, finished: [{ repository: 1, at: AT }] }],
    ['somebody else than an agent, a person or a program', { ...SMALL, requests: [{ repository: 0, madeBy: 'robot', openedAt: AT }] }],
    ['a time that is none', { ...SMALL, use: [{ person: 0, at: 'yesterday' }] }],
    ['a field too many', { ...SMALL, title: 'x' }],
  ])('%s is refused', (_name, past) => {
    expect(() => parse(past)).toThrow(SeedUsageError)
  })

  test('text that is no JSON, a missing file and a missing organisation exit 2 with the usage', async () => {
    const env = { NEXGILE_ENV: 'test', DATABASE_URL: NO_DB }
    const c = capture()
    expect(() => parseSeedBenefitArgs(['--org', 'acme-dev', '--file', 'x'], () => 'no JSON')).toThrow(SeedUsageError)
    expect(await runSeedBenefitScript(['--org', 'acme-dev'], { env, io: c.io })).toBe(2)
    expect(await runSeedBenefitScript(['--org', 'acme-dev', '--file', 'nowhere.json'], { env, io: c.io })).toBe(2)
    expect(await runSeedBenefitScript(['--file', 'past.json'], { env, io: c.io })).toBe(2)
    expect(c.err.join('\n')).toContain('Usage')
  })
})
