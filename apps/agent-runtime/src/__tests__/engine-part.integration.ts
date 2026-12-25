/** The durable engine in the program: it starts with it, runs go on in the next program, and two programs share a database. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { DurableContext, StepOptions } from '@nexgile/agent-runtime/contracts'
import { enginePart } from '../engine-part.ts'
import type { PartsBase } from '../program.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, settingsError, type LogLine, type TestInstallation } from './test-program.ts'

let t: TestInstallation
beforeAll(async () => {
  t = await createInstallation()
})
afterAll(() => t.drop())

const ONCE: StepOptions = { timeoutMs: 60_000, attempts: 1, backoffMs: 1, retryOn: 'never' }
const until = async (what: string, holds: () => Promise<boolean> | boolean) => {
  const end = performance.now() + 25_000
  while (!(await holds())) {
    if (performance.now() > end) throw new Error(`It did not happen: ${what}`)
    await Bun.sleep(20)
  }
}

test('a run that waits goes on in the next program; a step at work comes to its end before the program stops', async () => {
  const did: string[] = []
  let finish = () => {}
  const parts = ({ engine, clock }: PartsBase) => {
    engine.register('test@1', async (ctx: DurableContext) => {
      await ctx.step('first', async () => (did.push('first'), null), ONCE)
      await ctx.waitFor('go', {})
      await ctx.step('second', async () => {
        did.push('second')
        await new Promise<void>((resolve) => (finish = resolve))
        return null
      }, ONCE)
      return 'the end'
    })
    return [enginePart(engine, clock)]
  }
  const one = await t.start({ parts })
  await one.runtime.engine.start({ runId: 'run-1', program: 'test@1', input: null })
  await until('the run waits', async () => (await one.runtime.engine.status('run-1')) === 'waiting')
  await one.stop()

  const two = await t.start({ parts })
  await two.runtime.engine.signal({ runId: 'run-1', name: 'go', signalId: 's', value: null })
  await until('the second step is at work', () => did.length === 2)
  const stopping = two.stop()
  await Bun.sleep(100)
  finish()
  expect(await stopping).toEqual([])

  const three = await t.start({ parts })
  await until('the run ends', async () => (await three.runtime.engine.status('run-1')) === 'done')
  expect(did).toEqual(['first', 'second'])
  await three.stop()
}, 60_000)

test('two programs that start on an empty database at the same moment: one makes the tables, both are ready, and each line of the log is JSON', async () => {
  const fresh = await createInstallation()
  const path = join(fresh.folder, 'runtime.yaml')
  writeFileSync(path, SOUND)
  const start = () => {
    const child = Bun.spawn(['bun', resolve(import.meta.dir, '../main.ts'), 'run', '--settings', path], { env: { ...process.env, ...fresh.env }, stdout: 'pipe', stderr: 'pipe' })
    const lines: LogLine[] = []
    const reading = (async () => {
      let rest = ''
      for await (const chunk of child.stdout) {
        const parts = (rest + new TextDecoder().decode(chunk)).split('\n')
        rest = parts.pop()!
        // Throws for a line that is no JSON
        lines.push(...parts.map((line) => JSON.parse(line) as LogLine))
      }
    })()
    return { child, lines, reading, said: (event: string) => lines.find((line) => line.event === event) }
  }
  const programs = [start(), start()]
  const [first, second] = programs as [(typeof programs)[0], (typeof programs)[0]]
  try {
    for (const program of programs) {
      await until('it listens', () => program.child.exitCode !== null || program.said('listening') !== undefined)
      const ready = await fetch(`http://127.0.0.1:${program.said('listening')?.port}/health/ready`)
      expect(await ready.json()).toMatchObject({ ready: true, parts: { engine: 'ok' } })
    }
    expect(programs.filter((program) => program.said('database_migrated'))).toHaveLength(1)
    first.child.kill('SIGKILL')
    await until('the other one has seen it', () => second.said('runs_taken_over') !== undefined)
    second.child.kill('SIGTERM')
    expect(await second.child.exited).toBe(0)
    await second.reading
    expect(await new Response(second.child.stderr).text()).toBe('')
    expect(second.lines.at(-1)?.event).toBe('stopped')
  } finally {
    for (const { child } of programs) child.kill('SIGKILL')
    await fresh.drop()
  }
}, 60_000)

test('without the tables of this version the program does not start, and says what to do', async () => {
  await (await t.start()).stop()
  await t.owner`update agent_engine_dbos.dbos_migrations set version = 1`
  const message = await settingsError(t.start({}, { ...t.settings(), database: { ...t.settings().database, ownerUrl: null } }))
  expect(message).toBe("StoreError: The tables of the engine are not those of this version of the Runtime. Run the migrations with the login of the database's owner.")
  await t.owner.unsafe('drop schema agent_engine_dbos cascade')
  expect(await settingsError(t.start({}, { ...t.settings(), database: { ...t.settings().database, ownerUrl: null } }))).toBe(message)
  const program = await t.start()
  await program.runtime.engine.check()
  await program.stop()
}, 30_000)
