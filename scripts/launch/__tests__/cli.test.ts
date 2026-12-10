/**
 * OPS-10 step 5: `bun run launch:check`. The arguments, the printed report, the exit code (1 while any required row is
 * not a pass), `--json` and `--write-docs`.
 */
import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { formatReport, main, parseArgs, type RunReport } from '../check'
import { CHECKLIST_DOC, renderChecklist } from '../checklist-doc'
import { NOW, offlineFetch, passingWorld, REPO, removeRepos, runWorld, SOURCES_ENV, stubCosign, WEB_URL, writeRepo, fakeFetch, type World } from './world'

afterAll(removeRepos)

describe('parseArgs', () => {
  test('defaults to Cloud, the closed beta and the local stack', () => {
    expect(parseArgs([])).toEqual({ product: 'cloud', stage: 'closed-beta', env: 'local', writeDocs: false })
  })

  test('reads every option, as two words or with =', () => {
    expect(parseArgs(['--product', 'specs', '--stage=ga', '--env', 'staging', '--status-file', 's.json', '--web-url=https://app.example.test', '--repo', 'a/b', '--json', 'out.json'])).toEqual({
      product: 'specs',
      stage: 'ga',
      env: 'staging',
      statusFile: 's.json',
      webUrl: 'https://app.example.test',
      repo: 'a/b',
      json: 'out.json',
      writeDocs: false,
    })
    expect(parseArgs(['--json']).json).toBe(true)
    expect(parseArgs(['--json', '--env', 'production'])).toMatchObject({ json: true, env: 'production' })
    expect(parseArgs(['--write-docs']).writeDocs).toBe(true)
  })

  test('refuses what it does not know', () => {
    expect(() => parseArgs(['--stage', 'beta'])).toThrow('--stage must be one of closed-beta, open-beta, ga, paid (got "beta")')
    expect(() => parseArgs(['--product', 'desktop'])).toThrow('--product must be one of cloud, specs')
    expect(() => parseArgs(['--env'])).toThrow('--env needs a value')
    expect(() => parseArgs(['--status-file', '--env', 'local'])).toThrow('--status-file needs a value')
    expect(() => parseArgs(['--force'])).toThrow('unknown option --force')
  })
})

