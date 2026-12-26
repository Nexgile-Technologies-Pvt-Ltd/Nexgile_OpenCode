/** The graph manager against a stand-in helper: the queue, waiting, failures and their retries, readers, cleaning up. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ENGINE_ID } from '@nexgile/code-graph'
import { CodeGraphs, type CodeGraphsOptions } from '../code-graphs.ts'
import { storeName } from '../folders.ts'
import { buildLimits } from '../limits.ts'
import { resolveCodeGraphRuntime } from '../runtime.ts'

const found = resolveCodeGraphRuntime()
const DAY = 24 * 60 * 60_000

describe.skipIf(!found.ok)('CodeGraphs', () => {
  let dir: string
  let graphs: CodeGraphs
  let clock: number
  let memoryMb: number
  let logs: Array<{ event: string; fields: Record<string, unknown> }>

  const make = (options: Partial<CodeGraphsOptions> = {}) => new CodeGraphs({
    storeDir: join(dir, 'store'),
    runtime: { ...(found as Extract<typeof found, { ok: true }>).runtime, host: join(import.meta.dir, 'fake-helper.cjs') },
    launcher: null,
    limits: (moreMb = 0) => buildLimits(memoryMb + moreMb, 2),
    minFreeBytes: 0,
    now: () => clock,
    log: (event, fields) => logs.push({ event, fields }),
    ...options,
  })
  const project = (name: string, plan?: Record<string, unknown>) => {
    const path = join(dir, name)
    mkdirSync(path, { recursive: true })
    if (plan) writeFileSync(join(path, 'plan.json'), JSON.stringify(plan))
    return path
  }
  const builds = (path: string) => (existsSync(join(path, 'builds.log')) ? readFileSync(join(path, 'builds.log'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : [])
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 400 && !check(); i++) await Bun.sleep(25)
    expect(check()).toBe(true)
  }

  beforeEach(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graphs-')))
    clock = Date.now()
    memoryMb = 1000
    logs = []
    graphs = make()
  })
  afterEach(async () => {
    await graphs.dispose()
    rmSync(dir, { recursive: true, force: true })
  })

  it('builds on the first question, waits for a small project and answers', async () => {
    const path = project('app')
    const reply = await graphs.ask({ path }, path, 'nxgraph_callers', { symbol: 'x' })
    expect(reply).toMatchObject({ state: 'answered', updating: false, manifest: { files: 10 } })
    expect((reply as { text: string }).text).toContain('nxgraph_callers app {"symbol":"x"}')
    expect(graphs.status({ path })).toMatchObject({ state: 'ready', progress: null, failure: null })
    expect(graphs.fileCount()).toBe(10)
    expect(logs).toEqual([{ event: 'code_graph.build', fields: expect.objectContaining({ mode: 'full', result: 'ok', files: 10 }) }])
    // A log line never says where the code is
    expect(JSON.stringify(logs)).not.toContain(dir)
  })

  it('says that the graph is being built when that takes longer than the wait', async () => {
    const path = project('app', { slowMs: 600 })
    await graphs.dispose()
    graphs = make({ firstBuildWaitMs: 200 })
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toMatchObject({ state: 'building' })
    await until(() => graphs.status({ path }).state === 'ready')
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toMatchObject({ state: 'answered' })
    expect(builds(path)).toHaveLength(1)
  })

  it('gives the helper no key of the app, and Git no hooks', async () => {
    const before = process.env.ANTHROPIC_API_KEY
    process.env.ANTHROPIC_API_KEY = 'not-for-the-helper'
    try {
      const path = project('app')
      await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })
      // and tells it the endings of PL/SQL and SQL the engine does not know (CIX-4)
      expect(builds(path)[0].endings).toMatchObject({ '.pkg': 'plsql', '.vw': 'plsql', '.tab': 'plsql' })
      expect(builds(path)[0]).toMatchObject({ secret: null, gitHooks: process.platform === 'win32' ? 'NUL' : '/dev/null' })
    } finally {
      if (before === undefined) delete process.env.ANTHROPIC_API_KEY
      else process.env.ANTHROPIC_API_KEY = before
    }
  })

  it('builds one repository at a time, each once however often it is asked for', async () => {
    const one = project('one', { slowMs: 200 })
    const two = project('two')
    graphs.request({ path: one })
    graphs.request({ path: two })
    graphs.request({ path: two })
    expect(graphs.status({ path: two }).progress?.phase).toBe('waiting')
    await until(() => graphs.status({ path: two }).state === 'ready')
    expect(graphs.status({ path: one }).state).toBe('ready')
    expect(builds(two)).toHaveLength(1)
  })

  it('follows commits: a commit the graph has is not built again, a new one is, also when it came during a build', async () => {
    const path = project('repo', { slowMs: 150 })
    graphs.request({ path, commit: 'a' })
    await until(() => builds(path).length === 1)
    graphs.request({ path, commit: 'b' })
    await until(() => graphs.status({ path }).manifest?.commit === 'b')
    await until(() => graphs.status({ path }).progress === null)
    graphs.request({ path, commit: 'b' })
    expect(graphs.status({ path }).progress).toBeNull()
    expect(builds(path).map(build => build.commit)).toEqual(['a', 'b'])
    graphs.request({ path, commit: 'b' }, { force: true })
    await until(() => builds(path).length === 3)
    expect(builds(path)[2].force).toBe(true)
  })

  it('compares a folder again only when it is asked about and the last time is long enough ago', async () => {
    const path = project('app')
    await graphs.dispose()
    graphs = make({ updateAfterMs: 60_000 })
    await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })
    clock += 30_000
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toMatchObject({ updating: false })
    clock += 60_000
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toMatchObject({ state: 'answered', updating: true })
    await until(() => builds(path).length === 2)
  })

  it('does not try a repository again that needs more memory, until there is a quarter more or a week has passed', async () => {
    const path = project('huge', { code: 'memory' })
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toEqual({ state: 'failed', code: 'memory' })
    clock += DAY
    await graphs.dispose()
    // Also after a restart
    graphs = make()
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toEqual({ state: 'failed', code: 'memory' })
    expect(builds(path)).toHaveLength(1)
    memoryMb = 1300
    await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })
    expect(builds(path)).toHaveLength(2)
    clock += 8 * DAY
    await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })
    expect(builds(path)).toHaveLength(3)
  })

  it('tries a repository with too many files as soon as the machine has memory for that many: it was busy when it started', async () => {
    const path = project('many', { code: 'too_large', files: 2_267 })
    memoryMb = 1124
    expect(buildLimits(1124, 2)!.maxFiles).toBeLessThan(2_267)
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toEqual({ state: 'failed', code: 'too_large' })
    expect(logs.at(-1)).toMatchObject({ event: 'code_graph.build', fields: { result: 'failed', code: 'too_large', files: 2_267 } })
    await graphs.dispose()
    // Also after a restart, and not before there is enough
    graphs = make()
    memoryMb = 1129
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toEqual({ state: 'failed', code: 'too_large' })
    expect(builds(path)).toHaveLength(1)
    rmSync(join(path, 'plan.json'))
    memoryMb = 1186
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toMatchObject({ state: 'answered' })
    expect(builds(path)).toHaveLength(2)
  })

  it('tries a repository again that an older version refused without saying how many files it has', async () => {
    const path = project('old', { code: 'too_large' })
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toEqual({ state: 'failed', code: 'too_large' })
    await graphs.dispose()
    rmSync(join(path, 'plan.json'))
    graphs = make()
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toMatchObject({ state: 'answered' })
  })

  it('takes a process that aborted, as V8 does at its heap limit, for one that ran out of memory', async () => {
    const path = project('aborted', { abort: true })
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toEqual({ state: 'failed', code: 'memory' })
  })

  // Windows ends no process for its memory, and one that something else ended there has exit code 1 like any error
  it.skipIf(process.platform === 'win32')('takes a process the system killed for one that ran out of memory', async () => {
    const path = project('killed', { kill: true })
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toEqual({ state: 'failed', code: 'memory' })
    const full = project('full', { kill: true, rssMb: Math.ceil(memoryMb * 0.9) })
    expect(await graphs.ask({ path: full }, full, 'nxgraph_explore', { query: 'x' })).toEqual({ state: 'failed', code: 'memory' })
  })

  it.skipIf(process.platform === 'win32')('tries again soon when the system killed a build that used little of what it was allowed', async () => {
    const path = project('unlucky', { kill: true, rssMb: Math.ceil(memoryMb / 2) })
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toEqual({ state: 'failed', code: 'interrupted' })
    expect(graphs.status({ path }).failure).toEqual({ code: 'interrupted', at: clock, retryAt: clock + 10 * 60_000 })
    rmSync(join(path, 'plan.json'))
    clock += 10 * 60_000
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toMatchObject({ state: 'answered' })
  })

  it('refuses without starting anything when the machine has too little memory', async () => {
    memoryMb = 500
    const path = project('app')
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toEqual({ state: 'failed', code: 'no_memory' })
    expect(builds(path)).toHaveLength(0)
  })

  it('gets the memory of idle chats back for a build that has no room, instead of waiting until it gives up', async () => {
    const path = project('app')
    await graphs.dispose()
    memoryMb = 500
    const asked: number[] = []
    graphs = make({ shouldPause: () => memoryMb < 700, pauseCheckMs: 5, maxPauseMs: 50, makeRoom: async mb => { asked.push(mb); memoryMb = 900; return true } })
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toMatchObject({ state: 'answered' })
    expect(asked).toEqual([700])
    // The next one knows how many files there are: 450 MB for the engine and 0.4 MB for each
    writeFileSync(join(graphs.status({ path }).manifest!.root, 'plan.json'), JSON.stringify({ files: 1_000 }))
    graphs.request({ path, commit: 'b' })
    await until(() => graphs.status({ path }).manifest?.commit === 'b')
    graphs.request({ path, commit: 'c' })
    await until(() => graphs.status({ path }).manifest?.commit === 'c')
    expect(asked).toEqual([700, 700, 850])
  })

  it('tries again after some minutes when the machine was only busy, not after a week', async () => {
    memoryMb = 500
    const path = project('app')
    const ask = () => graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })
    const failures = () => logs.filter(l => l.fields.code === 'no_memory').length
    expect(await ask()).toEqual({ state: 'failed', code: 'no_memory' })
    clock += 5 * 60_000
    await ask()
    expect(failures()).toBe(1)
    clock += 6 * 60_000
    await ask()
    expect(failures()).toBe(2)
    // At once when there is room again
    memoryMb = 1_000
    expect(await ask()).toMatchObject({ state: 'answered' })
  })

  it('counts the memory that idle chats would give back before it says that a repository is too large', async () => {
    const path = project('many', { code: 'too_large', files: 2_267 })
    await graphs.dispose()
    memoryMb = 1_000
    let idleMb = 0
    graphs = make({ reclaimableMb: () => idleMb, makeRoom: async mb => { memoryMb = mb; idleMb = 0; return true } })
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toEqual({ state: 'failed', code: 'too_large' })
    memoryMb = 1_000
    rmSync(join(path, 'plan.json'))
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toEqual({ state: 'failed', code: 'too_large' })
    idleMb = 300
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toMatchObject({ state: 'answered' })
    expect(builds(path)).toHaveLength(2)
  })

  it('waits longer after each other failure, and starts from nothing then', async () => {
    const path = project('broken', { code: 'engine_error' })
    const ask = () => graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })
    await ask()
    clock += 5 * 60_000
    await ask()
    expect(builds(path)).toHaveLength(1)
    clock += 6 * 60_000
    await ask()
    expect(builds(path)).toHaveLength(2)
    clock += 15 * 60_000
    await ask()
    expect(builds(path)).toHaveLength(2)
    writeFileSync(join(path, 'plan.json'), '{}')
    clock += 6 * 60_000
    expect(await ask()).toMatchObject({ state: 'answered' })
    expect(builds(path)[2].force).toBe(true)
    expect(graphs.status({ path }).failure).toBeNull()
  })

  it('keeps answering from the finished graph while an update fails', async () => {
    const path = project('repo')
    await graphs.ask({ path, commit: 'a' }, path, 'nxgraph_explore', { query: 'x' })
    writeFileSync(join(path, 'plan.json'), JSON.stringify({ code: 'timeout' }))
    graphs.request({ path, commit: 'b' })
    await until(() => graphs.status({ path }).failure !== null)
    expect(graphs.status({ path })).toMatchObject({ state: 'ready', failure: { code: 'timeout' }, manifest: { commit: 'a' } })
    expect(await graphs.ask({ path, commit: 'b' }, path, 'nxgraph_explore', { query: 'x' })).toMatchObject({ state: 'answered' })
  })

  it('starts the reader again after it ended or hung, and answers the next question', async () => {
    const path = project('app')
    await graphs.dispose()
    graphs = make({ answerTimeoutMs: 400 })
    await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'crash' })).toEqual({ state: 'error', code: 'engine_error' })
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'hang' })).toEqual({ state: 'error', code: 'timeout' })
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'again' })).toMatchObject({ state: 'answered' })
  })

  it('ends the reader when nobody asks', async () => {
    const path = project('app')
    await graphs.dispose()
    graphs = make({ readerIdleMs: 100 })
    const pid = async () => Number((await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' }) as { text: string }).text.split(' ')[0])
    const first = await pid()
    await until(() => { try { process.kill(first, 0); return false } catch { return true } })
    expect(await pid()).not.toBe(first)
  })

  it('stops a build and deletes the graph of a repository that left', async () => {
    const path = project('gone', { hang: true })
    graphs.request({ path })
    await until(() => builds(path).length === 1)
    graphs.remove(path)
    const other = project('other')
    expect(await graphs.ask({ path: other }, other, 'nxgraph_explore', { query: 'x' })).toMatchObject({ state: 'answered' })
    expect(readdirSync(join(dir, 'store'))).toEqual([storeName(other)])
  })

  it('stops everything on dispose, a build in progress included', async () => {
    const path = project('app', { hang: true })
    graphs.request({ path })
    await until(() => builds(path).length === 1)
    await graphs.dispose()
    expect(graphs.status({ path }).state).toBe('none')
    expect(logs).toEqual([])
  })

  it('sweeps the graphs of folders that are gone and of those unused for a month', async () => {
    const kept = project('kept')
    const old = project('old')
    const gone = project('gone')
    for (const path of [kept, old, gone]) await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })
    await graphs.dispose()
    rmSync(gone, { recursive: true })
    const longAgo = new Date(clock - 40 * DAY)
    utimesSync(join(dir, 'store', storeName(old), 'used'), longAgo, longAgo)
    // What a deletion left that was cut short, and the first build of another process
    for (const [name, at] of [['half-deleted', longAgo], ['being-built', new Date(clock)]] as const) {
      mkdirSync(join(dir, 'store', name))
      writeFileSync(join(dir, 'store', name, 'graph-1.db'), 'graph')
      utimesSync(join(dir, 'store', name), at, at)
    }
    graphs = make()
    graphs.sweep()
    await until(() => readdirSync(join(dir, 'store')).length === 2)
    expect(readdirSync(join(dir, 'store')).sort()).toEqual(['being-built', storeName(kept)])
  })

  it('builds again when the graph on disk is another engine\'s', async () => {
    const path = project('app')
    await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })
    const manifest = join(dir, 'store', storeName(path), 'graph.json')
    writeFileSync(manifest, readFileSync(manifest, 'utf8').replace(ENGINE_ID, 'nxgraph-1'))
    expect(graphs.status({ path }).state).toBe('none')
    await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })
    expect(builds(path)).toHaveLength(2)
  })

  it('follows a commit while the graph is in use, and waits for a question once it is not', async () => {
    const path = project('app')
    graphs.follow({ path, commit: 'a' })
    await until(() => graphs.status({ path }).manifest?.commit === 'a')
    graphs.follow({ path, commit: 'b' })
    await until(() => graphs.status({ path }).manifest?.commit === 'b')
    // Nobody asked for more than a week: the next commit is not worth a build until somebody does
    clock += 8 * DAY
    graphs.follow({ path, commit: 'c' })
    await Bun.sleep(100)
    expect(builds(path).map(build => build.commit)).toEqual(['a', 'b'])
    expect(await graphs.ask({ path, commit: 'c' }, path, 'nxgraph_explore', { query: 'x' })).toMatchObject({ state: 'answered', manifest: { commit: 'b' } })
    await until(() => graphs.status({ path }).manifest?.commit === 'c')
    graphs.follow({ path, commit: 'd' })
    await until(() => graphs.status({ path }).manifest?.commit === 'd')
  })

  it('stops a build when the machine runs short of memory, and tries it again later', async () => {
    const path = project('app', { hang: true })
    let short = false
    await graphs.dispose()
    graphs = make({ mustStop: () => short, stopCheckMs: 20 })
    graphs.request({ path })
    await until(() => builds(path).length === 1)
    short = true
    await until(() => graphs.status({ path }).state === 'failed')
    expect(graphs.status({ path }).failure).toEqual({ code: 'interrupted', at: clock, retryAt: clock + 10 * 60_000 })
    expect(logs).toEqual([{ event: 'code_graph.build', fields: expect.objectContaining({ result: 'failed', code: 'interrupted' }) }])
    short = false
    writeFileSync(join(path, 'plan.json'), '{}')
    clock += 11 * 60_000
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toMatchObject({ state: 'answered' })
  })

  it('keeps only the graphs of the repositories it is told', async () => {
    const [kept, left, running] = [project('kept'), project('left'), project('running', { hang: true })]
    for (const path of [kept, left]) await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })
    // A graph of an earlier process, which this one was never asked about
    mkdirSync(join(dir, 'store', storeName(project('earlier'))))
    graphs.request({ path: running })
    await until(() => builds(running).length === 1)
    graphs.retain([kept])
    await until(() => readdirSync(join(dir, 'store')).length === 1)
    expect(readdirSync(join(dir, 'store'))).toEqual([storeName(kept)])
    expect(await graphs.ask({ path: kept }, kept, 'nxgraph_explore', { query: 'x' })).toMatchObject({ state: 'answered' })
    expect(builds(kept)).toHaveLength(1)
  })

  it('deletes every graph when it is switched off, and starts anew when it is asked again', async () => {
    const [path, running] = [project('app'), project('running', { hang: true })]
    const first = await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' }) as { text: string }
    graphs.request({ path: running })
    await until(() => builds(running).length === 1)
    graphs.clear()
    await until(() => readdirSync(join(dir, 'store')).length === 0)
    const again = await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' }) as { text: string }
    expect(again).toMatchObject({ state: 'answered' })
    expect(again.text.split(' ')[0]).not.toBe(first.text.split(' ')[0])
    expect(builds(path)).toHaveLength(2)
  })

  // What Windows does while a process still has the graph open; there the test above meets it by itself
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('deletes a graph a moment later when that is refused at first, but not one that came back', async () => {
    const [path, back] = [project('app'), project('back')]
    const stores = [path, back].map(each => join(dir, 'store', storeName(each)))
    for (const each of [path, back]) await graphs.ask({ path: each }, each, 'nxgraph_explore', { query: 'x' })
    for (const store of stores) chmodSync(store, 0o500)
    graphs.clear()
    await Bun.sleep(120)
    expect(readdirSync(join(dir, 'store'))).toHaveLength(2)
    // Asked about again before its old graph was deleted: that one answers
    expect(await graphs.ask({ path: back }, back, 'nxgraph_explore', { query: 'x' })).toMatchObject({ state: 'answered' })
    for (const store of stores) chmodSync(store, 0o700)
    await until(() => readdirSync(join(dir, 'store')).length === 1)
    await Bun.sleep(500)
    expect(readdirSync(join(dir, 'store'))).toEqual([storeName(back)])
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('goes on with the next repository when a graph has no place to be written', async () => {
    const [path, other] = [project('app'), project('other')]
    chmodSync(join(dir, 'store'), 0o500)
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toEqual({ state: 'failed', code: 'not_started' })
    chmodSync(join(dir, 'store'), 0o700)
    expect(await graphs.ask({ path: other }, other, 'nxgraph_explore', { query: 'x' })).toMatchObject({ state: 'answered' })
  })

  it('goes on with the next repository when a step around a build throws', async () => {
    const [path, other] = [project('app'), project('other')]
    // The graph's folder is a file: it cannot be made
    writeFileSync(join(dir, 'store', storeName(path)), '')
    expect(await graphs.ask({ path }, path, 'nxgraph_explore', { query: 'x' })).toEqual({ state: 'failed', code: 'not_started' })
    expect(await graphs.ask({ path: other }, other, 'nxgraph_explore', { query: 'x' })).toMatchObject({ state: 'answered' })
  })
})
