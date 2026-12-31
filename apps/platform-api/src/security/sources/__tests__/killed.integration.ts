/** Copies of the platform that are killed at any place while they read a scanner or write to it (SCN-3): the next one goes on, nothing is lost, and nothing is done twice. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { CodeFinding } from '@nexgile/platform-client'
import type { SonarIssue } from '../../../../test/fakes/fake-scanners.ts'
import type { SourcesEnv } from '../env.ts'
import { askForDue, readScanner } from '../read.ts'
import { writeThere } from '../write.ts'
import { KEYS, sourcesWorld, type SourcesWorld } from './sources-world.ts'

setDefaultTimeout(120_000)

let s: SourcesWorld
let repository = ''
let deaths = 0
const P = () => s.f.ctx.members.A
const db = () => s.f.w.t.admin

beforeAll(async () => {
  s = await sourcesWorld('killed')
})
afterAll(async () => {
  await s?.close()
})
beforeEach(async () => {
  await db()`delete from security_sources where org_id = ${s.f.org}`
  await db()`delete from jobs where kind like 'security.%'`
  s.server.clearFaults()
  deaths = 0
  s.sonar.token(KEYS.sonar, { administer: true })
  ;(s.sonar.projects as Map<string, unknown>).clear()
  await s.f.anew()
  s.f.after(601_000)
  repository = `https://github.com/${((await db()`select full_name from repositories where id = ${s.f.repository}`)[0] as { full_name: string }).full_name}`
})

/**
 * A copy whose word is not heard any more after so many transactions, before or after the last one is kept. The `turn`s go
 * through every place up to `most` one after the other, so a run of this file dies at the same places as the one before.
 */
