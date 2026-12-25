/** The corner cases of AFD-3. `bun corner-cases.ts <engine> [case,case]` */
import { execFileSync } from 'node:child_process'
import { driverOf, machine, prepareWorker, sleep, startWorker, CASE_STEPS, type EngineName } from './common'
import { effectsPool, judge, prepareEffects } from './effects'

const engine = (process.argv[2] ?? 'dbos') as EngineName
const only = process.argv[3]?.split(',')
await prepareEffects(); prepareWorker(engine)
const stamp = Date.now()
const say = (name: string, value: object) => console.log(JSON.stringify({ corner: name, engine, ...value }))
const plain = (v: unknown) => { try { return JSON.stringify(v)?.slice(0, 60) } catch { return 'a value that is no JSON' } }
const steps = async (runId: string) => (await effectsPool.query('select step, worker, exec, started_at, finished_at from effects where run_id=$1 order by started_at', [runId])).rows.map((r) => ({ ...r, ms: r.finished_at ? r.finished_at - r.started_at : null }))
const show = (rows: any[]) => rows.map((r) => `${r.step} by ${r.worker}${r.finished_at ? '' : ' (not finished)'}`).join(', ')
const reached = async (runId: string, step: string, limit = 60_000) => { const t = Date.now(); while (Date.now() - t < limit) { if ((await steps(runId)).some((r) => r.step === step)) return; await sleep(50) } throw new Error(`${runId} did not reach ${step}`) }
const cases: Record<string, () => Promise<void>> = {
  /** Two workers are told at the same moment to take over the runs of a dead one. */
  async 'two-workers-one-dead-run'() {
    const driver = await driverOf(engine)
    const dead = startWorker(engine, { WORKER_ID: 'dead', TAKE_OVER: '1' }); await dead.ready
    const ids = Array.from({ length: 50 }, (_, n) => `cc-two-${engine}-${stamp}-${n}`)
    await Promise.all(ids.map((id) => driver.start(id, 'case', { ms: 150, deadlineMs: 500 })))
    await sleep(700)
    await dead.stop('SIGKILL')
    const a = startWorker(engine, { WORKER_ID: 'a', TAKE_OVER: '1' }), b = startWorker(engine, { WORKER_ID: 'b', TAKE_OVER: '1' })
    await Promise.all([a.ready, b.ready])
    const t = performance.now()
    const results = new Map(await Promise.all(ids.map(async (id) => [id, await driver.result(id, 60_000)] as const)))
    const who = (await effectsPool.query('select worker, count(*)::int n from effects where run_id = any($1) group by 1 order by 1', [ids])).rows
    say('two-workers-one-dead-run', { allOverMs: Math.round(performance.now() - t), who: Object.fromEntries(who.map((r) => [r.worker, r.n])), ...await judge(results as any, CASE_STEPS) })
    await a.stop(); await b.stop(); await driver.close()
  },
  /** A worker hangs (SIGSTOP) in a step until another one has taken its run, and then wakes up. */
  async 'worker-hangs-and-wakes-up'() {
    const driver = await driverOf(engine)
    const a = startWorker(engine, { WORKER_ID: 'hangs', TAKE_OVER: '1' }); await a.ready
    const id = `cc-hang-${engine}-${stamp}`
    await driver.start(id, 'long', { ms: 1500 }); await reached(id, '2-long')
    a.child.kill('SIGSTOP')
    const b = startWorker(engine, { WORKER_ID: 'other', TAKE_OVER: '1' }); await b.ready
    const t = Date.now(); while (Date.now() - t < 30_000 && (await steps(id)).filter((r) => r.step === '2-long').length < 2) await sleep(50)
    const takenOverAfterMs = Date.now() - t
    a.child.kill('SIGCONT')
    const result = await driver.result(id, 30_000)
    await sleep(1500)
    say('worker-hangs-and-wakes-up', { takenOverAfterMs, steps: show(await steps(id)), ...await judge(new Map([[id, result]]) as any, ['1-short', '2-long', '3-short']) })
    await a.stop(); await b.stop(); await driver.close()
  },
  /** The database is away for 60 seconds in the middle of a step. */
  async 'database-away-60s'() {
    let driver = await driverOf(engine)
    const w = startWorker(engine, { WORKER_ID: 'w' }); await w.ready
    const ids = Array.from({ length: 10 }, (_, n) => `cc-db-${engine}-${stamp}-${n}`)
    await Promise.all(ids.map((id) => driver.start(id, 'long', { ms: 3000 })))
    await reached(ids[9]!, '2-long')
    const pgctl = (args: string) => execFileSync('su', ['postgres', '-c', `/usr/lib/postgresql/16/bin/pg_ctl -D /tmp/pg/data ${args}`], { stdio: 'ignore' })
    pgctl('-m immediate -w stop')
    await driver.close().catch(() => {})
    await sleep(60_000)
    pgctl(`-o '-p 5433 -k /tmp/pg -c max_connections=300' -l /tmp/pg/log -w start`)
    const t = performance.now()
    const alive = w.child.exitCode === null
    driver = await (async () => { for (;;) try { return await driverOf(engine) } catch { await sleep(500) } })()
    const collect = async (limit: number) => new Map(await Promise.all(ids.map(async (id) => [id, await driver.result(id, limit).catch((e) => { failures.push(String(e.cause?.message ?? e).slice(0, 200)); return null })] as const)))
    const failures: string[] = []
    const results = await collect(60_000)
    say('database-away-60s', { workerStillRuns: alive, allOverMs: Math.round(performance.now() - t), failures: [...new Set(failures)], ...await judge(results as any, ['1-short', '2-long', '3-short']), log: w.log().replace(/\s+/g, ' ').slice(0, 300) })
    await w.stop(); await driver.close()
  },
  /** The clock of the worker is five minutes ahead: is a deadline in ten seconds kept? */
  async 'clock-five-minutes-ahead'() {
    for (const ahead of [300_000, -300_000]) {
      const driver = await driverOf(engine)
      const w = startWorker(engine, { WORKER_ID: 'ahead', CLOCK_AHEAD_MS: String(ahead) }); await w.ready
      const absolute = `cc-clock-abs-${engine}-${stamp}-${ahead}`, relative = `cc-clock-rel-${engine}-${stamp}-${ahead}`
      const t = Date.now()
      await driver.start(absolute, 'wait', { until: t + 6_000 }); await driver.start(relative, 'case', { ms: 1, deadlineMs: 6_000 })
      const took = async (id: string) => { const r = await driver.result(id, 15_000); return r ? `${r.answer} after ${Math.round((Date.now() - t) / 1000)} s` : 'still waits after 15 s' }
      const [a, r] = await Promise.all([took(absolute), took(relative)])
      say('clock-five-minutes-ahead', { workerClockAheadMs: ahead, deadlineFromAnotherMachineIn6s: a, deadlineFromTheRunItselfIn6s: r })
      await w.stop(); await driver.close()
    }
  },
  async 'what-a-step-returns'() {
    const driver = await driverOf(engine)
    const w = startWorker(engine); await w.ready
    const seen: Record<string, unknown> = {}
    await Promise.all(['1MB', '3MB', '20MB', 'undefined', 'date', 'nan', 'map', 'bigint', 'function', 'object-with-function', 'cycle', 'throws-text'].map(async (what) => {
      const id = `cc-ret-${engine}-${stamp}-${what}`
      await driver.start(id, 'returns', { what })
      seen[what] = await driver.result(id, 12_000).then((r) => (r === null ? 'still open after 12 s' : `${r.type}${r.length ? ` of ${r.length}` : ''}: ${plain(r.value)}`), (e) => `the run failed: ${String(e.cause?.cause?.message ?? e.cause?.message ?? e.message ?? e).slice(0, 160)}`)
    }))
    say('what-a-step-returns', seen)
    await w.stop(); await driver.close()
  },
  /** 100 starts of a worker while a run waits. DBOS counts them, and gives up after `maxRecoveryAttempts` (100 if nothing is said). */
  async 'a-run-that-waits-through-many-restarts'() {
    const driver = await driverOf(engine)
    const id = `cc-many-${engine}-${stamp}`
    let w = startWorker(engine, { MAX_RECOVERY: '5' }); await w.ready
    await driver.start(id, 'wait', { until: Date.now() + 600_000 }); await reached(id, '1-ask'); await sleep(300)
    for (let i = 0; i < 8; i++) { await w.stop('SIGKILL'); w = startWorker(engine, { MAX_RECOVERY: '5' }); await w.ready; await sleep(600) }
    const status = await driver.status(id)
    await driver.signal(id, 'answer', 'a', 1)
    const r = await driver.result(id, engine === 'dbos' ? 6000 : 40_000).catch((e) => String(e.message).slice(0, 150))
    say('a-run-that-waits-through-many-restarts', { restarts: 8, limitSetTo: engine === 'dbos' ? 5 : 'none', status, result: r?.answer ?? r })
    await w.stop(); await driver.close()
  },
  /** How long a run of 1,000 small steps takes, and what it leaves in the database. */
  async 'a-thousand-steps'() {
    const driver = await driverOf(engine)
    const w = startWorker(engine); await w.ready
    const id = `cc-1000-${engine}-${stamp}`
    const t = performance.now()
    await driver.start(id, 'many', { steps: 1000 })
    const r = await driver.result(id, 90_000)
    say('a-thousand-steps', { steps: r, seconds: Math.round((performance.now() - t) / 100) / 10 })
    await w.stop(); await driver.close()
  },
}
console.log(JSON.stringify({ machine: machine() }))
for (const [name, run] of Object.entries(cases)) if (!only || only.includes(name)) await run().catch((e) => say(name, { error: String(e?.stack ?? e).slice(0, 600) }))
await effectsPool.end(); process.exit(0)
