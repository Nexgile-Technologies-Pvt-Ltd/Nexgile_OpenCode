/**
 * How long a question to the code index of the platform takes (WIS-1), with real indexes of made-up repositories, PostgreSQL, and a storage that answers as one in the
 * same region does (30 ms until the first byte, 100 MB a second):
 * - `codeIndexSearch200P95Ms`: words over 200 repositories of one organisation whose files lie on the disk of the service (limit 1.5 s, p95);
 * - `codeIndexNames200P95Ms`: names over the same (the same limit);
 * - `codeIndexFirstQuestionP95Ms`: the first question to a repository whose index of 40 MB lies in the storage only (limit 3 s, p95).
 *
 *   TEST_DATABASE_URL=postgres://<admin>@127.0.0.1:<port>/postgres CODE_INDEX_REPORT=/tmp/code-index.json \
 *     bun test --timeout 600000 ./apps/platform-api/test/load/code-index-load.ts
 *   bun scripts/perf-report.ts --current /tmp/code-index.json --compare none
 *
 * CODE_INDEX_LOAD_REPOSITORIES (200), _FILES of each (400) and _LARGE_MB (40) make it larger or smaller. It is no part of the test runs: it takes a few minutes, and says
 * nothing on a computer that does something else beside it.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { createMemoryStore } from '../../src/modules/storage/local-stores.ts'
import type { ObjectStore } from '../../src/modules/storage/object-store.ts'
import type { Asker } from '../../src/code-index/hosted/search/service.ts'
import { hostedCodeWorld, indexOf, type HostedCodeWorld } from '../helpers/hosted-code-world.ts'

const whole = (name: string, usual: number) => Number(process.env[`CODE_INDEX_LOAD_${name}`] ?? usual)
const [REPOSITORIES, FILES, LARGE_MB] = [whole('REPOSITORIES', 200), whole('FILES', 400), whole('LARGE_MB', 40)]
const BUDGETS = { codeIndexSearch200P95Ms: 1_500, codeIndexNames200P95Ms: 1_500, codeIndexFirstQuestionP95Ms: 3_000 }
const metrics: Partial<Record<keyof typeof BUDGETS, number>> = {}
const FIRST_BYTE_MS = 30
const BYTES_A_MS = 100_000

/** Always the same made-up numbers. */
const numbers = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
}
const THINGS = 'order invoice customer price basket payment refund address delivery account report token session budget member review comment branch commit release'.split(' ')
const DOINGS = 'send read write confirm cancel compute check store load merge split count notify archive restore'.split(' ')
const up = (word: string) => word[0]!.toUpperCase() + word.slice(1)

/** Files that look like a program: functions that call each other, with words of every day and names of their own. `words`: how many different names of their own. */
function program(seed: number, files: number, linesOfEach: number, words: number): Record<string, string> {
  const next = numbers(seed)
  const pick = <T>(of: readonly T[]) => of[Math.floor(next() * of.length)]!
  const own = () => `${pick(THINGS)}${Math.floor(next() * words).toString(36)}`
  return Object.fromEntries(Array.from({ length: files }, (_, n) => {
    const lines = Array.from({ length: linesOfEach }, (_, i) => {
      if (i % 12 === 0) return `/** ${up(pick(DOINGS))}s the ${pick(THINGS)} of a ${pick(THINGS)} once it was ${pick(DOINGS)}ed. */`
      if (i % 12 === 1) return `export function ${pick(DOINGS)}${up(pick(THINGS))}${n}x${i}(${pick(THINGS)}: string, ${own()}: number) {`
      if (i % 12 === 11) return '}'
      return `  const ${own()} = ${pick(DOINGS)}${up(pick(THINGS))}${Math.floor(next() * files)}x${1 + 12 * Math.floor(next() * (linesOfEach / 12))}(${own()}, ${Math.floor(next() * 1_000)})`
    })
    return [`src/${pick(THINGS)}/${pick(DOINGS)}-${n}.ts`, `${lines.join('\n')}\n`]
  }))
}

/** A storage as far away as one in the same region. */
const asFarAs = (store: ObjectStore): ObjectStore => ({
  ...store,
  async get(...args: Parameters<ObjectStore['get']>) {
    await Bun.sleep(FIRST_BYTE_MS)
    const body = await store.get(...args)
    if (!body) return null
    const from = performance.now()
    let bytes = 0
    return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      async transform(chunk, out) {
        bytes += chunk.length
        const early = bytes / BYTES_A_MS - (performance.now() - from)
        if (early > 1) await Bun.sleep(early)
        out.enqueue(chunk)
      },
    }))
  },
})

const p95 = (took: number[]) => took.sort((a, b) => a - b)[Math.ceil(took.length * 0.95) - 1]!
const timed = async (work: () => Promise<unknown>) => {
  const at = performance.now()
  await work()
  return performance.now() - at
}
const says = (what: string) => console.log(`[code-index-load] ${what}`)

