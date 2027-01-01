/** Who sorts what was found once more (KBS-4): with programs that answer badly, late or not at all, and the real model where its files are on the machine (`bun run models:fetch sorting`). */
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EmbedClosed, EmbedUnavailable } from '../lane.ts'
import { devModelDir, hasModelFiles, RANKING_MODEL } from '../model.ts'
import { type ProcessRankerOptions, processRanker, RANK_NEEDS_BYTES, type TextRanker } from '../ranker.ts'

const folder = mkdtempSync(join(tmpdir(), 'nexgile-ranker-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
/** Answers `question` as it says itself, so that each test says what goes wrong. */
const PROGRAM = join(folder, 'program.ts')
writeFileSync(PROGRAM, `
const say = (one: unknown) => process.stdout.write(JSON.stringify(one) + '\\n')
if (process.argv[2] === 'dies') process.exit(1)
if (process.argv[2] === 'silent') await new Promise(() => {})
say({ ready: true })
if (process.argv[2] === 'deaf') {
  require('node:fs').closeSync(0)
  await Bun.sleep(600)
  process.exit(0)
}
for await (const line of console) {
  const { id, question, texts } = JSON.parse(line)
  if (question === 'die') process.exit(1)
  if (question === 'sleep') continue
  if (question === 'error') say({ id, error: 'no' })
  else if (question === 'other id') say({ id: id + 1, scores: [] })
  else if (question === 'above one') say({ id, scores: texts.map(() => 1.5) })
  else if (question === 'too few') say({ id, scores: [0.5] })
  else if (question === 'env') say({ id, scores: texts.map((name: string) => (process.env[name] === undefined ? 0 : 1)) })
  else say({ id, scores: texts.map((text: string) => Number(text) / 10) })
}
`)

const open: TextRanker[] = []
const pids: number[] = []
const rankerOf = (more: Partial<ProcessRankerOptions> = {}, ...args: string[]) => {
  const one = processRanker({ modelDir: folder, command: [process.execPath, PROGRAM, ...args], freeBytes: () => 2 * RANK_NEEDS_BYTES, onSpawn: (pid) => void pids.push(pid), ...more })
  open.push(one)
  return one
}
afterEach(async () => {
  await Promise.all(open.splice(0).map((one) => one.close()))
  pids.length = 0
})
const problemOf = (work: Promise<unknown>) => work.then((got) => got, (err: unknown) => err)

describe('a program that sorts', () => {
  test('is started with the first question, answers all of them one after the other, and gives a number for each text in its order', async () => {
    const ranker = rankerOf()
    expect(await ranker.rank('q', [])).toEqual([])
    expect(pids).toEqual([])
    expect(await Promise.all([ranker.rank('q', ['3', '9', '1']), ranker.rank('q', ['5'])])).toEqual([[0.3, 0.9, 0.1], [0.5]])
    expect(pids).toHaveLength(1)
    expect(ranker.model).toBe(RANKING_MODEL.name)
  })

  test('one that takes no question any more is no error of the process that asks it, whatever the length of the question', async () => {
    const unhandled: unknown[] = []
    const note = (error: unknown) => void unhandled.push(error)
    const errors = process as unknown as Record<'on' | 'off', (event: string, hear: (error: unknown) => void) => void>
    errors.on('unhandledRejection', note)
    try {
      for (const text of ['3', '3'.repeat(3_000_000)]) {
        const ranker = rankerOf({}, 'deaf')
        ranker.warm?.()
        await Bun.sleep(200)
        const problem = await problemOf(ranker.rank('q', [text]))
        expect(problem).toBeInstanceOf(EmbedUnavailable)
        expect(String(problem)).toContain('the model stopped')
      }
      await Bun.sleep(20)
      expect(unhandled).toEqual([])
    } finally {
      errors.off('unhandledRejection', note)
    }
  })

  test('has none of our secrets in its environment', async () => {
    process.env.DATABASE_URL_OF_A_TEST = 'secret'
    try {
      expect(await rankerOf().rank('env', ['DATABASE_URL_OF_A_TEST', 'HOME', 'PATH'])).toEqual([0, 0, 1])
    } finally {
      delete process.env.DATABASE_URL_OF_A_TEST
    }
  })

  test('that gives no usable numbers gives none, and goes on', async () => {
    const ranker = rankerOf()
    for (const question of ['error', 'above one', 'too few']) expect({ question, scores: await ranker.rank(question, ['1', '2']) }).toEqual({ question, scores: null })
    expect(await ranker.rank('q', ['7'])).toEqual([0.7])
    expect(pids).toHaveLength(1)
  })

  test('that ends, answers something else or answers too late is stopped, and the next question starts another one', async () => {
    const ranker = rankerOf({ answerTimeoutMs: 300 })
    for (const question of ['die', 'other id', 'sleep']) {
      expect(await problemOf(ranker.rank(question, ['1']))).toBeInstanceOf(EmbedUnavailable)
      expect(await ranker.rank('q', ['4'])).toEqual([0.4])
    }
    expect(new Set(pids).size).toBe(4)
  })

  test('that cannot start is not tried again with each question', async () => {
    for (const [args, more] of [[['dies'], {}], [['silent'], { startTimeoutMs: 200 }]] as const) {
      const ranker = rankerOf(more, ...args)
      expect(await problemOf(ranker.rank('q', ['1']))).toMatchObject({ message: 'the model could not be loaded' })
      expect(await problemOf(ranker.rank('q', ['1']))).toMatchObject({ message: 'the model could not be started a moment ago' })
    }
    expect(pids).toHaveLength(2)
  })

  test('is not started when memory is short', async () => {
    expect(await problemOf(rankerOf({ freeBytes: () => RANK_NEEDS_BYTES - 1 }).rank('q', ['1']))).toMatchObject({ message: 'too little memory is free to start the model' })
    expect(pids).toEqual([])
  })

  test('is ready before the first question when somebody asks for it, and ends when nobody asks any more', async () => {
    const ranker = rankerOf({ idleMs: 50 })
    ranker.warm()
    await Bun.sleep(300)
    expect(pids).toHaveLength(1)
    expect(await ranker.rank('q', ['2'])).toEqual([0.2])
    await Bun.sleep(300)
    expect(await ranker.rank('q', ['2'])).toEqual([0.2])
    expect(pids).toHaveLength(2)
  })

  test('does not work for a question that nobody waits for any more, and for none after it was closed', async () => {
    const ranker = rankerOf()
    expect(await problemOf(ranker.rank('q', ['1'], { signal: AbortSignal.abort() }))).toMatchObject({ message: 'no longer asked for' })
    expect(pids).toEqual([])
    const waits = problemOf(ranker.rank('sleep', ['1']))
    await Bun.sleep(200)
    await ranker.close()
    expect(await waits).toBeInstanceOf(EmbedClosed)
    expect(await problemOf(ranker.rank('q', ['1']))).toBeInstanceOf(EmbedClosed)
  })
})

const modelDir = devModelDir(RANKING_MODEL)
const there = hasModelFiles(modelDir, RANKING_MODEL)
if (!there) console.log(`[ranker.test] the model that sorts is not in ${modelDir}: skipping (bun run models:fetch sorting)`)
describe.skipIf(!there)('the real model', () => {
  test('puts the text first that answers the question, also in another language, and gives the same numbers again', async () => {
    const ranker = processRanker({ modelDir })
    open.push(ranker)
    const texts = ['A password has at least 14 characters.', 'Mahlzeiten werden bis 40 EUR am Tag erstattet.', 'Backups are kept for 35 days.', '', '🙂'.repeat(500)]
    for (const question of ['How much money do I get back for meals on a trip?', 'Wie viel Geld bekomme ich für Mahlzeiten zurück?']) {
      const scores = (await ranker.rank(question, texts))!
      expect(scores.indexOf(Math.max(...scores))).toBe(1)
      expect(await ranker.rank(question, texts)).toEqual(scores)
    }
    // a question longer than all that it reads
    expect(await ranker.rank('How much? '.repeat(500), ['a', 'b'])).toHaveLength(2)
  }, 60_000)
})
