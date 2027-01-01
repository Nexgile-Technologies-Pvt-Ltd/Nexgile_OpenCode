/**
 * The runner's code graphs (code-graph.ts): one per connected repository, built from the code index's worktree and
 * asked from a session's checkout; the switch, a disconnected repository, and the metrics. A stand-in helper takes the
 * engine's place (its own tests are in packages/code-graph and packages/server-core).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { answerCodeGraph, CODE_GRAPH_FAILURES, getCodeGraphAccess, resolveCodeGraphRuntime } from '@nexgile/server-core/services/code-graph'
import type { CodeIndexRoot } from '@nexgile/server-core/services/code-index'
import { isCodeGraphAvailable } from '@nexgile/shared/code-graph'
import { findApiCalls } from '@nexgile/shared/codebase-index/api-calls'
import type { CodeUsesAnswer } from '@nexgile/shared/protocol'
import { CODE_GRAPH_FEATURE, CODE_GRAPH_FOLDER, startRunnerCodeGraphs, type RunnerCodeGraphOptions, type RunnerCodeGraphs } from '../code-graph.ts'
import { codeIndexPath } from '../code-index.ts'
import { resetDisabledFeatures, setDisabledFeatures } from '../disabled-features.ts'
import { onLogEvent, setLogWriters } from '../log.ts'
import { CODE_GRAPH_ERROR_CODES } from '../telemetry/metrics.ts'

const found = resolveCodeGraphRuntime()
const HELPER = join(import.meta.dir, '../../../../packages/server-core/src/services/code-graph/__tests__/fake-helper.cjs')

it('counts every reason a build can fail for', () => {
  expect([...CODE_GRAPH_ERROR_CODES].sort()).toEqual([...CODE_GRAPH_FAILURES].sort())
})

it('offers nothing where the image has no engine', () => {
  expect(startRunnerCodeGraphs({ workspaceRoot: '/nowhere', roots: () => [], commitOf: () => '', runtime: { ok: false, reason: 'node_missing' } })).toBeNull()
  expect(isCodeGraphAvailable()).toBe(false)
})

describe.skipIf(!found.ok)('the runner\'s code graphs', () => {
  let workspace: string
  let roots: CodeIndexRoot[]
  let releases: CodeIndexRoot[]
  let commits: Record<string, string>
  let enabled: boolean
  let runner: RunnerCodeGraphs
  let events: Array<{ event: string; fields: Record<string, unknown> }>
  let stop: Array<() => void>

  /** A connected repository: its checkout, and (unless `noWorktree`) the code index's worktree of it. */
  const connect = (name: string, options: { noWorktree?: boolean } = {}): CodeIndexRoot => {
    const root = { repository: name, path: codeIndexPath(workspace, name), defaultBranch: 'main', mountPath: join(workspace, name) }
    mkdirSync(join(root.mountPath, '.git'), { recursive: true })
    if (!options.noWorktree) {
      mkdirSync(root.path, { recursive: true })
      writeFileSync(join(root.path, '.git'), `gitdir: ${join(root.mountPath, '.git', 'worktrees', 'index')}\n`)
    }
    roots.push(root)
    return root
  }
  const builds = (root: CodeIndexRoot): Array<{ commit: string | null }> => {
    const file = join(root.path, 'builds.log')
    return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
  }
  const indexed = (root: CodeIndexRoot, commit: string) => {
    commits[root.repository] = commit
    runner.indexed(root, commit)
  }
  const graphFolders = () => readdirSync(join(workspace, CODE_GRAPH_FOLDER))
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 400 && !check(); i++) await Bun.sleep(25)
    expect(check()).toBe(true)
  }
  const explore = (folder: string) => answerCodeGraph(getCodeGraphAccess()!, { folder, tool: 'nxgraph_explore', args: { query: 'x' }, workspaceRootPath: workspace })

  const start = (options: Partial<RunnerCodeGraphOptions> = {}): RunnerCodeGraphs =>
    startRunnerCodeGraphs({
      workspaceRoot: workspace,
      roots: () => roots,
      commitOf: repository => commits[repository] ?? '',
      releases: () => releases,
      isEnabled: () => enabled,
      runtime: { ok: true, runtime: { ...(found as Extract<typeof found, { ok: true }>).runtime, host: HELPER } },
      overrides: { minFreeBytes: 0, limits: () => ({ maxRssMb: 1000, heapMb: 700, maxFiles: 1500, timeoutMs: 60_000, env: {} }), shouldPause: () => false, mustStop: () => false },
      ...options,
    })!

  beforeEach(() => {
    // As graphFolderOf does: on Windows only `native` turns a short name (RUNNER~1) into the long one
    workspace = realpathSync.native(mkdtempSync(join(tmpdir(), 'runner-code-graph-')))
    roots = []
    releases = []
    commits = {}
    enabled = true
    events = []
    stop = [
      setLogWriters({ debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }),
      onLogEvent((event, fields) => { if (event.startsWith('code_graph.')) events.push({ event, fields }) }),
    ]
    runner = start()
  })
  afterEach(async () => {
    await runner.dispose()
    resetDisabledFeatures()
    for (const end of stop) end()
    rmSync(workspace, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  })

  it('has the idle chats give their memory back for a build, besides what stays for the agent', async () => {
    const asked: unknown[] = []
    await runner.dispose()
    runner = start({ chats: () => ({ idleAgentsMb: () => 300, releaseIdleAgents: async options => { asked.push(options); return [] } }) })
    indexed(connect('acme-dev/shop'), 'c1')
    await until(() => events.some(e => e.event === 'code_graph.build'))
    expect(asked).toEqual([{ roomMb: 1_084 }])
  })

  it('builds from the index worktree at its commit, and answers a chat from the chat\'s own checkout', async () => {
    const root = connect('acme-dev/shop')
    indexed(root, 'c1')
    await until(() => events.some(e => e.event === 'code_graph.build'))
    expect(runner.graphs.fileCount()).toBe(10)
    expect(builds(root)).toEqual([expect.objectContaining({ commit: 'c1' })])
    // Nothing is written into the checkout people work in
    expect(readdirSync(root.mountPath)).toEqual(['.git'])
    const place = getCodeGraphAccess()!.locate(join(root.mountPath))
    expect(place).toEqual({ root: { path: root.path, label: 'acme-dev/shop', commit: 'c1' }, view: root.mountPath })
    expect(events.find(e => e.event === 'code_graph.build')?.fields).toMatchObject({ repository: 'acme-dev/shop', commit: 'c1', result: 'ok' })
    expect(JSON.stringify(events)).not.toContain(workspace)
    // The same commit again (each sync says so) builds nothing
    indexed(root, 'c1')
    await Bun.sleep(50)
    expect(builds(root)).toHaveLength(1)
  })

  it('answers a thread\'s worktree from the repository\'s one graph', async () => {
    const root = connect('acme-dev/shop')
    const thread = join(workspace, '.worktrees', 'thread-1')
    mkdirSync(join(thread, 'src'), { recursive: true })
    writeFileSync(join(thread, '.git'), `gitdir: ${join(root.mountPath, '.git', 'worktrees', 'thread-1')}\n`)
    expect(getCodeGraphAccess()!.locate(join(thread, 'src'))).toEqual({ root: { path: root.path, label: 'acme-dev/shop' }, view: thread })
  })

  it('answers a question asked above the repositories, as in Specs', async () => {
    const locate = (repository?: string) => getCodeGraphAccess()!.locate(workspace, repository)
    expect(locate()).toBeNull()
    const shop = connect('acme-dev/shop')
    indexed(shop, 'c1')
    await until(() => runner.graphs.fileCount() === 10)
    expect(locate()).toEqual({ root: { path: shop.path, label: 'acme-dev/shop', commit: 'c1' }, view: shop.mountPath })
    expect(await explore(workspace)).toContain(`Paths are relative to ${shop.mountPath}.`)

    connect('acme-dev/billing', { noWorktree: true })
    const choose = { choose: ['acme-dev/billing', 'acme-dev/shop'] }
    expect(locate()).toEqual(choose)
    expect(locate('acme-dev/other')).toEqual(choose)
    expect(locate('Acme-Dev/Shop')).toMatchObject({ view: shop.mountPath })
    expect(locate('shop')).toMatchObject({ view: shop.mountPath })
    expect(locate('acme-dev/billing')).toBe('preparing')
    // Inside a repository the folder says which one it is
    expect(getCodeGraphAccess()!.locate(shop.mountPath, 'acme-dev/billing')).toMatchObject({ view: shop.mountPath })
  })

  it('answers about a release by its whole name, from a graph made at the first question and gone after a week without one (RPO-10)', async () => {
    const shop = connect('acme-dev/shop')
    indexed(shop, 'c1')
    const release: CodeIndexRoot = { ...shop, repository: 'acme-dev/shop@v5', path: join(workspace, '.releases', 'acme-dev/shop@v5'), pinned: 'c5' }
    mkdirSync(release.path, { recursive: true })
    writeFileSync(join(release.path, '.git'), `gitdir: ${join(shop.mountPath, '.git', 'worktrees', 'v5')}\n`)
    releases.push(release)
    runner.synced()
    const locate = (folder: string, repository?: string) => getCodeGraphAccess()!.locate(folder, repository)
    const at = { root: { path: release.path, label: 'acme-dev/shop@v5', commit: 'c5' }, view: release.path }
    expect(locate(workspace, 'Acme-dev/Shop@v5')).toEqual(at)
    expect(locate(join(workspace, 'elsewhere'), 'acme-dev/shop@v5')).toBeNull()
    // Without its name today's code is meant, also when it is the only other one there
    expect(locate(workspace)).toMatchObject({ root: { label: 'acme-dev/shop' } })
    expect(locate(workspace, 'shop')).toMatchObject({ root: { label: 'acme-dev/shop' } })
    expect(locate(workspace, 'acme-dev/shop@v4')).toEqual({ choose: ['acme-dev/shop'] })
    expect(builds(release)).toEqual([])

    await answerCodeGraph(getCodeGraphAccess()!, { folder: workspace, tool: 'nxgraph_explore', args: { query: 'x', repository: 'acme-dev/shop@v5' }, workspaceRootPath: workspace })
    expect(builds(release)).toEqual([expect.objectContaining({ commit: 'c5' })])
    runner.synced()
    expect(graphFolders()).toHaveLength(2)
    const old = new Date(Date.now() - 8 * 24 * 60 * 60_000)
    for (const folder of graphFolders()) if (existsSync(join(workspace, CODE_GRAPH_FOLDER, folder, 'used'))) utimesSync(join(workspace, CODE_GRAPH_FOLDER, folder, 'used'), old, old)
    runner.synced()
    await until(() => graphFolders().length === 1)
    expect(builds(shop)).toHaveLength(1)
  })

  it('has no graph for a folder that is not a connected repository, and says so while one is being prepared', async () => {
    const root = connect('acme-dev/shop', { noWorktree: true })
    const other = join(workspace, 'scratch')
    mkdirSync(other)
    expect(getCodeGraphAccess()!.locate(other)).toBeNull()
    expect(getCodeGraphAccess()!.locate(join(workspace, 'acme-dev/shop'))).toBe('preparing')
    expect(await explore(join(workspace, 'acme-dev/shop'))).toContain('is being prepared')

    // Its clone failed (#1213): nobody is told to come back later
    root.failed = true
    const uses = async () => await runner.uses({ repository: 'acme-dev/shop', symbol: 'x', steps: 1, tests: true, offset: 0, limit: 10 }, workspace)
    expect(await uses()).toEqual({ state: 'failed', code: 'fetch_failed' })
    const said = await explore(join(workspace, 'acme-dev/shop'))
    expect(said).toContain('could not be fetched from its Git host')
    expect(said).not.toContain('later')
    delete root.failed
    expect(await uses()).toMatchObject({ state: 'building' })
  })

  it('stops and deletes everything when the platform switches it off, and builds again when it is back on', async () => {
    const root = connect('acme-dev/shop')
    indexed(root, 'c1')
    await until(() => runner.graphs.fileCount() === 10)
    expect(isCodeGraphAvailable()).toBe(true)
    setDisabledFeatures([CODE_GRAPH_FEATURE])
    expect(isCodeGraphAvailable()).toBe(false)
    expect(graphFolders()).toEqual([])
    indexed(root, 'c2')
    await Bun.sleep(50)
    expect(builds(root)).toHaveLength(1)
    setDisabledFeatures([])
    expect(isCodeGraphAvailable()).toBe(true)
    await until(() => builds(root).length === 2)
    expect(builds(root)[1]).toMatchObject({ commit: 'c2' })
  })

  it('builds nothing while the workspace\'s own setting is off', async () => {
    const root = connect('acme-dev/shop')
    enabled = false
    indexed(root, 'c1')
    await Bun.sleep(50)
    expect(graphFolders()).toEqual([])
  })

  it('deletes the graph of a repository that was disconnected', async () => {
    const [shop, billing] = [connect('acme-dev/shop'), connect('acme-dev/billing')]
    indexed(shop, 'c1')
    indexed(billing, 'c1')
    await until(() => runner.graphs.fileCount() === 20)
    roots = [billing]
    runner.synced()
    await until(() => graphFolders().length === 1)
    expect(runner.graphs.status({ path: billing.path }).state).toBe('ready')
  })
})