describe('main', () => {
  let out: string[]
  let err: string[]
  let logSpy: ReturnType<typeof spyOn>
  let errSpy: ReturnType<typeof spyOn>
  let restoreCosign: (() => void) | undefined
  beforeEach(() => {
    out = []
    err = []
    logSpy = spyOn(console, 'log').mockImplementation((...a: unknown[]) => void out.push(a.join(' ')))
    errSpy = spyOn(console, 'error').mockImplementation((...a: unknown[]) => void err.push(a.join(' ')))
  })
  afterEach(() => {
    logSpy.mockRestore()
    errSpy.mockRestore()
    restoreCosign?.()
    restoreCosign = undefined
  })

  const options = (world: World, root = writeRepo(world.files)) => {
    restoreCosign = stubCosign(world)
    return { env: SOURCES_ENV, repoRoot: root, now: NOW, fetch: fakeFetch(world) }
  }

  test('a bad argument exits 2 with the reason', async () => {
    expect(await main(['--stage', 'beta'])).toBe(2)
    expect(err).toEqual(['launch:check: --stage must be one of closed-beta, open-beta, ga, paid (got "beta")'])
  })

  test('exits 0 when every required row passes, and prints one row per check with its issues', async () => {
    const world = passingWorld()
    expect(await main(['--product', 'cloud', '--stage', 'closed-beta', '--env', 'production', '--repo', REPO, '--web-url', WEB_URL], options(world))).toBe(0)
    const text = out.join('\n')
    expect(text).toMatch(/^Launch gate \(OPS-10\): cloud, stage closed-beta, env production, 2027-01-15T12:00:00\.000Z/)
    expect(text).toContain('G14   pass       Backups fresh and restore drills within 30 days [OPS-06]')
    expect(text).toContain('GA01  (pass)     SLOs met their GA targets for 30 days [OPS-04]')
    expect(text).toContain('22 rows required at closed-beta: 22 pass, 0 fail, 0 unknown, 0 missing a sign-off. The gate is open.')
    expect(text).toContain('Rows in parentheses are not required at this stage.')
  })

  test('exits 1 when a required row fails, naming its owning issue', async () => {
    const world = passingWorld()
    world.files['docs/runbooks/dr-drill-log.md'] = world.files['docs/runbooks/dr-drill-log.md']!.split('\n').filter((l) => !l.includes('Volume restore')).join('\n')
    expect(await main(['--env', 'production', '--repo', REPO, '--web-url', WEB_URL], options(world))).toBe(1)
    const text = out.join('\n')
    expect(text).toContain('G14   FAIL       Backups fresh and restore drills within 30 days [OPS-06]')
    expect(text).toContain('docs/runbooks/dr-drill-log.md logs no volume restore drill (OPS-06)')
    expect(text).toContain('The gate is closed.')
  })

  test('--json prints the report: rows, sources and every request', async () => {
    const world = passingWorld()
    expect(await main(['--product', 'specs', '--stage', 'paid', '--env', 'production', '--repo', REPO, '--web-url', WEB_URL, '--json'], options(world))).toBe(0)
    const report = JSON.parse(out.join('\n')) as RunReport
    expect(report).toMatchObject({ product: 'specs', stage: 'paid', env: 'production', at: '2027-01-15T12:00:00.000Z', open: true, summary: { required: 37, pass: 37 } })
    expect(report.rows).toHaveLength(37)
    expect(report.sources).toMatchObject({ github: `token for ${REPO}`, metrics: 'NEXGILE_LAUNCH_METRICS_URL', web: WEB_URL, signoffs: 'docs/launch/specs.md' })
    expect(report.requests.every((r) => r.method === 'GET')).toBe(true)
    expect(JSON.stringify(report)).not.toContain('test-github-token')
    expect(JSON.stringify(report)).not.toContain('test-operator-token')
  })

  test('--json <file> writes the same report for the stage-change pull request and still prints the rows', async () => {
    const world = passingWorld()
    const root = writeRepo(world.files)
    const file = join(root, 'launch.json')
    expect(await main(['--env', 'production', '--repo', REPO, '--web-url', WEB_URL, '--json', file], options(world, root))).toBe(0)
    expect(out.at(-1)).toBe(`Wrote ${file}`)
    expect(out.join('\n')).toContain('The gate is open.')
    const written = JSON.parse(readFileSync(file, 'utf8')) as RunReport
    expect(written.rows.map((r) => r.id)).toContain('G22')
    expect(written.open).toBe(true)
  })

  test('--write-docs writes docs/launch/checklist.md and reads no source', async () => {
    const root = writeRepo({})
    expect(await main(['--write-docs'], { repoRoot: root, fetch: offlineFetch })).toBe(0)
    expect(readFileSync(join(root, CHECKLIST_DOC), 'utf8')).toBe(renderChecklist())
    expect(out).toEqual([`Wrote ${CHECKLIST_DOC}`])
  })

  test('with no source at all it exits 1 and every row that reads one is unknown, naming its issues', async () => {
    const root = writeRepo(passingWorld().files)
    expect(await main(['--env', 'staging', '--stage', 'closed-beta'], { env: {}, repoRoot: root, now: NOW, fetch: offlineFetch })).toBe(1)
    const text = out.join('\n')
    expect(text).toContain('  github: no GitHub token (set GITHUB_TOKEN to a read-only token for the repository)')
    expect(text).toContain('  status: no launch status')
    expect(text).toContain('G01   unknown    No open P0 Cloud issue of the plan but OPS-10 [all epics]')
    expect(text).toContain('G11   unknown    Cloud SLOs met their beta targets for 14 days [OPS-04]')
    expect(text).toContain('G18   unknown    Kill switches in place and the beta allow-list on [OPS-16]')
    expect(text).toMatch(/22 rows required at closed-beta: \d+ pass, 0 fail, \d+ unknown, 0 missing a sign-off\. The gate is closed\./)
    expect(existsSync(join(root, 'launch.json'))).toBe(false)
  })
})

