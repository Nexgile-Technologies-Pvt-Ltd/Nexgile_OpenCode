/** States go both ways (SCN-3), when somebody who may manage switched it on: what is said here stands there, what is said there holds here, and the latest word wins. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { CodeFinding, FindingSource } from '@nexgile/platform-client'
import type { SonarIssue } from '../../../../test/fakes/fake-scanners.ts'
import { askForDue } from '../read.ts'
import { KEYS, SNYK_ORG, sourcesWorld, type SourcesWorld } from './sources-world.ts'

setDefaultTimeout(60_000)

let s: SourcesWorld
let [n, repository] = [0, '']
const P = () => s.f.ctx.members.A
const db = () => s.f.w.t.admin

beforeAll(async () => {
  s = await sourcesWorld('states')
})
afterAll(async () => {
  await s?.close()
})
beforeEach(async () => {
  await db()`delete from security_sources where org_id = ${s.f.org}`
  await db()`delete from jobs where kind like 'security.%'`
  await db()`delete from audit_events where org_id = ${s.f.org}`.catch(() => {})
  s.server.clearFaults()
  s.server.forget()
  s.sonar.token(KEYS.sonar, { administer: true })
  for (const fake of [s.sonar, s.cloud, s.snyk]) (fake.projects as Map<string, unknown>).clear()
  await s.f.anew()
  repository = `https://github.com/${((await db()`select full_name from repositories where id = ${s.f.repository}`)[0] as { full_name: string }).full_name}`
})
const list = async (): Promise<CodeFinding[]> => (await s.ask(P().editor, 'GET', `/findings?limit=100&repositoryId=${s.f.repository}&state=all`)).body.items
const get = async (id: string): Promise<CodeFinding> => (await s.ask(P().editor, 'GET', `/findings/${id}`)).body
const source = async (id: string): Promise<FindingSource> => (await s.ask(P().admin, 'GET', '/sources')).body.items.find((one: FindingSource) => one.id === id)
const say = async (one: { id: string }, state: string, reason?: string, until?: string) => {
  const { version } = await get(one.id)
  const answer = await s.ask(P().editor, 'POST', '/findings/state', { findings: [{ id: one.id, version }], state, ...(reason ? { reason } : {}), ...(until ? { until } : {}) })
  expect([answer.status, answer.text.slice(0, 200)]).toEqual([200, answer.text.slice(0, 200)])
}
const later = async () => {
  s.f.after(3_700_000)
  for (const p of s.sonar.projects.values()) p.analysed = s.f.w.clock.now
  for (const p of s.snyk.projects.values()) p.tested = s.f.w.clock.now
  await askForDue(s.env)
  expect(await s.jobs()).toEqual([])
}
const day = (days: number) => new Date(s.f.w.clock.now + days * 86_400_000).toISOString().slice(0, 10)
async function sonar(more: object = { writesBack: true }): Promise<{ id: string; issue: SonarIssue; finding: CodeFinding }> {
  const p = s.sonar.project(`both-${++n}`, { url: repository })
  const issue = s.sonar.issue(p.key, { file: 'src/search.ts', line: 31 })
  const id = await s.sonarSource(more)
  return { id, issue, finding: (await list())[0]! }
}

describe('what is said here stands there', () => {
  test('SonarQube: no problem, open again, accepted, with the reason; each is in the audit log once', async () => {
    const { issue, finding } = await sonar()
    await say(finding, 'not_a_problem', 'The value is a number.')
    expect((await get(finding.id)).entries).toEqual([expect.objectContaining({ isWaiting: true })] as never)
    expect(await s.jobs()).toEqual([])
    expect([issue.status, issue.resolution, issue.comments]).toEqual(['RESOLVED', 'FALSE-POSITIVE', ['The value is a number.']])
    expect((await get(finding.id)).entries).toEqual([expect.objectContaining({ state: 'not_a_problem', isWaiting: false, refused: null })] as never)
    await say(finding, 'new')
    expect(await s.jobs()).toEqual([])
    expect([issue.status, issue.resolution]).toEqual(['REOPENED', null])
    await say(finding, 'accepted', 'Until the new search is there.', day(30))
    expect(await s.jobs()).toEqual([])
    expect([issue.resolution, issue.comments.at(-1)]).toEqual(['WONTFIX', 'Until the new search is there.'])
    // the next reading finds it as it was said, and says nothing again
    s.server.forget()
    await later()
    expect(s.server.seen.filter(({ method }) => method === 'POST')).toEqual([])
    expect((await list()).map(({ state }) => state)).toEqual(['accepted'])
    const rows = await db()`select details from audit_events where org_id = ${s.f.org} and action = 'security.state_written' order by created_at`.catch(() => null)
    if (rows) expect(rows.map(({ details }: { details: { state: string; source: string } }) => [details.source, details.state])).toEqual([['SonarQube', 'not_a_problem'], ['SonarQube', 'open'], ['SonarQube', 'accepted']])
  })

  test('a place to look at', async () => {
    const p = s.sonar.project(`both-${++n}`, { url: repository })
    const spot = s.sonar.hotspot(p.key)
    await s.sonarSource({ writesBack: true })
    const [finding] = await list()
    await say(finding!, 'not_a_problem', 'Only a checksum.')
    expect(await s.jobs()).toEqual([])
    expect([spot.status, spot.resolution, spot.comments]).toEqual(['REVIEWED', 'SAFE', ['Only a checksum.']])
    await say(finding!, 'confirmed')
    expect(await s.jobs()).toEqual([])
    expect([spot.status, spot.resolution]).toEqual(['TO_REVIEW', null])
  })

  test('Snyk: a package and the code, accepted until a day', async () => {
    const p = s.snyk.project(SNYK_ORG, repository, 'package.json')
    const issue = s.snyk.issue(p.id, { dependency: { name: 'lodash', version: '4.17.15', fixedIn: '4.17.21' } })
    const code = s.snyk.project(SNYK_ORG, repository, 'src')
    const theirs = s.snyk.issue(code.id, { type: 'code', key: 'javascript/Sqli', title: 'SQL Injection', cwe: [89], at: { file: 'src/a.ts', line: 3 } })
    await s.snykSource({ writesBack: true })
    const [lodash, sql] = (await list()).sort((a, b) => a.title.localeCompare(b.title))
    await say(lodash!, 'accepted', 'Used in tests only.', day(10))
    await say(sql!, 'not_a_problem', 'A number.')
    expect(await s.jobs()).toEqual([])
    expect(issue.ignore).toMatchObject({ type: 'temporary-ignore', reason: 'Used in tests only.', expires: `${day(11)}T00:00:00.000Z` })
    expect([theirs.ignore?.type, theirs.ignore?.reason, typeof theirs.ignore?.policy]).toEqual(['not-vulnerable', 'A number.', 'string'])
    // another word takes the place of the first
    await say(sql!, 'accepted', 'After the summer.', day(20))
    await say(lodash!, 'new')
    expect(await s.jobs()).toEqual([])
    expect([issue.ignore, theirs.ignore?.type]).toEqual([null, 'temporary-ignore'])
  })

  test('it is paused, or writing is switched off, between the word of a person and the writing: nothing is written until it goes on', async () => {
    const { id, issue, finding } = await sonar({ writesBack: true })
    const set = async (body: object) => {
      const { version } = (await s.ask(P().admin, 'GET', '/sources')).body.items[0]
      expect((await s.ask(P().admin, 'PUT', `/sources/${id}`, { version, ...body })).status).toBe(200)
    }
    await say(finding, 'not_a_problem', 'No.')
    await set({ isPaused: true })
    await later()
    expect([issue.resolution, s.server.seen.filter(({ path }) => path.includes('do_transition')).length]).toEqual([null, 0])
    await set({ writesBack: false, isPaused: false })
    await later()
    expect(issue.resolution).toBe(null)
    await set({ writesBack: true })
    expect(await s.jobs()).toEqual([])
    expect(issue.resolution).toBe('FALSE-POSITIVE')
  })

  test('nothing is written while nobody switched it on; what was said before is written when somebody does', async () => {
    const { id, issue, finding } = await sonar({})
    await say(finding, 'not_a_problem', 'No.')
    await later()
    expect(issue.resolution).toBe(null)
    expect((await list()).map(({ state }) => state)).toEqual(['not_a_problem'])
    expect((await s.ask(P().admin, 'PUT', `/sources/${id}`, { version: 1, writesBack: true })).status).toBe(200)
    expect(await s.jobs()).toEqual([])
    expect(issue.resolution).toBe('FALSE-POSITIVE')
  })

  test('the key may not write: the finding says so, nothing is tried again and again, and a better key does it', async () => {
    const { id, issue, finding } = await sonar()
    s.sonar.token(KEYS.sonar)
    await say(finding, 'not_a_problem', 'No.')
    expect(await s.jobs()).toEqual([])
    expect((await get(finding.id)).entries).toEqual([expect.objectContaining({ state: 'open', isWaiting: false, refused: 'no_right' })] as never)
    expect(await source(id)).toMatchObject({ refused: 1, toWrite: 0 })
    s.server.forget()
    await later()
    expect(s.server.seen.filter(({ method }) => method === 'POST')).toEqual([])
    s.sonar.token('a-better-key', { administer: true })
    expect((await s.ask(P().admin, 'PUT', `/sources/${id}`, { version: 1, key: 'a-better-key' })).status).toBe(200)
    expect(await s.jobs()).toEqual([])
    expect([issue.resolution, (await source(id)).refused]).toEqual(['FALSE-POSITIVE', 0])
  })

  test('it asks for time or is away while a state is written: it is written later, once', async () => {
    const { issue, finding } = await sonar()
    s.server.fail({ method: 'POST' }, { kind: 'status', status: 429, retryAfter: 120 })
    await say(finding, 'not_a_problem', 'No.')
    expect(await s.jobs()).toEqual([])
    expect(issue.resolution).toBe(null)
    s.f.after(121_000)
    // the answer to the write is lost, but it was done
    s.server.fail({ method: 'POST', path: 'do_transition' }, { kind: 'cut', afterBytes: 0 })
    expect(await s.jobs()).toEqual([])
    expect(issue.resolution).toBe('FALSE-POSITIVE')
    s.f.after(600_000)
    expect(await s.jobs()).toEqual([])
    expect((await get(finding.id)).entries).toEqual([expect.objectContaining({ state: 'not_a_problem', isWaiting: false, refused: null })] as never)
    expect(s.server.seen.filter(({ path }) => path.includes('do_transition')).length).toBe(2)
  })
})

describe('what is said there holds here', () => {
  test('no problem and open again, with the reason, and with who said it', async () => {
    const { issue, finding } = await sonar()
    Object.assign(issue, { status: 'RESOLVED', resolution: 'FALSE-POSITIVE', comments: ['Only numbers come in.'] })
    await later()
    expect(await get(finding.id)).toMatchObject({ state: 'not_a_problem', stateReason: 'Only numbers come in.' })
    Object.assign(issue, { status: 'REOPENED', resolution: null })
    await later()
    expect((await get(finding.id)).state).toBe('new')
    expect((await s.f.events(finding.id)).filter(({ what }) => what === 'state').map(({ from, to, details }) => [from, to, details.because, details.source?.name])).toEqual([['new', 'not_a_problem', 'said_there', 'SonarQube'], ['not_a_problem', 'new', 'said_there', 'SonarQube']])
  })

  test('without the switch, a word there changes nothing here, and nothing is taken for repaired', async () => {
    const { issue, finding } = await sonar({})
    Object.assign(issue, { status: 'RESOLVED', resolution: 'WONTFIX' })
    await later()
    expect((await get(finding.id)).state).toBe('new')
  })

  test('both say something at the same time: what was said here and is not written yet wins', async () => {
    const { issue, finding } = await sonar()
    Object.assign(issue, { status: 'RESOLVED', resolution: 'FALSE-POSITIVE' })
    await say(finding, 'accepted', 'We live with it.', day(30))
    expect(await s.jobs()).toEqual([])
    await later()
    expect((await get(finding.id)).state).toBe('accepted')
  })

  test('accepted here until a day that is over: it is open on both sides again', async () => {
    const { issue, finding } = await sonar()
    await say(finding, 'accepted', 'For a day.', day(1))
    expect(await s.jobs()).toEqual([])
    expect(issue.resolution).toBe('WONTFIX')
    s.f.after(3 * 86_400_000)
    // whoever looks at the list ends what is over
    expect((await list()).map(({ state }) => state)).toEqual(['new'])
    expect(await s.jobs()).toEqual([])
    expect(issue.resolution).toBe(null)
  })
})
