/**
 * Other scanners are read (SCN-3): what they find is in the list with the scanner's name, number and link, nothing is lost or doubled whatever happens in the
 * middle, and only the scanner's own word closes something.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { CodeFinding, FindingSource } from '@nexgile/platform-client'
import { whileShut } from '../../../../test/helpers/shut-organisation.ts'
import type { SonarProject, SnykProject } from '../../../../test/fakes/fake-scanners.ts'
import { SOURCE_LIMITS } from '../env.ts'
import { askForDue } from '../read.ts'
import { KEYS, SNYK_ORG, SONAR, sourcesWorld, type SourcesWorld } from './sources-world.ts'

setDefaultTimeout(60_000)

let s: SourcesWorld
let n = 0
const HOUR = 3_600_000
const P = () => s.f.ctx.members.A
const db = () => s.f.w.t.admin

beforeAll(async () => {
  s = await sourcesWorld('sources')
})
afterAll(async () => {
  await s?.close()
})
beforeEach(async () => {
  await db()`delete from security_sources where org_id = ${s.f.org}`
  await db()`delete from jobs where kind like 'security.%'`
  s.server.clearFaults()
  s.server.forget()
  s.sonar.shuffles = false
  ;(s.sonar.projects as Map<string, unknown>).clear()
  ;(s.cloud.projects as Map<string, unknown>).clear()
  ;(s.snyk.projects as Map<string, unknown>).clear()
  await s.f.anew()
  repository = `https://github.com/${await nameOf(s.f.repository)}`
})
let repository = ''
const nameOf = async (id: string): Promise<string> => ((await db()`select full_name from repositories where id = ${id}`)[0] as { full_name: string }).full_name
/** A project of the server for the repository of this test. */
const project = (more: object = {}): SonarProject => s.sonar.project(`shop-${++n}`, { url: repository, ...more })
const list = async (query = 'state=all', repositoryId = s.f.repository): Promise<CodeFinding[]> => (await s.ask(P().editor, 'GET', `/findings?limit=100&repositoryId=${repositoryId}&${query}`)).body.items
const source = async (id: string): Promise<FindingSource> => (await s.ask(P().admin, 'GET', '/sources')).body.items.find((one: FindingSource) => one.id === id)
const entries = async () => [...(await db()`select e.key, e.state, f.state as finding from security_source_entries e join security_findings f on f.id = e.finding_id where f.repository_id = ${s.f.repository} order by e.key`)] as Array<{ key: string; state: string; finding: string }>
/** An hour later the next reading comes by itself. */
const anHourLater = async (hours = 1) => {
  s.f.after(hours * HOUR + 60_000)
  await whileShut(s.f.w.t.admin, s.f.org, async () => expect(await askForDue(s.env)).toBe(0))
  await askForDue(s.env)
  expect(await s.jobs()).toEqual([])
}