describe('formatReport', () => {
  test('marks sign-offs and rows not required at the stage', async () => {
    const world = passingWorld()
    world.files['docs/launch/cloud.md'] = world.files['docs/launch/cloud.md']!.replace('- [x] G19 Beta support mailbox', '- [ ] G19 Beta support mailbox')
    const { report } = await runWorld(world, { product: 'cloud', stage: 'open-beta' })
    const text = formatReport(report)
    expect(text).toContain('G19   sign-off   Beta support mailbox and onboarding guide tried [OPS-10]')
    expect(text).toContain('P01   (pass)     Metering and billing live, a test charge and refund [PLT-11, PLT-16]')
    expect(text).toContain('22 rows required at open-beta: 21 pass, 0 fail, 0 unknown, 1 missing a sign-off. The gate is closed.')
  })

  test('a row that does not pass names what waits for #580; a passing row and a row with nothing there do not', async () => {
    const world = passingWorld()
    world.files['docs/launch/cloud.md'] = world.files['docs/launch/cloud.md']!.replace('- [x] G19 Beta support mailbox', '- [ ] G19 Beta support mailbox')
    world.files['docs/security/pentest.md'] = world.files['docs/security/pentest.md']!.replace('| Open after the retest | 0 | 0 |', '| Open after the retest | 0 | 1 |')
    const { report } = await runWorld(world, { product: 'cloud', stage: 'closed-beta' })
    const rows = Object.fromEntries(report.rows.map((r) => [r.id, r]))
    expect(rows.G08!.outcome).toBe('fail')
    expect(rows.G08!.deferred).toEqual([{ section: 'E', what: 'the pen-test firm and contract' }])
    expect(rows.G19!.deferred).toEqual([{ section: 'E', what: 'the beta support mailbox and someone outside the team' }])
    // a passing row carries none, even where its check names items on #580
    expect(rows.G16!.outcome).toBe('pass')
    expect(rows.G16!.deferred).toBeUndefined()
    const text = formatReport(report)
    expect(text).toContain('      waits for #580: E, the pen-test firm and contract')
    expect(text).toContain('Of the 2 required rows that do not pass, 2 name parts that wait for #580 (Aryan\'s owner-only items).')
    expect(text.split('\n').filter((l) => l.includes('waits for #580'))).toHaveLength(2)
  })

  test('a failing row with nothing on #580 is listed as waiting for nothing there', async () => {
    const world = passingWorld()
    world.files['docs/security/pentest.md'] = world.files['docs/security/pentest.md']!.replace('| Open after the retest | 0 | 0 |', '| Open after the retest | 0 | 1 |')
    world.files['docs/launch/cloud.md'] = world.files['docs/launch/cloud.md']!.replace('- [x] G19 Beta support mailbox', '- [ ] G19 Beta support mailbox')
    const { report } = await runWorld(world, { product: 'cloud', stage: 'closed-beta' })
    const g20 = report.rows.find((r) => r.id === 'G20')!
    const failing = { ...g20, outcome: 'fail' as const, detail: 'an ADR is not accepted' }
    const text = formatReport({ ...report, rows: report.rows.map((r) => (r.id === 'G20' ? failing : r)), summary: { ...report.summary, pass: report.summary.pass - 1, fail: report.summary.fail + 1 } })
    expect(text).toContain('Of the 3 required rows that do not pass, 2 name parts that wait for #580 (Aryan\'s owner-only items); G20 wait for nothing there.')
  })
})
