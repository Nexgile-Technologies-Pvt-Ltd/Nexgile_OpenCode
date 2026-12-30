/**
 * An index of our own with many parts in the program of a store (KNW-2, #2156): how long it takes to write them, how long a search takes, and how much
 * of what is nearest it finds. The vectors lie as those of texts do: each topic is a cloud, and a document has several parts in it.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { NO_END, type OwnPart } from '../../../search/stores/index.ts'
import { randomFrom } from '../../../testing/index.ts'
import { CompanyIndexLines, type StoreName } from '../index.ts'
import type { AboutTests, OpenedStore } from './every-store.ts'

/** What a model with 384 numbers writes for a text needs about so many directions. */
const [SIZE, DIRECTIONS] = [384, 40]
const [IN_DOCUMENT, MOST, QUESTIONS] = [10, 50, 50]
const WRITTEN_WITHIN_MS = 15 * 60_000
const P95_MS = 300
/** What the guide says that a store may miss. */
const LESS = 0.03
const EDITOR = 'role:editor'

export function manyParts(about: Omit<AboutTests, 'what'>, count: number): void {
  const { store } = about
  const random = randomFrom(2156)
  const [step, turn] = [2 ** 30, 2 * Math.PI]
  const gauss = (): number => Math.sqrt(-2 * Math.log(1 - random.below(step) / step)) * Math.cos((turn * random.below(step)) / step)
  const list = (length: number, of: () => number): Float32Array => Float32Array.from({ length }, of)
  const directions = Array.from({ length: DIRECTIONS }, () => list(SIZE, gauss))
  const topics = Array.from({ length: 400 }, () => list(DIRECTIONS, gauss))
  const near = (at: Float32Array, by: number): Float32Array => at.map((one) => one + by * gauss())
  function vectorOf(inside: Float32Array): Float32Array {
    const vector = list(SIZE, () => 0.3 * gauss())
    for (const [n, direction] of directions.entries()) for (let i = 0; i < SIZE; i++) vector[i]! += inside[n]! * direction[i]!
    const length = Math.hypot(...vector)
    return vector.map((one) => one / length)
  }
  const likeness = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
    let sum = 0
    for (let i = 0; i < SIZE; i++) sum += a[i]! * b[i]!
    return sum
  }
  const uuid = (n: number): string => `00000000-0000-5000-8000-${n.toString(16).padStart(12, '0')}`
  /** Everybody may read most of them, an editor some more, and one of a thousand is for the board alone. */
  const readersOf = (document: number): string[] => (document % 100 === 0 ? ['role:board'] : document % 5 === 0 ? [EDITOR] : ['*'])

  describe(`${store}, the program with ${count} parts`, () => {
    let opened: OpenedStore
    let lines: CompanyIndexLines
    let name = ''
    let vectors: Float32Array[] = []
    let questions: Float32Array[] = []
    const run = <T>(timeoutMs: number, work: Parameters<CompanyIndexLines['with']>[2]): Promise<T> => lines.with(store as StoreName, { areaId: 'support', connection: 'index-handbook', timeoutMs, mayWrite: true }, work as never)

    beforeAll(async () => {
      opened = await about.open(SIZE)
      lines = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'handbook', use: 'write', ...opened.settings } as never, secret: opened.secret }) })
      const own = await run<{ names: { begins: string; between: string } }>(60_000, (one) => Promise.resolve(one.own!) as never)
      name = [own.names.begins, 'many', crypto.randomUUID().slice(0, 8)].join(own.names.between)
      const documents = Array.from({ length: Math.ceil(count / IN_DOCUMENT) }, () => near(topics[random.below(topics.length)]!, 0.5))
      vectors = Array.from({ length: count }, (_, n) => vectorOf(near(documents[Math.floor(n / IN_DOCUMENT)]!, 0.3)))
      questions = Array.from({ length: QUESTIONS }, () => vectorOf(near(documents[random.below(documents.length)]!, 0.3)))
    }, 600_000)
    afterAll(async () => {
      await run(120_000, (one, line, signal) => one.own!.drop(line, name, signal) as never)
      lines.close()
      await opened.close?.()
    }, 180_000)

    test(`they are written within ${WRITTEN_WITHIN_MS / 60_000} minutes`, async () => {
      const begun = performance.now()
      await run(120_000, (one, line, signal) => one.own!.make(line, name, SIZE, signal) as never)
      const { atOnce } = await run<{ atOnce: number }>(60_000, (one) => Promise.resolve(one.own!) as never)
      for (let at = 0; at < count; at += atOnce) {
        const parts = vectors.slice(at, at + atOnce).map((vector, i): OwnPart => ({ id: uuid(at + i), document: `document-${Math.floor((at + i) / IN_DOCUMENT)}`, number: (at + i) % IN_DOCUMENT, vector, since: 1, until: NO_END, readers: readersOf(Math.floor((at + i) / IN_DOCUMENT)) }))
        await run(60_000, (one, line, signal) => one.own!.put(line, name, parts, signal) as never)
      }
      const ms = performance.now() - begun
      console.log(`${store}: ${count} parts written in ${Math.round(ms / 1_000)} seconds`)
      expect(ms).toBeLessThan(WRITTEN_WITHIN_MS)
    }, WRITTEN_WITHIN_MS + 60_000)

    test.each([
      ['whoever may read all of it', null, () => true],
      ['whoever may read what everybody may', [], (n: number) => readersOf(n)[0] === '*'],
      ['an editor', [EDITOR], (n: number) => readersOf(n)[0] !== 'role:board'],
      ['the board', ['role:board'], (n: number) => ['*', 'role:board'].includes(readersOf(n)[0]!)],
    ] as Array<[string, string[] | null, (document: number) => boolean]>)(`${QUESTIONS} questions of %s find what is nearest, and nobody waits long`, async (who, readers, may) => {
      const times: number[] = []
      let [found, there] = [0, 0]
      for (const question of questions) {
        const right = new Set(vectors.flatMap((vector, n) => (may(Math.floor(n / IN_DOCUMENT)) ? [{ n, at: likeness(vector, question) }] : [])).sort((a, b) => b.at - a.at).slice(0, 5).map(({ n }) => n))
        const begun = performance.now()
        const parts = await run<Array<{ document: string; number: number }>>(20_000, (one, line, signal) => one.own!.near(line, name, { vector: question, most: MOST, version: 1, readers, documents: null, signal }) as never)
        times.push(performance.now() - begun)
        const numbers = parts.map(({ document, number }) => Number(document.slice('document-'.length)) * IN_DOCUMENT + number)
        expect(numbers).toHaveLength(MOST)
        expect(numbers.filter((n) => !may(Math.floor(n / IN_DOCUMENT)))).toEqual([])
        there += right.size
        found += numbers.filter((n) => right.has(n)).length
      }
      const [p50, p95] = [0.5, 0.95].map((part) => times.sort((a, b) => a - b)[Math.floor(times.length * part)]!) as [number, number]
      console.log(`${store}, ${who}: ${found} of the ${there} nearest found, half of them in ${Math.round(p50)} ms, p95 ${Math.round(p95)} ms`)
      expect(found / there).toBeGreaterThanOrEqual(1 - LESS)
      expect(p95).toBeLessThan(P95_MS)
    }, 300_000)
  })
}