describe('SonarQube', () => {
  test('each entry is in the list with the name, the number and the link of the scanner, and its kind and severity', async () => {
    const p = project()
    const issue = s.sonar.issue(p.key, { file: 'src/search.ts', line: 31, severity: 'CRITICAL' })
    const spot = s.sonar.hotspot(p.key, { file: 'src/login.ts', line: 4, message: 'Make sure this weak hash is not used for something secret.' })
    s.sonar.issue(p.key, { status: 'RESOLVED', resolution: 'FALSE-POSITIVE' })
    const id = await s.sonarSource()
    const found = await list()
    expect(found.map(({ title, severity, kind, path, startLine, state }) => ({ title, severity, kind, path, startLine, state }))).toEqual([
      { title: 'Queries should not be put together out of texts', severity: 'high', kind: 'sql_injection', path: 'src/search.ts', startLine: 31, state: 'new' },
      { title: 'Make sure this weak hash is not used for something secret.', severity: 'low', kind: 'weak_cryptography', path: 'src/login.ts', startLine: 4, state: 'new' },
    ])
    const one = (await s.ask(P().editor, 'GET', `/findings/${found[0]!.id}`)).body as CodeFinding
    expect(one.entries).toEqual([{ source: 'SonarQube', number: 'typescript:S2077', url: `${SONAR}/project/issues?id=${p.key}&open=${issue.key}&issues=${issue.key}`, state: 'open', isWaiting: false, lastSeenAt: expect.any(String), refused: null }] as never)
    expect(one.foundBy).toEqual([expect.objectContaining({ kind: 'scanner', name: 'SonarQube' })] as never)
    expect(await entries()).toEqual([{ key: issue.key, state: 'open', finding: 'new' }, { key: `hotspot:${spot.key}`, state: 'open', finding: 'new' }].sort((a, b) => (a.key < b.key ? -1 : 1)))
    expect(await source(id)).toMatchObject({ kind: 'sonarqube', name: 'SonarQube', address: SONAR, hasKey: true, problem: null, open: 2, projects: { on: 1, all: 1, unplaced: 0, troubled: 0 }, lastReadAt: expect.any(String) })
  })

  test('a place to look at has the kind that its category says, when the rule says none', async () => {
    const p = project()
    for (const [n, category] of ['command-injection', 'path-traversal-injection', 'others'].entries()) s.sonar.hotspot(p.key, { file: `src/place-${n + 1}.ts`, line: 3, rule: `typescript:S99${n}`, category, message: `Look at place ${n + 1}.` })
    await s.sonarSource()
    expect((await list()).map(({ path, kind }) => [path, kind]).sort()).toEqual([['src/place-1.ts', 'command_injection'], ['src/place-2.ts', 'path_traversal'], ['src/place-3.ts', 'other']])
  })

  test('ten readings with changes in between: nothing is lost, nothing doubled, and what was repaired there is repaired here', async () => {
    const p = project()
    const now = new Map<string, string>()
    let line = 0
    for (let i = 0; i < 40; i++) now.set(s.sonar.issue(p.key, { file: `src/f${i % 7}.ts`, line: (line += 60) }).key, 'open')
    await s.sonarSource()
    s.sonar.shuffles = true
    for (let round = 0; round < 10; round++) {
      s.f.after(60_000)
      p.analysed = s.f.w.clock.now
      const open = p.issues.filter((one) => one.resolution === null)
      for (const one of open.slice(0, 3)) Object.assign(one, { status: 'CLOSED', resolution: 'FIXED' })
      if (round % 3 === 2) Object.assign(p.issues.find((one) => one.resolution === 'FIXED')!, { status: 'REOPENED', resolution: null })
      for (let i = 0; i < 4; i++) s.sonar.issue(p.key, { file: `src/g${round}.ts`, line: 10 + i * 60 })
      // lines move between two readings
      for (const one of p.issues.filter((x) => x.file === 'src/f3.ts')) one.line += 2
      await anHourLater()
      const [mine, theirs] = [await entries(), new Map(p.issues.map((one) => [one.key, one.resolution === null ? 'open' : 'fixed']))]
      expect(new Map(mine.map((one) => [one.key, one.state]))).toEqual(theirs)
      for (const one of mine) expect([one.key, one.finding]).toEqual([one.key, one.state === 'open' ? 'new' : 'repaired'])
    }
    const all = await list()
    expect(new Set((await db()`select finding_id from security_source_entries e join security_findings f on f.id = e.finding_id where f.repository_id = ${s.f.repository}`).map((row: { finding_id: string }) => row.finding_id)).size).toBe(p.issues.length)
    expect(all.length).toBe(Math.min(100, p.issues.length))
  })

  test('1,200 entries come page by page', async () => {
    const p = project()
    for (let i = 0; i < 1_200; i++) s.sonar.issue(p.key, { file: `src/big${i % 40}.ts`, line: 1 + i * 30 })
    await s.sonarSource()
    expect((await entries()).length).toBe(1_200)
    expect(s.server.seen.filter(({ path }) => path.startsWith('/api/issues/search')).length).toBe(3)
  })

  test('only half of the pages come: nothing is closed, the page says why, and the rest is read later', async () => {
    const p = project()
    for (let i = 0; i < 700; i++) s.sonar.issue(p.key, { file: `src/half${i % 20}.ts`, line: 1 + i * 30 })
    const id = await s.sonarSource()
    s.f.after(60_000)
    p.analysed = s.f.w.clock.now
    for (const one of p.issues.slice(0, 600)) Object.assign(one, { status: 'CLOSED', resolution: 'FIXED' })
    for (let i = 0; i < 600; i++) s.sonar.issue(p.key, { file: `src/later${i % 20}.ts`, line: 1 + i * 30 })
    // the second page and everything after it fail
    s.server.fail({ path: 'p=2', times: Infinity }, { kind: 'status', status: 500 })
    await anHourLater()
    expect((await entries()).filter((one) => one.state === 'open').length).toBe(700)
    expect((await source(id)).problem).toBe('away')
    s.server.clearFaults()
    s.f.after(SOURCE_LIMITS.againMs)
    await anHourLater(0)
    const now = await entries()
    expect([now.length, now.filter((one) => one.state === 'open').length, now.filter((one) => one.finding === 'repaired').length]).toEqual([1_300, 700, 600])
    expect((await source(id)).problem).toBe(null)
  })

  test('it asks for time: nothing is asked of it before, and it goes on where it stood', async () => {
    const p = project()
    for (let i = 0; i < 700; i++) s.sonar.issue(p.key, { file: `src/wait${i % 20}.ts`, line: 1 + i * 30 })
    s.server.fail({ path: 'p=2' }, { kind: 'status', status: 429, retryAfter: 600 })
    const id = await s.sonarSource()
    const before = await source(id)
    expect([before.problem, Date.parse(before.nextReadAt) - s.f.w.clock.now]).toEqual(['wait', 600_000])
    // somebody presses "Read now" in between
    const pressed = await s.ask(P().editor, 'POST', `/sources/${id}/reading`)
    expect([pressed.status, pressed.body.error.details.reason]).toEqual([409, 'wait'])
    s.server.forget()
    s.f.after(300_000)
    expect(await s.jobs()).toEqual([])
    expect(s.server.requests).toBe(0)
    s.f.after(301_000)
    expect(await s.jobs()).toEqual([])
    expect((await entries()).length).toBe(700)
    // the first page was kept
    expect(s.server.seen.filter(({ path }) => /issues\/search.*[?&]p=1\b/.test(path)).length).toBe(0)
    expect((await source(id)).problem).toBe(null)
  })

  test('a project is gone, or its key may not see it any more: nothing is closed', async () => {
    const p = project()
    s.sonar.issue(p.key)
    const id = await s.sonarSource()
    ;(s.sonar.projects as Map<string, unknown>).delete(p.key)
    await anHourLater()
    expect((await entries()).map(({ state, finding }) => [state, finding])).toEqual([['open', 'new']])
    s.sonar.revoke(KEYS.sonar)
    await anHourLater()
    expect((await source(id)).problem).toBe('key_refused')
    expect((await list()).map(({ state }) => state)).toEqual(['new'])
    s.sonar.token(KEYS.sonar, { administer: true })
  })

  test('what was repaired here after the scanner looked last is not opened by its old answer, and is by a newer one', async () => {
    const p = project()
    s.sonar.issue(p.key, { file: 'src/search.ts', line: 31 })
    await s.sonarSource()
    const [one] = await list()
    s.f.after(60_000)
    expect((await s.ask(P().editor, 'POST', '/findings/state', { findings: [{ id: one!.id, version: one!.version }], state: 'repaired' })).status).toBe(200)
    await anHourLater()
    expect((await list()).map(({ state }) => state)).toEqual(['repaired'])
    s.f.after(60_000)
    p.analysed = s.f.w.clock.now
    await anHourLater()
    expect((await list()).map(({ state }) => state)).toEqual(['new'])
  })
})

