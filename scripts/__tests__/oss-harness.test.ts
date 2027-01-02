import { afterAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { CLOUD_CHANNELS } from '../../packages/protocol/src/cloud-availability.ts'
import { ROUTES } from '../../packages/platform-client/src/routes.ts'
import { SPEC_PROJECT_KEY_PATTERN } from '../../packages/platform-client/src/schemas/specs.ts'
import { buildMeetingCasesPrompt } from '../../packages/spec-model/src/meeting-cases.ts'
import { buildMeetingPointsPrompt } from '../../packages/spec-model/src/meeting-points.ts'
import { buildComparePrompt, buildReadPartPrompt, buildTreePrompt, buildTreeRepairPrompt } from '../../packages/spec-model/src/product-reading.ts'
import { buildRuleFitsPrompt } from '../../packages/spec-model/src/rule-reasons-prompt.ts'
import { countLine, coverageByGroup, emptyCoverage, personChannels, personRoutes, readJson, troubleIn } from '../oss-harness/coverage.ts'
import { FEATURE_GROUPS, groupOfChannel, groupOfRoute, isOfOtherPlan, OPERATOR_PAGES, pageFile, pagesFor } from '../oss-harness/features.ts'
import { buildOrKeep, imageBuildEnv, proxyCaDockerfile, stackStep } from '../oss-harness/machine.ts'
import { clearRunLimit, purse, readMeter, readRunLimit, setRunLimit } from '../oss-harness/meter.ts'
import { addUsage, MODELS, modelServer, mostUsd, newLines, upstreamBody, usageIn, type Spent } from '../oss-harness/recorder.ts'
import { ASSIGNMENTS, assignmentOf, DEVS, projectKeys } from '../oss-harness/repositories.ts'
import { allCoverage, readResults, recordPage, recordUnreachable, remaining, report, RESULTS_DIR, withCoverage, type Results } from '../oss-harness/results.ts'
import { parseArguments } from '../oss-harness.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const pages = FEATURE_GROUPS.flatMap(g => g.pages)
const twice = (all: readonly string[]): string[] => all.filter((x, i) => all.indexOf(x) !== i)

describe('the list of features (scripts/oss-harness/features.ts)', () => {
  it('has every page of docs/specs, docs/cloud and the desktop scenarios in one group', () => {
    const names = (dir: string) => readdirSync(join(ROOT, dir)).filter(f => f.endsWith('.md')).map(f => f.slice(0, -3))
    const documented = [
      ...names('docs/specs').map(n => `specs/${n}`),
      ...names('docs/cloud').map(n => `cloud/${n}`),
      ...names('docs/test-scenarios').filter(n => /^E\d+-/.test(n)).map(n => `desktop/${n}`),
    ]
    expect(documented.filter(p => !pages.includes(p)), 'pages in no group: add them to scripts/oss-harness/features.ts').toEqual([])
    expect(pages.filter(p => !documented.includes(p)), 'pages that are gone').toEqual([])
    expect(twice(pages)).toEqual([])
    expect(existsSync(join(ROOT, pageFile('desktop/E3-terminal')))).toBe(true)
    expect([...OPERATOR_PAGES].filter(p => !pages.includes(p))).toEqual([])
  })

  it('has every route and every channel in one group', () => {
    const routes = Object.keys(ROUTES)
    expect(routes.filter(id => !groupOfRoute(id)), 'routes in no group: add their prefix to scripts/oss-harness/features.ts').toEqual([])
    const prefixes = FEATURE_GROUPS.flatMap(g => g.routes)
    expect(prefixes.filter(p => !routes.some(id => id === p || id.startsWith(`${p}.`))), 'prefixes of no route').toEqual([])
    expect(twice(prefixes)).toEqual([])
    expect(personChannels().filter(name => !groupOfChannel(name)), 'channels in no group: add their namespace').toEqual([])
    const namespaces = FEATURE_GROUPS.flatMap(g => g.channels)
    expect(namespaces.filter(n => !Object.keys(CLOUD_CHANNELS).some(name => name.startsWith(`${n}:`))), 'namespaces of no channel').toEqual([])
    expect(twice(namespaces)).toEqual([])
  })

  it('does not wait for the routes that another plan tests', () => {
    expect(Object.keys(ROUTES).filter(isOfOtherPlan).length).toBeGreaterThan(0)
    expect(personRoutes().filter(isOfOtherPlan)).toEqual([])
    expect(isOfOtherPlan('specs.agentChats.get')).toBe(false)
  })

  it('takes the longest prefix that fits', () => {
    expect(groupOfRoute('specs.knowledgeLabels.list')?.id).toBe('review')
    expect(groupOfRoute('specs.knowledge.search')?.id).toBe('knowledge')
    expect(groupOfRoute('specsOther.list')).toBeUndefined()
  })
})

describe('the assignments', () => {
  it('gives each of the 14 another system, another older one and another group in depth', () => {
    expect(ASSIGNMENTS).toHaveLength(14)
    expect(twice(DEVS)).toEqual([])
    expect(twice(ASSIGNMENTS.flatMap(a => [a.main.upstream, a.old.upstream]))).toEqual([])
    expect(twice(ASSIGNMENTS.flatMap(a => [a.main.name, a.old.name]))).toEqual([])
    expect(twice(ASSIGNMENTS.map(a => a.key))).toEqual([])
    expect(ASSIGNMENTS.map(a => a.deep).sort()).toEqual(FEATURE_GROUPS.map(g => g.id).sort())
    for (const r of ASSIGNMENTS.flatMap(a => [a.main, a.old])) expect(r.commit).toMatch(/^[0-9a-f]{40}$/)
  })

  it('names both projects of each with a key that the product takes', () => {
    for (const a of ASSIGNMENTS) {
      const { main, old } = projectKeys(a)
      expect(main, a.dev).toMatch(SPEC_PROJECT_KEY_PATTERN)
      expect(old, a.dev).toMatch(SPEC_PROJECT_KEY_PATTERN)
      expect(old).not.toBe(main)
    }
  })

  it('leaves the pages for operators to one person', () => {
    const page = 'cloud/backups'
    expect(DEVS.filter(dev => pagesFor(assignmentOf(dev).deep).includes(page))).toEqual(['dev223'])
    expect(DEVS.every(dev => pagesFor(assignmentOf(dev).deep).includes('specs/approvals'))).toBe(true)
  })
})

describe('coverage', () => {
  const line = (entry: object, before = '') => `${before}${JSON.stringify(entry)}`

  it('counts requests by route and channels by code, and nothing else', () => {
    const coverage = emptyCoverage()
    expect(countLine(coverage, line({ event: 'request', route: 'orgs.get', status: 200 }))).toBe(true)
    expect(countLine(coverage, line({ event: 'request', route: 'orgs.get', status: 404, duration_ms: 2100.4 }))).toBe(true)
    expect(countLine(coverage, line({ event: 'request', route: 'orgs.list', status: 503, duration_ms: 9 }))).toBe(true)
    expect(countLine(coverage, line({ event: 'runner.channel_used', fields: { channel: 'terminal:open', code: 'OK' } }, '2026-12-24T05:00:00.000000000Z '))).toBe(true)
    expect(countLine(coverage, line({ event: 'websocket_upgraded', kind: 'specs-collab', status: 101 }))).toBe(true)
    expect(countLine(coverage, line({ event: 'websocket_upgraded', kind: 'gateway', status: 101 }))).toBe(false)
    expect(countLine(coverage, line({ event: 'route_bound', route: 'orgs.get' }))).toBe(false)
    expect(countLine(coverage, '{"event":"request","route":')).toBe(false)
    expect(coverage).toEqual({
      routes: { 'orgs.get': { ok: 1, refused: 1, failed: 0, maxMs: 2100 }, 'orgs.list': { ok: 0, refused: 0, failed: 1, maxMs: 9 }, 'specs.collab.socket': { ok: 1, refused: 0, failed: 0, maxMs: 0 } },
      channels: { 'terminal:open': { ok: 1, refused: 0, failed: 0, maxMs: 0 } },
    })
    expect(troubleIn(coverage)).toEqual({ failed: [{ id: 'orgs.list', times: 1 }], slow: [{ id: 'orgs.get', ms: 2100 }] })
  })

  it('counts a route as used when it answered well once, and leaves out what cannot answer here', () => {
    const [first, second, third] = personRoutes().filter(id => id.startsWith('orgs.')) as [string, string, string]
    const coverage = { routes: { [first]: { ok: 1, refused: 0, failed: 0, maxMs: 5 }, [second]: { ok: 0, refused: 3, failed: 0, maxMs: 5 } }, channels: {} }
    const accounts = coverageByGroup(coverage, new Set([third])).find(g => g.id === 'accounts')!
    expect(accounts.routes.used).toBe(1)
    expect(accounts.routes.missing).toContain(second)
    expect(accounts.routes.missing).not.toContain(first)
    expect(accounts.routes.missing).not.toContain(third)
    // it reads all routes of the platform: 17 seconds on GitHub's Windows
  }, 60_000)

  it('has no route that only a runner, a webhook or an operator calls', () => {
    expect(personRoutes().filter(id => /^(runner|webhooks|ops)\./.test(id))).toEqual([])
  })
})

describe('results', () => {
  const empty = (): Results => ({ dev: 'dev39', repository: 'a/b', commit: 'c', pages: {}, unreachable: {}, used: { routes: [], channels: [] } })
  const checked = 'Approved the requirements as Olivia, and Eddie could not change them | any more'

  it('takes a page with what was done, and asks for the proof of the other outcomes', () => {
    const results = recordPage(empty(), { page: 'specs/approvals', outcome: 'pass', checked }, new Date(0))
    expect(results.pages['specs/approvals']).toEqual({ outcome: 'pass', checked, at: '1970-01-01T00:00:00.000Z' })
    const refused = (more: object) => () => recordPage(empty(), { page: 'specs/approvals', outcome: 'pass', checked, ...more })
    expect(refused({ page: 'specs/nothing' })).toThrow('no page')
    expect(refused({ outcome: 'ok' })).toThrow('the outcome is')
    expect(refused({ checked: 'works' })).toThrow('at least 8 words')
    expect(refused({ outcome: 'fixed' })).toThrow('--commit')
    expect(refused({ outcome: 'blocked' })).toThrow('--issue')
  })

  it('says what is left, and writes the report', () => {
    const route = personRoutes()[0]!
    const results = recordUnreachable(recordPage(empty(), { page: 'specs/approvals', outcome: 'fixed', checked, issue: 7, commit: 'abcdef0123456' }), route, 'it needs a payment provider that a local stack does not have')
    const left = remaining(results, emptyCoverage())
    expect(left.pages).not.toContain('specs/approvals')
    expect(left.pages).toHaveLength(pagesFor('workspace').length - 1)
    expect(left.routes).toHaveLength(personRoutes().length - 1)
    const text = report(results, emptyCoverage())
    expect(text).toContain('| [specs/approvals](../../../../docs/specs/approvals.md) | fixed (#7, `abcdef012`) |')
    expect(text).toContain('could not change them \\| any more')
    expect(text).toContain(`| \`${route}\` | it needs a payment provider`)
    expect(() => recordUnreachable(empty(), 'no.route', 'because it does not exist at all')).toThrow('no route or channel')
  }, 60_000)

  it('keep what an earlier machine has seen', () => {
    const [first, second, third] = personRoutes() as [string, string, string]
    const used = (ok: number, refused = 0) => ({ ok, refused, failed: 0, maxMs: 0 })
    const earlier = withCoverage(empty(), { routes: { [first]: used(2), [second]: used(0, 1), 'made.up': used(1) }, channels: { 'server:getStatus': used(1) } })
    expect(earlier.used).toEqual({ routes: [first], channels: ['server:getStatus'] })
    const now = { routes: { [first]: used(0, 4), [third]: used(1) }, channels: {} }
    expect(remaining(earlier, now).routes).toHaveLength(personRoutes().length - 2)
    expect(allCoverage(earlier, now).routes).toEqual({ [first]: used(1), [third]: used(1) })
    expect(withCoverage(earlier, now).used.routes).toEqual([first, third].sort())
  })

  it('that are committed name pages that exist, by people who have an assignment', () => {
    const files = existsSync(join(ROOT, RESULTS_DIR)) ? readdirSync(join(ROOT, RESULTS_DIR)).filter(f => f.endsWith('.json')) : []
    for (const file of files) {
      const results = readResults(ROOT, file.slice(0, -5))
      expect(`${results.dev}.json`).toBe(file)
      expect(Object.keys(results.pages).filter(p => !pages.includes(p)), file).toEqual([])
    }
  })
})

describe('the recorder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oss-harness-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const spent = (): Spent => ({ requests: 0, failed: 0, input: 0, cached: 0, output: 0, usd: 0 })

  it('reads the whole new lines of a log, and a new log from its start', async () => {
    const file = join(dir, 'a.log')
    writeFileSync(file, 'one\ntwo\nthr')
    const first = await newLines(file, 0)
    expect(first).toEqual({ lines: ['one', 'two'], next: 8 })
    writeFileSync(file, 'one\ntwo\nthree\n')
    expect(await newLines(file, first.next)).toEqual({ lines: ['three'], next: 14 })
    writeFileSync(file, 'new\n')
    expect(await newLines(file, 14)).toEqual({ lines: ['new'], next: 4 })
    expect(await newLines(join(dir, 'none.log'), 14)).toEqual({ lines: [], next: 0 })
  })

  it('reads the usage of a stream and of a JSON answer, and what it costs', () => {
    const usage = { prompt_tokens: 1_000_000, prompt_cache_hit_tokens: 500_000, completion_tokens: 1_000_000, prompt_tokens_details: { cached_tokens: 500_000 } }
    expect(usageIn(`data: {"choices":[]}\n\ndata: {"choices":[],"usage":${JSON.stringify(usage)}}\n\ndata: [DONE]\n`)).toEqual(usage)
    expect(usageIn('data: {"choices":[],"usage":null}')).toBeNull()
    const total = spent()
    addUsage(total, usage, { input: 2, cached: 1, output: 4 })
    addUsage(total, null, { input: 2, cached: 1, output: 4 })
    expect(total).toMatchObject({ input: 1_000_000, cached: 500_000, output: 1_000_000, usd: 5.5 })
  })

  it('sends DeepSeek its own names', () => {
    expect(JSON.parse(upstreamBody('{"model":"scripted-0dee5eef","max_completion_tokens":5}', 'deepseek-flash'))).toEqual({ model: 'deepseek-flash', max_tokens: 5 })
  })

  it('says for the jobs that want no thinking that the model should not think, as a connection of DeepSeek itself does (WHL-1)', () => {
    const sent = (content: unknown, over: object = {}) => JSON.parse(upstreamBody(JSON.stringify({ model: 'x', messages: [{ role: 'user', content }], ...over }), 'deepseek-flash')).thinking
    const language = 'English'
    const questions = [
      buildReadPartPrompt({ kind: 'code', items: [], part: 1, of: 2, language }),
      buildReadPartPrompt({ kind: 'documents', items: [], part: 1, of: 1, language }),
      buildTreePrompt({ findings: [], pages: [], folders: [], repositories: [], language }),
      buildTreeRepairPrompt({ tree: { features: [], shared: [], leftOut: [] } as never, names: [], without: [], language }),
      buildComparePrompt({ features: [], language }),
      // SOU-5
      buildRuleFitsPrompt({ rules: [], wishes: [] }),
    ]
    for (const question of questions) {
      expect(sent(question)).toEqual({ type: 'disabled' })
      expect(sent([{ type: 'text', text: question }])).toEqual({ type: 'disabled' })
    }
    // DPH-5: every question of a check of depth, by its first line
    const own = ['depth-check.ts', 'depth-sources.ts'].flatMap((file) => [...readFileSync(join(import.meta.dir, '../../packages/spec-model/src', file), 'utf8').matchAll(/'(# Specs agent job: [^']+)',/g)].map((m) => m[1]!))
    expect(own).toHaveLength(7)
    for (const line of own) expect(sent(`${line}\n\nThe page:`)).toEqual({ type: 'disabled' })
    // an agent with tools, such as a chat in which somebody quotes such a question, thinks as before
    expect(sent(questions[0], { tools: [{ type: 'function' }] })).toBeUndefined()
    expect(sent('Write the page about returns.', { tools: [] })).toBeUndefined()
  })

  it('says the same for the jobs that think in their answer, which have tools (SOU-4)', () => {
    const sent = (content: string) => JSON.parse(upstreamBody(JSON.stringify({ model: 'x', messages: [{ role: 'user', content }], tools: [{ type: 'function' }] }), 'deepseek-flash')).thinking
    const meeting = { name: 'Weekly', passages: [], pages: [], language: 'English', tools: null }
    const reading = (inDepth: boolean) => buildMeetingPointsPrompt({ ...meeting, part: 1, parts: 1, folders: [], phases: [], before: [], inDepth })
    expect([buildMeetingCasesPrompt({ ...meeting, isWhole: true, decisions: [], others: [], cases: [] }), reading(true)].map(sent)).toEqual([{ type: 'disabled' }, { type: 'disabled' }])
    expect(sent(reading(false))).toBeUndefined()
  })

  it('adds the key, passes the answer on, counts it, and stops at the budget', async () => {
    const seen: Array<{ authorization: string | null; model: string }> = []
    const provider = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        seen.push({ authorization: request.headers.get('authorization'), model: ((await request.json()) as { model: string }).model })
        return new Response('data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":2}}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
      },
    })
    const counted = spent()
    const server = modelServer({ apiKey: 'made-up', model: MODELS[0], spent: counted, overBudget: () => counted.requests >= 1, url: `http://127.0.0.1:${provider.port}` })
    try {
      const ask = () => fetch(`http://127.0.0.1:${server.port}/v1/chat/completions`, { method: 'POST', body: '{"model":"scripted-0dee5eef","stream":true}' })
      const answer = await ask()
      expect(answer.headers.get('content-type')).toBe('text/event-stream')
      expect(await answer.text()).toContain('"content":"hi"')
      expect(seen).toEqual([{ authorization: 'Bearer made-up', model: 'deepseek-flash' }])
      expect(counted).toMatchObject({ requests: 1, failed: 0, input: 10, output: 2 })
      expect((await ask()).status).toBe(402)
      expect(seen).toHaveLength(1)
    } finally {
      server.stop()
      void provider.stop(true)
    }
  })
})

