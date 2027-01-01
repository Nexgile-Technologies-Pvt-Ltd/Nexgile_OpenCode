/** What GitHub and GitLab find themselves, and the files of their pipelines (SCN-3), read from the made-up hosts of the stack, which refuse what the real ones refuse. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { CodeFinding, FindingSource } from '@nexgile/platform-client'
import { askForDue } from '../read.ts'
import { ALL_RIGHTS, GITHUB, GITLAB_PROJECT, type HostsWorld, hostsWorld } from './hosts-world.ts'

setDefaultTimeout(90_000)

let h: HostsWorld
const P = () => h.s.f.ctx.members.A
const db = () => h.s.f.w.t.admin
const alerts = () => h.gh.state.alerts

beforeAll(async () => {
  h = await hostsWorld('hosts')
}, 120_000)
afterAll(async () => {
  await h?.close()
})
beforeEach(async () => {
  await h.anew()
})

async function add(kind: 'github' | 'gitlab' | 'pipeline', more: object = {}): Promise<string> {
  const added = await h.s.ask(P().admin, 'POST', '/sources', { kind, ...(kind === 'pipeline' ? { result: 'security' } : {}), ...more })
  expect([added.status, added.text.slice(0, 300)]).toEqual([201, added.text.slice(0, 300)])
  expect(await h.s.jobs()).toEqual([])
  return added.body.id
}
const later = async (ms = 3_700_000) => {
  h.s.f.after(ms)
  await askForDue(h.s.env)
  expect(await h.s.jobs()).toEqual([])
}
const list = async (repository = h.github, query = 'state=all'): Promise<CodeFinding[]> => (await h.s.ask(P().editor, 'GET', `/findings?limit=100&repositoryId=${repository}&${query}`)).body.items
const get = async (id: string): Promise<CodeFinding> => (await h.s.ask(P().editor, 'GET', `/findings/${id}`)).body
const source = async (id: string): Promise<FindingSource> => (await h.s.ask(P().admin, 'GET', '/sources')).body.items.find((one: FindingSource) => one.id === id)
const problems = async () => (await db()`select p.problem from security_source_projects p join repositories r on r.id = p.repository_id where p.org_id = ${h.s.f.org} order by r.provider`).map(({ problem }: { problem: string | null }) => problem)
const say = async (one: CodeFinding, state: string, reason?: string, until?: string) => {
  const { version } = await get(one.id)
  const answer = await h.s.ask(P().editor, 'POST', '/findings/state', { findings: [{ id: one.id, version }], state, ...(reason ? { reason } : {}), ...(until ? { until } : {}) })
  expect([answer.status, answer.text.slice(0, 200)]).toEqual([200, answer.text.slice(0, 200)])
  expect(await h.s.jobs()).toEqual([])
}
const inAMonth = () => new Date(h.s.f.w.clock.now + 30 * 86_400_000).toISOString().slice(0, 10)
const sarif = (tool: string, results: Array<{ rule: string; file: string; line: number }>) => JSON.stringify({
  version: '2.1.0', runs: [{ tool: { driver: { name: tool, rules: results.map(({ rule }) => ({ id: rule, shortDescription: { text: `The rule ${rule}` } })) } }, results: results.map(({ rule, file, line }) => ({ ruleId: rule, level: 'error', message: { text: `Broken by ${file}` }, locations: [{ physicalLocation: { artifactLocation: { uri: file }, region: { startLine: line } } }] })) }],
})

describe('GitHub', () => {
  test('its three lists come in with number, link, kind and version; a secret itself is asked for and kept nowhere', async () => {
    alerts().add(GITHUB, 'code', { path: 'src/search.ts', line: 31, level: 'critical' })
    alerts().add(GITHUB, 'secret', { path: 'src/keys.ts', line: 4, validity: 'active' })
    alerts().add(GITHUB, 'package', { name: 'lodash', range: '< 4.17.21', fixedIn: '4.17.21', ghsa: 'GHSA-35jh-r3h4-6jhm', cve: 'CVE-2021-23337' })
    const id = await add('github')
    expect(await source(id)).toMatchObject({ kind: 'github', name: 'GitHub', hasKey: false, problem: null, projects: { on: 1, all: 1 }, open: 3 })
    const found = await Promise.all((await list()).map(({ id: one }) => get(one)))
    const short = found.map((one) => [one.kind, one.severity, one.path, one.startLine, one.entries[0]!.number, one.entries[0]!.url]).sort()
    const page = `${h.gh.webUrl}/${GITHUB}/security`
    expect(short).toEqual([
      ['secret_in_code', 'critical', 'src/keys.ts', 4, '#1', `${page}/secret-scanning/1`], ['sql_injection', 'critical', 'src/search.ts', 31, '#1', `${page}/code-scanning/1`],
      ['vulnerable_dependency', 'high', 'package-lock.json', null, '#1', `${page}/dependabot/1`],
    ])
    expect(found.find(({ dependency }) => dependency)!.dependency).toMatchObject({ name: 'lodash', fixedIn: '4.17.21' })
    expect(found.find(({ dependency }) => dependency)!.advisories).toEqual(expect.arrayContaining(['CVE-2021-23337']))
    expect(alerts().secretsShown).toBe(0)
    const [{ all }] = (await db()`select string_agg(x.t, ' ') as all from (select to_jsonb(f)::text as t from security_findings f union all select to_jsonb(e)::text from security_source_entries e union all select to_jsonb(p)::text from security_finding_places p) x`) as [{ all: string }]
    expect(all).not.toContain('mus_made-up')
  })

  test('230 entries of the code and 120 of packages, on several pages, once', async () => {
    for (let n = 0; n < 230; n++) alerts().add(GITHUB, 'code', { path: `src/a${n}.ts`, line: 3 })
    for (let n = 0; n < 120; n++) alerts().add(GITHUB, 'package', { name: `package-${n}` })
    const id = await add('github')
    expect((await source(id)).open).toBe(350)
    h.gh.requests.length = 0
    await later()
    expect([(await source(id)).open, (await db()`select count(*)::int as n from security_findings where repository_id = ${h.github}`)[0].n]).toEqual([350, 350])
  })

  test('only what the App may read; what it may not read any more, or what is switched off, closes nothing', async () => {
    alerts().add(GITHUB, 'code', {})
    alerts().add(GITHUB, 'package', {})
    const id = await add('github')
    expect((await source(id)).open).toBe(2)
    await h.rights({ ...ALL_RIGHTS, vulnerability_alerts: '' })
    await later()
    expect((await list(h.github, 'state=open')).length).toBe(2)
    await h.rights(ALL_RIGHTS)
    alerts().repository(GITHUB).on.code = false
    await later()
    expect([(await list(h.github, 'state=open')).length, (await source(id)).problem]).toEqual([2, null])
    // all three are off
    Object.assign(alerts().repository(GITHUB).on, { secret: false, package: false })
    await later()
    expect([(await list(h.github, 'state=open')).length, await problems()]).toEqual([2, ['not_switched_on']])
    Object.assign(alerts().repository(GITHUB).on, { code: true, secret: true, package: true })
    await later()
    expect([(await source(id)).open, await problems()]).toEqual([2, [null]])
  })

  test('a token that GitHub does not know any more is trouble, not a list that is switched off', async () => {
    alerts().add(GITHUB, 'code', {})
    const id = await add('github')
    h.gh.state.installationTokens.clear()
    await later()
    expect([(await source(id)).open, (await source(id)).problem]).toEqual([1, 'away'])
    h.forgetTokens()
    await later(1_300_000)
    expect([(await source(id)).open, (await source(id)).problem]).toEqual([1, null])
  })

  test('what is repaired there is repaired here, and what comes back is open again', async () => {
    const [code, weak] = [alerts().add(GITHUB, 'code', {}), alerts().add(GITHUB, 'package', {})]
    await add('github')
    Object.assign(code, { state: 'fixed' })
    await later()
    expect((await list()).map(({ kind, state }) => [kind, state]).sort()).toEqual([['sql_injection', 'repaired'], ['vulnerable_dependency', 'new']])
    Object.assign(code, { state: 'open' })
    Object.assign(weak, { state: 'auto_dismissed' })
    h.s.f.after(60_000)
    alerts().analysed(GITHUB)
    await later()
    expect((await list()).map(({ kind, state }) => [kind, state]).sort()).toEqual([['sql_injection', 'new'], ['vulnerable_dependency', 'repaired']])
  })

  test('states go both ways in each of the lists, with the words that GitHub takes', async () => {
    const made = [alerts().add(GITHUB, 'code', {}), alerts().add(GITHUB, 'secret', { path: 'src/keys.ts', line: 1 }), alerts().add(GITHUB, 'package', {})]
    await add('github', { writesBack: true })
    const found = await list()
    const of = (kind: string) => found.find((one) => one.kind === kind)!
    const kinds = ['sql_injection', 'secret_in_code', 'vulnerable_dependency'].map(of)
    // GitHub takes no more than 280 signs of a reason, and people write emoji
    for (const one of kinds) await say(one, 'not_a_problem', `Only numbers come in. ${'🙂'.repeat(300)}`)
    expect(made.map(({ state, reason }) => [state, reason])).toEqual([['dismissed', 'false positive'], ['resolved', 'false_positive'], ['dismissed', 'inaccurate']])
    expect([...made[0]!.comment!].length).toBe(280)
    for (const one of kinds) await say(one, 'new')
    expect(made.map(({ state }) => state)).toEqual(['open', 'open', 'open'])
    for (const one of kinds) await say(one, 'accepted', 'Until May.', inAMonth())
    expect(made.map(({ state, reason, comment }) => [state, reason, comment])).toEqual([['dismissed', "won't fix", 'Until May.'], ['resolved', 'wont_fix', 'Until May.'], ['dismissed', 'tolerable_risk', 'Until May.']])
    // and what somebody says there
    for (const one of made) Object.assign(one, { state: 'open', reason: null, comment: null })
    await later()
    expect((await list()).map(({ state }) => state)).toEqual(['new', 'new', 'new'])
    Object.assign(made[0]!, { state: 'dismissed', reason: 'used in tests', comment: 'A test.' })
    await later()
    expect(await get(of('sql_injection').id)).toMatchObject({ state: 'not_a_problem', stateReason: 'A test.' })
  })

  test('the App may only read: the state stays with us, and the finding says why', async () => {
    const alert = alerts().add(GITHUB, 'code', {})
    await h.rights({ ...ALL_RIGHTS, security_events: 'read' })
    await add('github', { writesBack: true })
    const [one] = await list()
    await say(one!, 'not_a_problem', 'No.')
    expect([alert.state, (await get(one!.id)).entries[0]!.refused]).toEqual(['open', 'no_right'])
  })

  test('its limit is reached: it is left alone until GitHub wants, and goes on where it stood', async () => {
    for (let n = 0; n < 150; n++) alerts().add(GITHUB, 'code', { path: `src/a${n}.ts` })
    const reset = Math.floor(h.s.f.w.clock.now / 1000) + 1_200
    const off = h.gh.fault({ path: /code-scanning\/alerts/, status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }, body: { message: 'API rate limit exceeded' } } as never)
    const id = await add('github')
    expect((await source(id)).problem).toBe('wait')
    h.gh.requests.length = 0
    await later(60_000)
    expect(h.gh.requests.filter(({ path }) => path.includes('alerts'))).toEqual([])
    off()
    h.s.f.after(1_300_000)
    expect(await h.s.jobs()).toEqual([])
    expect(await source(id)).toMatchObject({ problem: null, open: 150 })
  })
})

describe('GitLab', () => {
  const findings = () => h.gitlab.findings

  test('its report comes in: code, secrets and packages, with number, link, version and whether a package is used', async () => {
    findings().ran(GITLAB_PROJECT, h.s.f.w.clock.now)
    findings().add(GITLAB_PROJECT, { file: 'src/search.ts', startLine: 31, endLine: 33, severity: 'CRITICAL' })
    findings().add(GITLAB_PROJECT, { reportType: 'SECRET_DETECTION', title: 'Made-up token', file: 'src/keys.ts', startLine: 2, identifiers: [{ externalType: 'gitleaks_rule_id', externalId: 'made-up', name: 'Gitleaks rule made-up' }] })
    const weak = findings().add(GITLAB_PROJECT, {
      reportType: 'DEPENDENCY_SCANNING', title: 'Prototype pollution in lodash', file: 'package-lock.json', package: { name: 'lodash', version: '4.17.15' }, solution: 'Upgrade to versions 4.17.21, 5.0.0 or above.', reachability: 'IN_USE',
      identifiers: [{ externalType: 'cve', externalId: 'CVE-2021-23337', name: 'CVE-2021-23337' }],
    })
    await add('gitlab')
    const found = await Promise.all((await list(h.gitlabId)).map(({ id }) => get(id)))
    expect(found.map((one) => [one.kind, one.severity, one.path, one.startLine]).sort()).toEqual([['secret_in_code', 'high', 'src/keys.ts', 2], ['sql_injection', 'critical', 'src/search.ts', 31], ['vulnerable_dependency', 'high', 'package-lock.json', null]])
    const lodash = found.find(({ dependency }) => dependency)!
    expect(lodash).toMatchObject({ dependency: { ecosystem: 'npm', name: 'lodash', version: '4.17.15', fixedIn: '4.17.21' }, reach: { reach: 'reached', by: 'GitLab' }, entries: [{ number: `#${weak.number}`, url: `https://gitlab.test/acme/web/-/security/vulnerabilities/${weak.number}` }] })
  })

  test('150 entries on two pages; what the last pipeline did not find any more is repaired, also while GitLab still lists it', async () => {
    const all = Array.from({ length: 150 }, (_, n) => findings().add(GITLAB_PROJECT, { file: `src/a${n}.ts`, startLine: 3 }))
    const id = await add('gitlab')
    expect((await source(id)).open).toBe(150)
    all[7]!.gone = true
    all[8]!.state = 'RESOLVED'
    await later()
    expect((await db()`select path from security_findings where repository_id = ${h.gitlabId} and state = 'repaired' order by path`).map(({ path }: { path: string }) => path)).toEqual(['src/a7.ts', 'src/a8.ts'])
  })

  test('states go both ways, and a refusal is told', async () => {
    const theirs = findings().add(GITLAB_PROJECT, {})
    await add('gitlab', { writesBack: true })
    const [one] = await list(h.gitlabId)
    await say(one!, 'not_a_problem', 'A number.')
    expect([theirs.state, theirs.dismissalReason, theirs.stateComment]).toEqual(['DISMISSED', 'FALSE_POSITIVE', 'A number.'])
    await say(one!, 'accepted', 'Until May.', inAMonth())
    expect([theirs.state, theirs.dismissalReason]).toEqual(['DISMISSED', 'ACCEPTABLE_RISK'])
    await say(one!, 'new')
    expect(theirs.state).toBe('DETECTED')
    Object.assign(theirs, { state: 'DISMISSED', dismissalReason: 'USED_IN_TESTS', stateComment: 'Only a test.' })
    await later()
    expect(await get(one!.id)).toMatchObject({ state: 'not_a_problem', stateReason: 'Only a test.' })
    findings().refuseChanges = true
    await say(one!, 'new')
    expect([theirs.state, (await get(one!.id)).entries[0]!.refused]).toEqual(['DISMISSED', 'no_right'])
  })

  test('a GitLab without the report, and one from before, say so; nothing is closed because of it', async () => {
    findings().add(GITLAB_PROJECT, {})
    await add('gitlab')
    findings().has.report = false
    await later()
    expect([await problems(), (await list(h.gitlabId)).map(({ state }) => state)]).toEqual([['not_switched_on'], ['new']])
    Object.assign(findings().has, { report: true, age: 'old' })
    await later()
    expect(await problems()).toEqual(['not_switched_on'])
    findings().has.age = 'new'
    await later()
    expect(await problems()).toEqual([null])
  })
})

describe('files of a pipeline', () => {
  test('the newest result of the default branch is read once, and closes what its tools find no more', async () => {
    const files = { 'one/semgrep.sarif': sarif('Made-up scanner', [{ rule: 'a', file: 'src/a.ts', line: 3 }, { rule: 'b', file: 'src/b.ts', line: 5 }]), 'two.sarif.json': sarif('Another one', [{ rule: 'c', file: 'src/c.ts', line: 7 }]), 'readme.txt': 'no' }
    alerts().artifact(GITHUB, 'security', files)
    // neither a branch nor another name counts
    alerts().artifact(GITHUB, 'security', { 'x.sarif': sarif('Made-up scanner', []) }, 'feature')
    alerts().artifact(GITHUB, 'coverage', { 'x.sarif': sarif('Made-up scanner', []) })
    h.gitlab.findings.job(GITLAB_PROJECT, 'security', { 'gl.sarif': sarif('Made-up scanner', [{ rule: 'a', file: 'src/z.ts', line: 1 }]) })
    const id = await add('pipeline')
    expect((await list()).map(({ path, foundBy }) => [path, foundBy.map(({ name }) => name)]).sort()).toEqual([['src/a.ts', ['Made-up scanner']], ['src/b.ts', ['Made-up scanner']], ['src/c.ts', ['Another one']]])
    expect((await list(h.gitlabId)).map(({ path }) => path)).toEqual(['src/z.ts'])
    expect(await source(id)).toMatchObject({ problem: null, mayWriteBack: false, projects: { on: 2, troubled: 0 } })
    h.gh.requests.length = 0
    await later()
    expect(h.gh.requests.filter(({ path }) => path.endsWith('/zip'))).toEqual([])
    alerts().artifact(GITHUB, 'security', { 'one/semgrep.sarif': sarif('Made-up scanner', [{ rule: 'b', file: 'src/b.ts', line: 5 }]) })
    await later()
    // the other tool was not in it, so nothing is known of it
    expect((await list()).map(({ path, state }) => [path, state]).sort()).toEqual([['src/a.ts', 'repaired'], ['src/b.ts', 'new'], ['src/c.ts', 'new']])
  })

  test('no result, one that is over, one without a file, and one that cannot be read: a word for each, and nothing changes', async () => {
    h.gitlab.findings.job(GITLAB_PROJECT, 'security', { 'gl.sarif': sarif('Made-up scanner', []) })
    alerts().artifact(GITHUB, 'security', { 'a.sarif': sarif('Made-up scanner', [{ rule: 'a', file: 'src/a.ts', line: 3 }]) })
    await add('pipeline')
    const cases: Array<[string, Record<string, string>, boolean]> = [['no_file', { 'readme.txt': 'no' }, false], ['file_unreadable', { 'a.sarif': '{ "version": "2.1.0", "runs": [' }, false], ['no_file', { 'a.sarif': sarif('x', []) }, true]]
    for (const [problem, files, expired] of cases) {
      const made = alerts().artifact(GITHUB, 'security', files)
      if (expired) for (const one of alerts().repository(GITHUB).artifacts) one.expired = true
      await later()
      expect([problem, (await problems())[0], (await list()).map(({ state }) => state)]).toEqual([problem, problem as never, ['new']])
      made.expired = false
    }
    alerts().artifact(GITHUB, 'security', { 'a.sarif': sarif('Made-up scanner', []) })
    await later()
    expect([await problems(), (await list()).map(({ state }) => state)]).toEqual([[null, null], ['repaired']])
  })
})