function killed(turn: number, most: number): SourcesEnv {
  let left = 1 + ((turn * 11) % most)
  const isKept = Math.floor(turn / most) % 2 === (turn % 2)
  const withOrg = (async (...args: Parameters<typeof s.env.db.withOrg>) => {
    if (left-- <= 0) throw new Error('killed')
    const answer = await s.env.db.withOrg(...args)
    if (left === 0 && isKept) throw new Error('killed')
    return answer
  }) as typeof s.env.db.withOrg
  const gone = { ...s.env.db, withOrg }
  return { ...s.env, db: gone, findings: { ...s.env.findings, db: gone } as SourcesEnv['findings'] }
}
const list = async (): Promise<CodeFinding[]> => {
  const all: CodeFinding[] = []
  let cursor: string | null = null
  do {
    const { body } = await s.ask(P().editor, 'GET', `/findings?limit=100&repositoryId=${s.f.repository}&state=all${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    all.push(...body.items)
    cursor = body.nextCursor
  } while (cursor)
  return all
}

describe('30 times each', () => {
  test('reading: 230 entries that change in between', async () => {
    const p = s.sonar.project('shop', { url: repository })
    const issues: SonarIssue[] = []
    const more = (n: number) => { for (let i = 0; i < n; i++) issues.push(s.sonar.issue(p.key, { file: `src/a${issues.length}.ts`, line: 3 })) }
    more(230)
    const id = await s.sonarSource()
    for (let round = 0; round < 30; round++) {
      s.f.after(3_700_000)
      // two are repaired, three are new
      for (const one of issues.filter(({ status }) => status === 'OPEN').slice(0, 2)) Object.assign(one, { status: 'CLOSED', resolution: 'FIXED' })
      more(3)
      p.analysed = s.f.w.clock.now
      const at = new Date(s.f.w.clock.now)
      for (let kill = 0; kill < 2; kill++) {
        await readScanner(killed(round * 2 + kill, 13), s.f.org, id, at).catch(() => void deaths++)
        s.f.after(20 * 60_000)
      }
      await askForDue(s.env)
      expect(await s.jobs()).toEqual([])
      const open = (await list()).filter(({ state }) => state === 'new')
      expect([round, open.length, new Set(open.map(({ path }) => path)).size]).toEqual([round, 231 + round, 231 + round])
    }
    // most of them died on the way
    expect(deaths).toBeGreaterThan(20)
    // what each round repaired is repaired, and nothing was counted twice
    const all = await list()
    expect([all.length, all.filter(({ state }) => state === 'repaired').length]).toEqual([320, 60])
    expect((await db()`select count(*)::int as n, count(distinct key)::int as d from security_source_entries where org_id = ${s.f.org}`)[0]).toMatchObject({ n: 320, d: 320 })
  })

  test('writing: ten states, each is written, and never against what the person said last', async () => {
    const p = s.sonar.project('shop', { url: repository })
    const issues = Array.from({ length: 10 }, (_, n) => s.sonar.issue(p.key, { file: `src/a${n}.ts`, line: 3 }))
    const id = await s.sonarSource({ writesBack: true })
    for (let round = 0; round < 30; round++) {
      s.f.after(61_000)
      const wanted = round % 2 === 0 ? 'not_a_problem' : 'new'
      const now = await list()
      const said = await s.ask(P().editor, 'POST', '/findings/state', { findings: now.map((one) => ({ id: one.id, version: one.version })), state: wanted, ...(wanted === 'new' ? {} : { reason: `Round ${round}.` }) })
      expect(said.status).toBe(200)
      s.server.forget()
      for (let kill = 0; kill < 2; kill++) {
        await writeThere(killed(round * 2 + kill, 40), s.f.org, id).catch(() => void deaths++)
        s.f.after(20 * 60_000)
      }
      expect(await s.jobs()).toEqual([])
      s.f.after(3 * 3_600_000)
      expect(await s.jobs()).toEqual([])
      expect([round, issues.map(({ resolution }) => resolution)]).toEqual([round, Array(10).fill(wanted === 'new' ? null : 'FALSE-POSITIVE')])
      expect([round, s.server.seen.filter(({ path }) => path.includes('do_transition')).length]).toEqual([round, 10])
      expect([round, issues.map(({ comments }) => comments.length)]).toEqual([round, Array(10).fill(Math.floor(round / 2) + 1)])
    }
    expect(deaths).toBeGreaterThan(20)
    expect((await db()`select count(*)::int as n from security_source_entries where org_id = ${s.f.org} and (wants is not null or refused is not null)`)[0]).toEqual({ n: 0 })
  })
})

test('two copies read the same scanner at the same moment: one does, and the other one comes back', async () => {
  const p = s.sonar.project('shop', { url: repository })
  for (let n = 0; n < 150; n++) s.sonar.issue(p.key, { file: `src/a${n}.ts`, line: 3 })
  const added = await s.ask(P().admin, 'POST', '/sources', { kind: 'sonarqube', address: 'https://sonar.fabrikam.test', key: KEYS.sonar })
  const at = new Date(s.f.w.clock.now)
  const both = await Promise.all([readScanner(s.env, s.f.org, added.body.id, at), readScanner(s.env, s.f.org, added.body.id, at)])
  expect(both.filter((one) => typeof one === 'object')).toHaveLength(1)
  expect((await list()).length).toBe(150)
})

/** A copy that stands still before one of its transactions, until something else happened. `onPage`: after it kept its nth page. */
function stuck(name: string, meanwhile: () => Promise<void>, onPage?: (n: number) => void): SourcesEnv {
  let was = false
  let pages = 0
  const withOrg = (async (...args: Parameters<typeof s.env.db.withOrg>) => {
    if (!was && args[2]?.name === name) {
      was = true
      await meanwhile()
    }
    const answer = await s.env.db.withOrg(...args)
    if (args[2]?.name === 'security.source_page') onPage?.(++pages)
    return answer
  }) as typeof s.env.db.withOrg
  const slow = { ...s.env.db, withOrg }
  return { ...s.env, db: slow, findings: { ...s.env.findings, db: slow } as SourcesEnv['findings'] }
}
test.each(['security.source_page', 'security.source_take'])('a copy that stood still at %s until another one had read everything keeps nothing of what it saw before', async (name) => {
  const p = s.sonar.project('shop', { url: repository })
  const issues = Array.from({ length: 230 }, (_, n) => s.sonar.issue(p.key, { file: `src/a${n}.ts`, line: 3 }))
  const id = await s.sonarSource()
  s.f.after(3_700_000)
  p.analysed = s.f.w.clock.now
  let others = 0
  await readScanner(stuck(name, async () => {
    s.f.after(7 * 3_600_000)
    Object.assign(issues[0]!, { status: 'CLOSED', resolution: 'FIXED' })
    s.sonar.issue(p.key, { file: 'src/new.ts', line: 3 })
    p.analysed = s.f.w.clock.now
    await readScanner(s.env, s.f.org, id, new Date(s.f.w.clock.now))
    others++
  }), s.f.org, id, new Date(s.f.w.clock.now)).catch(() => {})
  expect(others).toBe(1)
  const all = await list()
  expect([all.length, all.find(({ path }) => path === 'src/a0.ts')?.state, all.find(({ path }) => path === 'src/new.ts')?.state]).toEqual([231, 'repaired', 'new'])
  expect((await db()`select count(*)::int as n from security_source_pages where org_id = ${s.f.org}`)[0]).toEqual({ n: 0 })
  expect((await db()`select e.state, count(*)::int as n from security_source_entries e where e.org_id = ${s.f.org} group by 1 order by 1`).map((row: object) => ({ ...row }))).toEqual([{ state: 'fixed', n: 1 }, { state: 'open', n: 230 }])
})

test('an entry that moves to the next page while it is read comes in once, and a secret in its text is kept nowhere, not even between two pages', async () => {
  const secret = `ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)}`
  const p = s.sonar.project('shop', { url: repository })
  for (let n = 0; n < 501; n++) s.sonar.issue(p.key, { file: `src/a${n}.ts`, line: 3, message: `The token ${secret} stands in the code` })
  const id = (await s.ask(P().admin, 'POST', '/sources', { kind: 'sonarqube', address: 'https://sonar.fabrikam.test', key: KEYS.sonar })).body.id as string
  let kept = ''
  await readScanner(stuck('security.source_read_pages', async () => {
    kept = JSON.stringify(await db()`select entries from security_source_pages where org_id = ${s.f.org}`)
  }, (n) => {
    // the first page is there: somebody finds another one, which stands before all others
    if (n !== 1) return
    s.sonar.issue(p.key, { file: 'src/new.ts', line: 3 })
    p.issues.unshift(p.issues.pop()!)
  }), s.f.org, id, new Date(s.f.w.clock.now))
  const all = await list()
  expect([all.length, new Set(all.map(({ path }) => path)).size]).toEqual([501, 501])
  expect(kept.length).toBeGreaterThan(10_000)
  expect(kept).not.toContain(secret)
  expect(JSON.stringify(all)).not.toContain(secret)
})

test('what a person said while its scanner was read stands, although the answer that comes in is from before', async () => {
  const p = s.sonar.project('shop', { url: repository })
  s.sonar.issue(p.key, { file: 'src/a.ts', line: 3 })
  const id = await s.sonarSource({ writesBack: true })
  s.f.after(3_700_000)
  p.analysed = s.f.w.clock.now
  await readScanner(stuck('security.source_take', async () => {
    s.f.after(1_000)
    const [one] = await list()
    expect((await s.ask(P().editor, 'POST', '/findings/state', { findings: [{ id: one!.id, version: one!.version }], state: 'not_a_problem', reason: 'It is a test.' })).status).toBe(200)
    await writeThere(s.env, s.f.org, id)
    expect(p.issues[0]!.resolution).toBe('FALSE-POSITIVE')
  }), s.f.org, id, new Date(s.f.w.clock.now))
  expect((await list()).map(({ state }) => state)).toEqual(['not_a_problem'])
  expect((await db()`select state from security_source_entries where org_id = ${s.f.org}`).map((row: object) => ({ ...row }))).toEqual([{ state: 'not_a_problem' }])
})

test('somebody says something else while their first word is written there: the second one is written too', async () => {
  const p = s.sonar.project('shop', { url: repository })
  s.sonar.issue(p.key, { file: 'src/a.ts', line: 3 })
  const id = await s.sonarSource({ writesBack: true })
  const say = async (state: string, reason?: string) => {
    const [one] = await list()
    s.f.after(1_000)
    expect((await s.ask(P().editor, 'POST', '/findings/state', { findings: [{ id: one!.id, version: one!.version }], state, ...(reason ? { reason } : {}) })).status).toBe(200)
  }
  await say('not_a_problem', 'It is a test.')
  await writeThere(stuck('security.source_write_end', () => say('new')), s.f.org, id)
  s.f.after(61_000)
  expect(await s.jobs()).toEqual([])
  expect([p.issues[0]!.resolution, (await list())[0]!.state]).toEqual([null, 'new'])
  expect((await db()`select count(*)::int as n from security_source_entries where org_id = ${s.f.org} and wants is not null`)[0]).toEqual({ n: 0 })
})