let h: HostedCodeWorld
const who = (): Asker => ({ orgId: h.ctx.orgA.id, userId: null, mayOpen: true })

beforeAll(async () => {
  h = await hostedCodeWorld('hcl', { store: asFarAs(createMemoryStore({ baseUrl: 'http://127.0.0.1:4100' })) })
  h.code.steps = []
}, 60_000)
afterAll(async () => {
  const path = process.env.CODE_INDEX_REPORT
  if (path) writeFileSync(path, JSON.stringify({ platform: process.platform, metrics, budgets: BUDGETS }, null, 2))
  await h?.close()
}, 60_000)

test(`one question over ${REPOSITORIES} repositories`, async () => {
  // Twenty programs, each in ten repositories: every one of them has a file and a key of its own
  const programs = await Promise.all(Array.from({ length: Math.min(20, REPOSITORIES) }, (_, n) => indexOf(program(n + 1, FILES, 60, 5_000), 'c'.repeat(40))))
  for (let n = 0; n < REPOSITORIES; n++) {
    const { id } = await h.repository(h.ctx.orgA.id)
    await h.code.push(id, { 'none.ts': '' }, undefined, null)
    h.code.replaceIndex(id, programs[n % programs.length]!, FILES)
  }
  await h.sweep()
  await h.settle({ max: 2_000 })
  const search = h.copy()
  says(`${REPOSITORIES} repositories of ${FILES} files, ${(programs[0]!.length / 1024 / 1024).toFixed(1)} MB each`)
  const first = await timed(() => search.words(who(), { query: 'refund delivery', waitMs: 60_000 }))
  const next = numbers(99)
  const ask = () => `${DOINGS[Math.floor(next() * DOINGS.length)]} ${THINGS[Math.floor(next() * THINGS.length)]}${next() < 0.5 ? '' : ` ${THINGS[Math.floor(next() * THINGS.length)]}${Math.floor(next() * 5_000).toString(36)}`}`
  const [words, names]: [number[], number[]] = [[], []]
  for (let i = 0; i < 60; i++) {
    const query = ask()
    words.push(await timed(async () => {
      const answer = await search.words(who(), { query, waitMs: 60_000 })
      expect([answer.searchedCount, answer.notSearched, answer.problem]).toEqual([REPOSITORIES, [], null])
    }))
    names.push(await timed(async () => expect((await search.names(who(), { text: `${query.split(' ')[0]}${up(THINGS[i % THINGS.length]!)}`, waitMs: 60_000 })).searchedCount).toBe(REPOSITORIES)))
  }
  metrics.codeIndexSearch200P95Ms = Math.round(p95(words))
  metrics.codeIndexNames200P95Ms = Math.round(p95(names))
  says(`the first question of all, with every file from the storage: ${Math.round(first)} ms; words: ${metrics.codeIndexSearch200P95Ms} ms (p95), ${Math.round(words[30]!)} ms (p50); names: ${metrics.codeIndexNames200P95Ms} ms (p95)`)
  expect(metrics.codeIndexSearch200P95Ms).toBeLessThan(BUDGETS.codeIndexSearch200P95Ms)
  expect(metrics.codeIndexNames200P95Ms).toBeLessThan(BUDGETS.codeIndexNames200P95Ms)
}, 600_000)

test(`the first question to a repository whose index of ${LARGE_MB} MB lies in the storage`, async () => {
  const index = await indexOf(program(7, LARGE_MB * 100, 120, 2_000_000), 'd'.repeat(40))
  says(`the large one: ${(index.length / 1024 / 1024).toFixed(1)} MB`)
  expect(index.length).toBeGreaterThanOrEqual(LARGE_MB * 1024 * 1024 * 0.98)
  const { id } = await h.repository(h.ctx.orgA.id)
  await h.code.push(id, { 'none.ts': '' }, undefined, null)
  h.code.replaceIndex(id, index, LARGE_MB * 100)
  await h.sweep()
  await h.settle({ max: 200 })
  const took: number[] = []
  for (let i = 0; i < 20; i++) {
    // A copy of the service that has just begun, with an empty disk
    const search = h.copy()
    took.push(await timed(async () => {
      const answer = await search.words(who(), { query: `${DOINGS[i % DOINGS.length]} ${THINGS[i]} payment`, repositoryIds: [id], waitMs: 60_000 })
      expect(answer.hits.length).toBeGreaterThan(0)
    }))
    await search.close()
  }
  metrics.codeIndexFirstQuestionP95Ms = Math.round(p95(took))
  says(`first question: ${metrics.codeIndexFirstQuestionP95Ms} ms (p95), ${Math.round(took[10]!)} ms (p50)`)
  expect(metrics.codeIndexFirstQuestionP95Ms).toBeLessThan(BUDGETS.codeIndexFirstQuestionP95Ms)
}, 600_000)