describe('the money of one run (MSR-2)', () => {
  const nothing = (): Spent => ({ requests: 0, failed: 0, input: 0, cached: 0, output: 0, usd: 0 })
  const enc = new TextEncoder()
  const word = 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'
  const dirs: string[] = []
  const newDir = () => dirs[dirs.push(mkdtempSync(join(tmpdir(), 'meter-'))) - 1]!
  afterAll(() => dirs.forEach(d => rmSync(d, { recursive: true, force: true })))

  it('puts the most that a request can cost aside, and refuses one that could end above the limit', () => {
    const dataDir = newDir()
    let spent = 1
    const money = purse({ dataDir, spentUsd: () => spent })
    // without a run there is no limit
    money.take(100)!()
    setRunLimit(dataDir, { pid: process.pid, upToUsd: 1.5 })
    const first = money.take(0.3)
    expect(money.take(0.3)).toBeNull()
    spent = 1.05
    first!()
    first!()
    expect(money.take(0.3)).not.toBeNull()
    expect(readMeter(dataDir)).toMatchObject({ pid: process.pid, spentUsd: 1.05, refused: 1 })
    clearRunLimit(dataDir)
    expect(money.take(100)).not.toBeNull()
    // of a program that was killed
    setRunLimit(dataDir, { pid: 2 ** 22 + 1, upToUsd: 0 })
    expect(readRunLimit(dataDir)).toBeNull()
  })

  it('knows the most that a request can cost by its length and by the longest answer that it asks for', () => {
    expect(mostUsd('x'.repeat(2_500_000), MODELS[0])).toBeCloseTo(0.3 + 64_000 * 1.2 / 1_000_000, 3)
    expect(mostUsd('{"max_completion_tokens": 1000}', MODELS[1])).toBeCloseTo(0.004, 3)
  })

  it('a limit refuses before anything is asked, and what somebody stops in the middle is counted', async () => {
    const dataDir = newDir()
    const counted = nothing()
    let asked = 0
    const provider = Bun.serve({ port: 0, fetch: () => {
      asked++
      return new Response(new ReadableStream({ start(c) { for (let i = 0; i < 20; i++) c.enqueue(enc.encode(word)) } }), { headers: { 'content-type': 'text/event-stream' } })
    } })
    const money = purse({ dataDir, spentUsd: () => counted.usd })
    const server = modelServer({ apiKey: 'made-up', model: MODELS[0], spent: counted, overBudget: () => false, money, url: `http://127.0.0.1:${provider.port}` })
    const ask = (signal?: AbortSignal) => fetch(`http://127.0.0.1:${server.port}/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ stream: true, max_tokens: 1000, messages: 'x'.repeat(2_500) }), signal })
    try {
      setRunLimit(dataDir, { pid: process.pid, upToUsd: 0.0001 })
      const no = await ask()
      expect([no.status, asked, readMeter(dataDir)!.refused]).toEqual([402, 0, 1])
      setRunLimit(dataDir, { pid: process.pid, upToUsd: 1 })
      const stop = new AbortController()
      const answer = await ask(stop.signal)
      await answer.body!.getReader().read()
      stop.abort()
      for (let i = 0; i < 100 && counted.usd === 0; i++) await Bun.sleep(20)
      expect(counted.input).toBeGreaterThan(900)
      expect(counted.output).toBeGreaterThan(0)
      expect(readMeter(dataDir)!.spentUsd).toBe(counted.usd)
    } finally {
      server.stop()
      void provider.stop(true)
    }
  })

  it('tells what the model answered instead of an answer, and takes no money for it', async () => {
    const dataDir = newDir()
    const counted = nothing()
    const states = [402, 429, 500]
    const provider = Bun.serve({ port: 0, fetch: () => Response.json({ error: { message: 'no' } }, { status: states.shift()! }) })
    const server = modelServer({ apiKey: 'made-up', model: MODELS[0], spent: counted, overBudget: () => false, money: purse({ dataDir, spentUsd: () => counted.usd }), url: `http://127.0.0.1:${provider.port}` })
    try {
      for (const status of [402, 429, 500]) expect((await fetch(`http://127.0.0.1:${server.port}/v1/chat/completions`, { method: 'POST', body: '{}' })).status).toBe(status)
      expect(readMeter(dataDir)!.trouble.map(t => [t.model, t.status])).toEqual([['deepseek-flash', 402], ['deepseek-flash', 429], ['deepseek-flash', 500]])
      expect(counted).toMatchObject({ requests: 3, failed: 3, usd: 0 })
    } finally {
      server.stop()
      void provider.stop(true)
    }
  })
})

describe('the machine', () => {
  // #1128: `up` ran `cloud:dev --detach` each time, which refuses to start beside services that run. A second `up`, for a
  // runner image that had become old, ended with 1 and never reached the recorder.
  it('leaves a stack that runs and answers, starts one that does not run, and starts one again of which a part does not answer', () => {
    const all = ['platform-api', 'web', 'dev-oidc', 'fake-github', 'fake-llm', 'runner']
    expect(stackStep({ running: all, answers: true })).toBe('leave')
    expect(stackStep({ running: [], answers: false })).toBe('start')
    expect(stackStep({ running: all, answers: false })).toBe('restart')
    // The API ended (it could not load what a merge brought): the services that are left all answer
    expect(stackStep({ running: all.filter(id => id !== 'platform-api'), answers: true })).toBe('restart')
    // Nothing runs: what `cloud:status` says about containers alone does not keep the stack from starting
    expect(stackStep({ running: [], answers: true })).toBe('start')
  })

  it('a runner image that cannot be built leaves the older one, and says so; without one it stops', () => {
    const said: string[] = []
    const refused = () => {
      throw new Error('bash infra/runner/build-image.sh failed (1)')
    }
    const steps = { older: () => 'a'.repeat(40), say: (line: string) => void said.push(line) }
    expect(buildOrKeep({ ...steps, build: () => {} })).toBe('built')
    expect(said).toEqual([])
    expect(buildOrKeep({ ...steps, build: refused })).toBe('kept')
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('build-image.sh failed (1)')
    expect(said[0]).toContain('of commit aaaaaaaaa')
    expect(() => buildOrKeep({ ...steps, older: () => null, build: refused })).toThrow('build-image.sh failed')
  })
})

describe('the runner image', () => {
  it('is built with the code graph engine of the repository, so that the build leaves the checkout as it was', () => {
    expect(imageBuildEnv({}, null)).toEqual({ NXGRAPH_VERSION: 'repository' })
    expect(imageBuildEnv({ NXGRAPH_VERSION: '2.13.1' }, null)).toEqual({})
  })

  it('trusts the proxy of a cloud session, unless another certificate file is named', () => {
    expect(imageBuildEnv({}, '/root/ca.crt').RUNNER_BUILD_CA_FILE).toBe('/root/ca.crt')
    expect(imageBuildEnv({ RUNNER_BUILD_CA_FILE: '/own.pem' }, '/root/ca.crt').RUNNER_BUILD_CA_FILE).toBeUndefined()
  })

  it('gets the proxy of a cloud session added for the workspaces too, and runs as the same user as before', () => {
    const lines = proxyCaDockerfile('nexgile/cloud-runner:dev', 'abc').trim().split('\n')
    expect(lines[0]).toBe('FROM nexgile/cloud-runner:dev')
    expect(lines).toContain('LABEL nexgile.harness.proxy-ca=abc')
    // Java has its own list of certificates: without this one no Gradle and no Maven downloads anything
    expect(lines.find(line => line.startsWith('ENV JAVA_TOOL_OPTIONS='))).toContain('-Djavax.net.ssl.trustStore=/etc/ssl/certs/java-cacerts.p12')
    // Python looks here, or in a folder of single files: without this one `pip install` finds no package at all
    expect(lines).toContain(' && ln -sf certs/ca-certificates.crt /etc/ssl/cert.pem')
    expect(lines.at(-1)).toBe('USER 10001:10001')
  })
})

describe('the command', () => {
  it('takes options anywhere, and refuses the ones it does not know', () => {
    expect(parseArguments(['check', 'dev39', '--issue=7', 'specs/terms', 'pass', 'a --b'])).toEqual({ words: ['check', 'dev39', 'specs/terms', 'pass', 'a --b'], options: { issue: '7' } })
    expect(() => parseArguments(['status', '--fast'])).toThrow('unknown option --fast')
  })

  it('reads a file that is not there as what it is told', () => {
    expect(readJson('/nowhere/at/all.json', { a: 1 })).toEqual({ a: 1 })
  })
})