describe.skipIf(!found.ok)('an Oracle repository in a workspace, read by the engine itself (CIX-4)', () => {
  const FILES: Record<string, string> = {
    'hr/employees.tab': 'CREATE TABLE hr.employees (employee_id NUMBER, salary NUMBER);\n',
    'hr/payroll_api.pks': 'CREATE OR REPLACE PACKAGE hr.payroll_api AS\n  PROCEDURE raise_salary(p_id NUMBER);\n  FUNCTION net_salary(p_id NUMBER) RETURN NUMBER;\nEND payroll_api;\n/\n',
    'hr/payroll_api.pkb': `CREATE OR REPLACE PACKAGE BODY hr.payroll_api AS
  PROCEDURE raise_salary(p_id NUMBER) IS
  BEGIN
    UPDATE hr.employees SET salary = salary * 1.1 WHERE employee_id = p_id;
  END;
  FUNCTION net_salary(p_id NUMBER) RETURN NUMBER IS
    v NUMBER;
  BEGIN
    SELECT salary INTO v FROM hr.employees WHERE employee_id = p_id;
    RETURN v;
  END;
END payroll_api;
/
`,
    'hr/hire_api.pkg': 'CREATE OR REPLACE PACKAGE BODY hr.hire_api AS\n  PROCEDURE hire(p_id NUMBER) IS\n  BEGIN\n    INSERT INTO employees (employee_id) VALUES (p_id);\n  END;\nEND;\n/\n',
    'hr/employees_bi.trg': "CREATE OR REPLACE TRIGGER hr.employees_bi BEFORE INSERT ON hr.employees FOR EACH ROW\nBEGIN\n  INSERT INTO hr.audit_log (what) VALUES ('hired');\nEND;\n/\n",
    'hr/fire.prc': 'CREATE OR REPLACE PROCEDURE hr.fire(p_id NUMBER) AS\nBEGIN\n  DELETE FROM employees WHERE employee_id = p_id;\nEND;\n/\n',
    'hr/t_tax_rates.tab': 'CREATE TABLE hr.t_tax_rates (\n  country CHAR(2),\n  rate NUMBER,\n  valid_from DATE\n);\n',
  }

  it('answers who writes a table with the packages, whatever ending their files have', async () => {
    const workspace = realpathSync.native(mkdtempSync(join(tmpdir(), 'runner-oracle-')))
    const quiet = setLogWriters({ debug: () => {}, info: () => {}, warn: () => {}, error: () => {} })
    const root: CodeIndexRoot = { repository: 'acme-dev/ledger', path: codeIndexPath(workspace, 'acme-dev/ledger'), defaultBranch: 'main', mountPath: join(workspace, 'acme-dev/ledger') }
    mkdirSync(join(root.mountPath, '.git'), { recursive: true })
    for (const [path, text] of Object.entries(FILES)) {
      for (const folder of [root.path, root.mountPath]) {
        mkdirSync(join(folder, 'hr'), { recursive: true })
        writeFileSync(join(folder, path), text)
      }
    }
    writeFileSync(join(root.path, '.git'), `gitdir: ${join(root.mountPath, '.git', 'worktrees', 'index')}\n`)
    const runner = startRunnerCodeGraphs({
      workspaceRoot: workspace,
      roots: () => [root],
      commitOf: () => 'c1',
      isEnabled: () => true,
      runtime: found,
      overrides: { minFreeBytes: 0, launcher: null, firstBuildWaitMs: 60_000, limits: () => ({ maxRssMb: 1500, heapMb: 700, maxFiles: 1500, timeoutMs: 60_000, env: { NXGRAPH_PARSE_WORKERS: '1' } }), shouldPause: () => false, mustStop: () => false },
    })!
    try {
      runner.indexed(root, 'c1')
      const callers = (symbol: string) => answerCodeGraph(getCodeGraphAccess()!, { folder: root.mountPath, tool: 'nxgraph_callers', args: { symbol }, workspaceRootPath: workspace })
      const table = await callers('EMPLOYEES')
      expect(table).toContain('- RAISE_SALARY (method) - hr/payroll_api.pkb:4 — via writes, in PAYROLL_API')
      expect(table).toContain('- NET_SALARY (method) - hr/payroll_api.pkb:9 — via reads, in PAYROLL_API')
      expect(table).toContain('- HIRE (method) - hr/hire_api.pkg:4 — via writes, in HIRE_API')
      expect(table).toContain('- FIRE (function) - hr/fire.prc:3 — via writes')
      expect(table).toContain('EMPLOYEES_BI')
      expect(await callers('audit_log')).toContain('- EMPLOYEES_BI (function) - hr/employees_bi.trg:3 — via writes')

      // DBR-4: the same for people, as data, without what `.nexgileignore` hides
      const uses = (more = {}) => runner.uses({ repository: 'acme-dev/ledger', symbol: 'employees', steps: 3, tests: true, offset: 0, limit: 200, ...more }, workspace)
      const named = (answer: CodeUsesAnswer) => (answer.state === 'answered' ? answer.uses.map(use => `${use.how} ${use.in ?? '-'}.${use.name} ${use.file}:${use.line}`) : answer)
      expect(named(await uses())).toEqual(['writes -.FIRE hr/fire.prc:3', 'writes HIRE_API.HIRE hr/hire_api.pkg:4', 'writes PAYROLL_API.RAISE_SALARY hr/payroll_api.pkb:4', 'reads PAYROLL_API.NET_SALARY hr/payroll_api.pkb:9', 'uses -.EMPLOYEES_BI hr/employees_bi.trg:1'])
      expect(await uses()).toMatchObject({ graph: { commit: 'c1', newer: false }, target: { what: 'table', match: 'hr/employees.tab:1' } })
      expect(named(await uses({ column: 'salary', kind: 'writes' }))).toEqual(['writes PAYROLL_API.RAISE_SALARY hr/payroll_api.pkb:4'])
      // IMP-1: what a change to a column and to a routine's lines reaches, in one answer
      const reach = async () => await runner.reach({ repository: 'acme-dev/ledger', starts: [{ symbol: 'employees', column: 'salary' }, { file: 'hr/fire.prc', from: 3 }] }, workspace)
      const reached = await reach()
      expect(reached).toMatchObject({ state: 'answered', graph: { commit: 'c1' }, starts: [{ state: 'found', column: { name: 'salary' }, direct: 2 }, { state: 'found', things: [{ name: 'FIRE' }], direct: 0 }], groups: { code: { total: 2 }, tests: { total: 0 } } })
      expect(reached.state === 'answered' && reached.groups.code.entries.map(entry => `${entry.how} ${entry.name} ${entry.from}`)).toEqual(['writes RAISE_SALARY 0', 'reads NET_SALARY 0'])
      // DBR-2: the one table that looks like settings
      const settings = async () => await runner.settings({ repository: 'acme-dev/ledger' }, workspace)
      expect(await settings()).toMatchObject({ state: 'answered', graph: { commit: 'c1' }, tables: 3, more: 0, candidates: [{ name: 'hr.t_tax_rates', why: ['name', 'columns'], file: 'hr/t_tax_rates.tab', line: 1, columns: ['country', 'rate', 'valid_from'], readers: 0 }] })
      writeFileSync(join(root.mountPath, '.nexgileignore'), 'hr/payroll_api.*\nhr/t_tax*\n')
      expect(await settings()).toMatchObject({ state: 'answered', tables: 2, candidates: [] })
      expect(await reach()).toMatchObject({ groups: { code: { total: 0 } }, places: [] })
      expect(named(await uses())).toEqual(['writes -.FIRE hr/fire.prc:3', 'writes HIRE_API.HIRE hr/hire_api.pkg:4', 'uses -.EMPLOYEES_BI hr/employees_bi.trg:1'])
      setDisabledFeatures([CODE_GRAPH_FEATURE])
      expect(await uses()).toEqual({ state: 'failed', code: 'off' })
      expect(await reach()).toEqual({ state: 'failed', code: 'off' })
      expect(await settings()).toEqual({ state: 'failed', code: 'off' })
    } finally {
      resetDisabledFeatures()
      await runner.dispose()
      quiet()
      rmSync(workspace, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  }, 90_000)
})

describe.skipIf(!found.ok)('a web shop in a workspace, read by the engine itself (#1332)', () => {
  const FILES: Record<string, string> = {
    'package.json': '{ "dependencies": { "express": "4" }, "devDependencies": { "supertest": "7" } }\n',
    'src/refunds.ts': 'export function mayRefund(amount: number): boolean {\n  return amount <= 500\n}\n',
    'src/server.ts': `import express from 'express'
import { mayRefund } from './refunds'
export const app = express()
export function putRefund(req: any, res: any) { res.json({ ok: mayRefund(req.body.amount) }) }
export function latest(req: any, res: any) { res.json([]) }
app.put('/refunds/:id', putRefund)
app.put('/refunds/latest', latest)
`,
    'test/refunds.test.ts': `import request from 'supertest'
const app = 'http://127.0.0.1:3000'
test('refunds what was paid', async () => {
  await request(app).put('/refunds/17').send({ amount: 20 }).expect(200)
})
test('marks the latest', async () => {
  await request(app).put('/refunds/latest').expect(200)
})
`,
  }

  it('counts the tests that send a request to the route of a change', async () => {
    const workspace = realpathSync.native(mkdtempSync(join(tmpdir(), 'runner-shop-')))
    const quiet = setLogWriters({ debug: () => {}, info: () => {}, warn: () => {}, error: () => {} })
    const root: CodeIndexRoot = { repository: 'acme-dev/shop', path: codeIndexPath(workspace, 'acme-dev/shop'), defaultBranch: 'main', mountPath: join(workspace, 'acme-dev/shop') }
    mkdirSync(join(root.mountPath, '.git'), { recursive: true })
    for (const [path, text] of Object.entries(FILES)) {
      mkdirSync(dirname(join(root.path, path)), { recursive: true })
      writeFileSync(join(root.path, path), text)
    }
    writeFileSync(join(root.path, '.git'), `gitdir: ${join(root.mountPath, '.git', 'worktrees', 'index')}\n`)
    const runner = startRunnerCodeGraphs({
      workspaceRoot: workspace,
      roots: () => [root],
      commitOf: () => 'c1',
      isEnabled: () => true,
      runtime: found,
      testCalls: async (_repository, routes, testsOf) => {
        return await findApiCalls({ files: Object.keys(FILES), read: async path => FILES[path] ?? null, testsOf }, { names: [], servers: [], routes }, [])
      },
      overrides: { minFreeBytes: 0, launcher: null, firstBuildWaitMs: 60_000, limits: () => ({ maxRssMb: 1500, heapMb: 700, maxFiles: 1500, timeoutMs: 60_000, env: { NXGRAPH_PARSE_WORKERS: '1' } }), shouldPause: () => false, mustStop: () => false },
    })!
    try {
      runner.indexed(root, 'c1')
      const ask = async () => await runner.reach({ repository: 'acme-dev/shop', starts: [{ file: 'src/refunds.ts', from: 2 }, { file: 'src/server.ts', from: 5 }] }, workspace)
      let answer = await ask()
      for (let i = 0; i < 300 && answer.state === 'building'; i++) {
        await Bun.sleep(100)
        answer = await ask()
      }
      expect(answer).toMatchObject({ state: 'answered', starts: [{ state: 'found', tests: 1 }, { state: 'found', tests: 1 }], groups: { tests: { total: 1 } } })
      expect(answer.state === 'answered' && answer.groups.tests.entries.map(test => [test.name, test.line, test.through, test.steps, test.from])).toEqual([['refunds.test.ts', 7, 'PUT /refunds/latest', 1, [0, 1]]])
    } finally {
      await runner.dispose()
      quiet()
      rmSync(workspace, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  }, 90_000)
})