describe('Snyk', () => {
  const VERSION = { name: 'lodash', version: '4.17.15', fixedIn: '4.17.21' }
  const packages = (file = 'package.json'): SnykProject => s.snyk.project(SNYK_ORG, repository, file)

  test('packages and code, with what it knows of them', async () => {
    const p = packages()
    const issue = s.snyk.issue(p.id, { dependency: VERSION, problems: ['CVE-2020-8203'], isReached: true })
    s.snyk.issue(p.id, { type: 'license', title: 'GPL-3.0 licence', key: 'snyk:lic:npm:x', dependency: { name: 'x', version: '1.0.0', fixedIn: null } })
    const code = s.snyk.project(SNYK_ORG, repository, 'src')
    s.snyk.issue(code.id, { type: 'code', key: 'javascript/Sqli', title: 'SQL Injection', cwe: [89], at: { file: 'src/search.ts', line: 31 } })
    const id = await s.snykSource()
    const found = (await list()).sort((a, b) => a.title.localeCompare(b.title))
    expect(found.map(({ title, kind, severity, path }) => ({ title, kind, severity, path }))).toEqual([
      { title: 'lodash: Prototype Pollution', kind: 'vulnerable_dependency', severity: 'high', path: 'package.json' },
      { title: 'SQL Injection', kind: 'sql_injection', severity: 'high', path: 'src/search.ts' },
    ])
    const one = (await s.ask(P().editor, 'GET', `/findings/${found[0]!.id}`)).body as CodeFinding
    expect(one.dependency).toEqual({ ecosystem: 'npm', name: 'lodash', version: '4.17.15', fixedIn: '4.17.21' })
    expect(one.advisories).toContain('CVE-2020-8203')
    expect(one.reach).toMatchObject({ reach: 'reached', by: 'Snyk', from: [] })
    expect(one.entries).toEqual([expect.objectContaining({ source: 'Snyk', number: issue.key, state: 'open' })] as never)
    expect(await source(id)).toMatchObject({ kind: 'snyk', name: 'Snyk', account: SNYK_ORG, open: 2 })
  })

  test('200 entries in 3 repositories, and then two are repaired', async () => {
    const others = await Promise.all([0, 1].map((i) => s.f.newRepository(`acme/other-${++n}-${i}`)))
    const names = [repository, ...(await Promise.all(others.map(async (id) => `https://github.com/${await nameOf(id)}`)))]
    const all = names.map((url) => s.snyk.project(SNYK_ORG, url, 'package.json'))
    for (let i = 0; i < 200; i++) s.snyk.issue(all[i % 3]!.id, { key: `SNYK-JS-P${i}-1`, dependency: { name: `p${i}`, version: '1.0.0', fixedIn: '1.0.1' } })
    await s.snykSource()
    const count = async () => Object.fromEntries((await db()`select f.state, count(*)::int as n from security_findings f where f.repository_id = any(${db().array([s.f.repository, ...others], 'UUID')}) group by 1`).map(({ state, n: many }: { state: string; n: number }) => [state, many]))
    expect(await count()).toEqual({ new: 200 })
    s.f.after(60_000)
    for (const one of all) one.tested = s.f.w.clock.now
    all[0]!.issues.slice(0, 2).forEach((one) => (one.status = 'resolved'))
    await anHourLater()
    expect(await count()).toEqual({ new: 198, repaired: 2 })
  })
})

describe('two scanners and our own', () => {
  test('the same place, found by two, is one finding with both names; one of them says that it is repaired: it stays open until both do', async () => {
    const p = project()
    const issue = s.sonar.issue(p.key, { file: 'src/search.ts', line: 31 })
    const code = s.snyk.project(SNYK_ORG, repository, 'src')
    const theirs = s.snyk.issue(code.id, { type: 'code', key: 'javascript/Sqli', title: 'SQL Injection', cwe: [89], at: { file: 'src/search.ts', line: 31 } })
    await s.sonarSource()
    await s.snykSource()
    const found = await list()
    expect(found.map((one) => one.foundBy.map(({ name }) => name).sort())).toEqual([['Snyk', 'SonarQube']])
    s.f.after(60_000)
    p.analysed = code.tested = s.f.w.clock.now
    Object.assign(issue, { status: 'CLOSED', resolution: 'FIXED' })
    await anHourLater()
    expect((await list()).map(({ state }) => state)).toEqual(['new'])
    theirs.status = 'resolved'
    await anHourLater()
    expect((await list()).map(({ state }) => state)).toEqual(['repaired'])
  })
})
