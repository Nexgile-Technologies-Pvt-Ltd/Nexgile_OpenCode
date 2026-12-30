/**
 * The one list of tests that every store passes, against its made-up service and, where there is Docker, against the program itself. What a store
 * cannot do it says in a sentence, and then the list asks for that sentence.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { FixedCondition } from '@nexgile/agent-spec/documents'
import { systemClock } from '../../../clock/index.ts'
import { type OwnWork, tryOwnIndex } from '../../../search/index.ts'
import { EVERYBODY, filterOf, type IndexFields, type IndexHit, type IndexPlace, type IndexStore, NO_END, type OwnPart, ownName, readBy, stillFits, StoreProblem } from '../../../search/stores/index.ts'
import { type Around, CompanyIndexLines, type CompanyIndexSettings, IndexAway, indexForms, type StoreName } from '../index.ts'
import { startRelay } from '../../../testing/relay.ts'
import type { Fill } from './owners.ts'
import { handbook, type Language, likenessAt, NASTY, type Part, question, TRIES, vectorAt } from './handbook.ts'

export interface OpenedStore {
  settings: Pick<CompanyIndexSettings, 'store' | 'sign_in'> & Partial<CompanyIndexSettings>
  secret: string | null
  /** Another secret of the same form, which is not right. */
  wrong?: string
  /** Puts the handbook there as its owner would have done, and says what its index is called. */
  fill(fill: Fill): Promise<{ index: string; fields: IndexFields }>
  /** How many requests have come. Null: the program does not say it. */
  requests?(): number
  close?(): Promise<void> | void
}

export interface AboutTests {
  store: StoreName
  /** It keeps the numbers of its vectors shortened by itself, so its likeness is only about right: by so much it can be another one. */
  about?: number
  /** For the name of the tests: made up, or the program itself. */
  what: string
  /** In which it is asked, where that is one in which somebody can write more than a value. */
  language?: Language
  /** What it cannot do. */
  without?: {
    words?: true
    /** It finds only words. */
    meaning?: true
    order?: 'days'
    empty?: true
    float16?: true
    lists?: true
    own?: true
    begins?: true
    /** It takes every key, as a program for tests does. */
    refusal?: true
    /** A part has only fields that lie beside each other. */
    nested?: true
    /** One field in another comes back, and nothing can be found by it. */
    nestedFilters?: true
    /** What the Runtime makes there comes with the first part. */
    make?: true
    /** Only the text, the title and the address of a part come back. By the other fields it only finds. */
    shown?: true
    /** One part by its id. */
    one?: true
    /** It has always some that are nearest, also when nothing fits. */
    nothing?: true
  }
  /** It takes only vectors with so many numbers. */
  most?: number
  /** `size`: how many numbers the vectors have, for a store that wants to know it before. */
  open(size: number): Promise<OpenedStore>
}

const WITHIN = 20_000
/** Of the vectors in the handbook. */
export const SIZE = 16
/** What a store that was given a wrong secret, or a wrong name, has to say. */
const failureOf = async (work: Promise<unknown>): Promise<unknown> => {
  try {
    await work
  } catch (error) {
    return error
  }
  throw new Error('It went well, and it had to fail.')
}

export function everyStore({ store, about = 0.005, what, language, without = {}, most: largest = Infinity, open }: AboutTests): void {
  describe(`${store}, ${what}`, () => {
    const parts = handbook(60, SIZE)
    let opened: OpenedStore
    let lines: CompanyIndexLines
    let place: IndexPlace
    let secret: string | null
    let index: string
    const around = (more: Partial<Around> = {}): Around => ({ areaId: 'support', connection: `index-${store}`, timeoutMs: WITHIN, ...more })
    const place_ = async (name: string, fields: IndexFields, also: string[] = []): Promise<IndexPlace> => ({ index: name, fields, also, look: await lines.with(store, around(), (one, line, signal) => one.look(line, name, signal)) })

    beforeAll(async () => {
      opened = await open(SIZE)
      secret = opened.secret
      lines = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'handbook', use: 'read', ...opened.settings } as CompanyIndexSettings, secret }) })
      const filled = await opened.fill({ name: 'handbook', parts, size: SIZE, element: 'float32' })
      index = filled.index
      place = await place_(index, filled.fields, ['label', 'year', 'price', 'open', 'region'])
    }, 90_000)
    afterAll(async () => {
      lines?.close()
      await opened?.close?.()
    })

    /** The nearest ones that fit. From a store without vectors: those that fit, in the order of the handbook, because a word of the question stands in each part. */
    const near = async (conditions: FixedCondition[] = [], groups: string[] | null = null, most = 10, from = place): Promise<IndexHit[]> => {
      const rights = groups && readBy(from.fields.rights!, groups, from.look)
      const own = filterOf(conditions, from.look)
      const filter = rights && own ? { all: [rights, own] } : (rights ?? own)
      if (without.meaning) {
        const all = await lines.with(store, around(), (one, line, signal) => one.byWords(line, from, { words: ['days'], most: 50, filter, signal }))
        return all.sort((a, b) => numbersOf([a])[0]! - numbersOf([b])[0]!).slice(0, most)
      }
      return lines.with(store, around(), (one, line, signal) => one.byMeaning(line, from, { vector: question(from.look.fields.find(({ name }) => name === from.fields.vector)!.size ?? SIZE), most, filter, signal }))
    }
    const numbersOf = (hits: readonly IndexHit[]): number[] => hits.map(({ values }) => parts.findIndex(({ text }) => text === values[place.fields.text]))
    const fitting = (fits: (part: Part, n: number) => boolean, most = 10): number[] => parts.flatMap((part, n) => (fits(part, n) ? [n] : [])).slice(0, most)
    const is = (field: string, is: FixedCondition['is'], values: string[], orEmpty = false): FixedCondition => ({ field, is, values, orEmpty })

    test('it says what is in it: how many parts, which fields, and what each of them can', async () => {
      const { look, fields } = place
      // one that does not say how many parts it has made knows how many documents came: one for each here
      expect(look.parts ?? look.documents).toBe(parts.length)
      const can = await lines.with(store, around(), (one) => Promise.resolve({ ...one.can(place), own: one.own !== undefined, files: one.ownFiles !== undefined }))
      expect([can.meaning, can.words !== null || can.question === true, can.write]).toEqual([!without.meaning, !without.words, !without.own || can.files])
      const vector = look.fields.find(({ name }) => name === fields.vector)
      if (without.meaning) expect(vector).toBeUndefined()
      else expect(vector).toMatchObject({ kind: 'vector', size: SIZE })
      const kinds = Object.fromEntries(look.fields.map(({ name, kind }) => [name, kind]))
      expect(kinds[fields.text]).toBe('text')
      expect(kinds.year).toBe('number')
      expect(['text', 'texts']).toContain(kinds.label!)
      expect(look.fields.length).toBeGreaterThan(5)
    })

    test('what a page says that it does by itself is so', async () => {
      const { does: { read, write }, writes } = indexForms().find((one) => one.store === store)!
      const can = await lines.with(store, around(), (one) => Promise.resolve({ ...one.can(place), own: one.own !== undefined, files: one.ownFiles !== undefined }))
      expect(read.words).toBe(can.words === 'found' ? 'here' : place.look.notes?.some(({ code }) => code === 'own_model') ? 'no' : 'there')
      expect(read.meaning === 'there').toBe(can.meaning || can.question === true)
      // the list asks each store itself with conditions and with rights
      expect([read.filter, read.rights]).toEqual(['there', 'there'])
      expect([writes, write?.rights]).toEqual([can.own || can.files, can.files ? 'here' : writes ? 'there' : undefined])
    })

    test('ten parts as they are, with every field that is wanted', async () => {
      const some = await lines.with(store, around(), (one, line, signal) => one.some(line, place, 10, signal))
      expect(some).toHaveLength(10)
      for (const hit of some) {
        const part = parts.find(({ text }) => text === hit.values[place.fields.text])!
        expect(hit.values[place.fields.title!]).toBe(part.title)
        expect(hit.values[place.fields.address!]).toBe(part.address)
        expect(JSON.stringify(hit.values)).not.toContain('"vector"')
        if (without.shown) {
          expect(Object.keys(hit.values).sort()).toEqual([place.fields.text, place.fields.title!, place.fields.address!].sort())
          continue
        }
        expect(Number(hit.values.year)).toBe(part.year)
        expect(new Date(String(hit.values[place.fields.date!])).toISOString().slice(0, 16)).toBe(part.changed.slice(0, 16))
      }
    })

    test('the nearest first, with the likeness that they really have', async () => {
      const hits = await near()
      expect(numbersOf(hits)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
      if (without.meaning) expect(hits.filter(({ likeness }) => likeness !== null && (likeness < 0 || likeness > 1))).toEqual([])
      else for (const [n, { likeness }] of hits.entries()) isRight(likeness, n)
      expect((await near([], null, 3)).length).toBe(3)
    })

    test('only what somebody may read, and a group whose name begins the same is another one', async () => {
      if (without.lists) return expect(numbersOf(await near([], ['legal']))).toEqual(fitting(({ groups }) => groups[0] === 'legal'))
      expect(numbersOf(await near([], ['legal']))).toEqual(fitting(({ groups }) => groups.includes('legal')))
      expect(numbersOf(await near([], ['everyone', 'finance']))).toEqual(fitting(({ groups }) => groups.includes('everyone') || groups.includes('finance')))
      expect(await near([], ['nobody', `') or true or ('`, '"] }', '*'])).toEqual([])
    })

    test('every condition means the same in every store', async () => {
      const all: Array<[string, FixedCondition[], (part: Part) => boolean]> = [
        ['a number', [is('year', 'equals', ['2023'])], ({ year }) => year === 2023],
        ['one of several', [is('year', 'one_of', ['2023', '2025'])], ({ year }) => year === 2023 || year === 2025],
        ['not a number', [is('year', 'not_equals', ['2020'])], ({ year }) => year !== 2020],
        ['larger', [is('price', 'more', ['20.5'])], ({ price }) => price > 20.5],
        ['at least and less', [is('price', 'at_least', ['20.5']), is('price', 'less', ['23.5'])], ({ price }) => price >= 20.5 && price < 23.5],
        ['at most', [is('year', 'at_most', ['2021'])], ({ year }) => year <= 2021],
        ['larger than a number between two others', [is('year', 'more', ['2024.5'])], ({ year }) => year > 2024],
        ['at most such a number', [is('year', 'at_most', ['2021.5'])], ({ year }) => year <= 2021],
        ['a whole number, or one that no part can have', [is('year', 'one_of', ['2020.5', '2022'])], ({ year }) => year === 2022],
        ['yes', [is('open', 'equals', ['true'])], ({ open }) => open],
        ['a text', [is('region', 'equals', ['north'])], ({ region }) => region === 'north'],
        ['two at once', [is('region', 'equals', ['north']), is('open', 'equals', ['false'])], ({ region, open }) => region === 'north' && !open],
      ]
      for (const [name, conditions, fits] of all) expect([name, numbersOf(await near(conditions))]).toEqual([name, fitting(fits)])
      // what comes back passes the second look, too, and with other conditions it does not
      const [first] = await near([is('year', 'equals', ['2023'])])
      expect(stillFits(first!.values, { rights: null, conditions: [is('year', 'equals', ['2023'])], look: place.look })).toBe(true)
      // of a field that never comes back, only the store knows
      expect(stillFits(first!.values, { rights: null, conditions: [is('year', 'equals', ['2024'])], look: place.look })).toBe(without.shown === true)
      expect(stillFits(first!.values, { rights: { field: place.fields.rights!, values: ['strangers'] }, conditions: [], look: place.look })).toBe(without.shown === true)
    })

    test('days, with the whole day in it', async () => {
      const day = place.fields.date!
      if (without.order) {
        const error = await failureOf((async () => near([is(day, 'at_least', ['2026-01-10'])]))())
        expect(error).toBeInstanceOf(StoreProblem)
        return expect((error as StoreProblem).code).toBe('cannot')
      }
      expect(numbersOf(await near([is(day, 'at_least', ['2026-01-10']), is(day, 'at_most', ['2026-01-12'])]))).toEqual(fitting(({ changed }) => ['10', '11', '12'].includes(changed.slice(8, 10))))
      expect(numbersOf(await near([is(day, 'less', ['2026-01-03'])]))).toEqual(fitting(({ changed }) => Number(changed.slice(8, 10)) < 3))
      expect(numbersOf(await near([is(day, 'more', ['2026-01-27'])]))).toEqual(fitting(({ changed }) => Number(changed.slice(8, 10)) > 27))
    })

    test('a field without a value', async () => {
      const conditions = [is('region', 'is_empty', [])]
      if (without.empty) {
        const error = await failureOf((async () => near(conditions))())
        expect(error).toBeInstanceOf(StoreProblem)
        return expect((error as StoreProblem).message).toContain('region')
      }
      expect(numbersOf(await near(conditions))).toEqual(fitting(({ region }) => region === undefined))
      expect(numbersOf(await near([is('region', 'is_not_empty', [])]))).toEqual(fitting(({ region }) => region !== undefined))
      expect(numbersOf(await near([is('region', 'equals', ['south'], true)]))).toEqual(fitting(({ region }) => region === undefined || region === 'south'))
    })

    test('a value with quotes, brackets and operators in it stays a value', async () => {
      for (const [n, label] of NASTY.entries()) expect([label, numbersOf(await near([is('label', 'equals', [label])]))]).toEqual([label, [n]])
      expect(numbersOf(await near([is('label', 'one_of', NASTY)], null, 30))).toEqual(NASTY.map((_, n) => n))
      const others = numbersOf(await near([is('label', 'not_equals', NASTY)], null, 50))
      expect(others.length).toBe(parts.length - NASTY.length)
      const begins = [is('label', 'begins_with', ['label 2'])]
      if (!without.begins) return expect(numbersOf(await near(begins))).toEqual(fitting(({ label }) => label.startsWith('label 2')))
      const error = await failureOf((async () => near(begins))())
      expect(error instanceof StoreProblem && error.code).toBe('cannot')
    })

    if (language) {
      test('forty tries to get out of a value: each stays one, finds nothing, and changes nothing', async () => {
        const own = await ownOf(lines, 8)
        await own(({ drop }) => drop()).catch(() => undefined)
        await own(({ make }) => make())
        const ours = parts.slice(0, 3).map(({ id }, n): OwnPart => ({ id, document: `document-${n}`, number: 0, vector: vectorAt(n, 8), since: 1, until: NO_END, readers: [EVERYBODY] }))
        await own(({ put }) => put(ours))
        const ask = <T>(work: (one: IndexStore<never>, line: never, signal: AbortSignal) => Promise<T>) => lines.with(store, around(), work as never) as Promise<T>
        expect(TRIES[language]).toHaveLength(40)
        for (const tried of TRIES[language]) {
          const found = await Promise.all([
            near([is('label', 'equals', [tried])]), near([is('label', 'one_of', [tried, 'nothing'])]), near([], [tried]), near([is('label', 'begins_with', [tried])]),
            ask((one, line, signal) => one.byWords(line, place, { words: [`xylophone${tried}`], most: 5, filter: filterOf([is('label', 'equals', [tried])], place.look), signal })),
            ask((one, line, signal) => one.one(line, place, tried, signal)).then((one) => (one ? [one] : [])),
            own((it) => it.near({ version: 1, readers: [tried], documents: [tried] })),
          ])
          expect([tried, found.flat()]).toEqual([tried, []])
          // a name is one, too: there is no index and no field that is called so
          expect([tried, await failureOf(ask((one, line, signal) => one.look(line, tried, signal))).then((error) => error instanceof StoreProblem && error.code)]).toEqual([tried, 'no_index'])
          // ours are UUIDs, and a store may refuse another one
          await own(({ remove }) => remove([tried])).catch(() => undefined)
        }
        expect((await own((it) => it.near({ version: 1, readers: [], most: 9 }))).map(({ document }) => document)).toEqual(['document-0', 'document-1', 'document-2'])
        // and as a reader, a document and a text it is kept as it is
        await own(({ put }) => put([{ ...ours[0]!, document: TRIES[language][1]!, readers: [...TRIES[language]] }]))
        for (const tried of TRIES[language]) expect((await own((it) => it.near({ version: 1, readers: [tried], most: 1 }))).map(({ document }) => document)).toEqual([TRIES[language][1]!])
        await own(({ drop }) => drop())
        expect((await place_(index, place.fields)).look.parts).toBe(parts.length)
      }, 120_000)
    }

    if (!without.nested) {
      test('fields that lie in another one: named with a point, they are found, compared and given back like the others', async () => {
        const filled = await opened.fill({ name: 'nested', parts, size: SIZE, element: 'float32', isNested: true })
        const inside = await place_(filled.index, filled.fields, ['metadata.label', 'metadata.year', 'metadata.region', 'metadata.open', 'metadata.price'])
        expect(inside.look.fields.map(({ name }) => name)).toEqual(expect.arrayContaining(['text', 'metadata.title', 'metadata.label', 'metadata.year', 'metadata.groups', filled.fields.vector!]))
        const [first] = await near([], null, 1, inside)
        expect(first!.values).toMatchObject({ text: parts[0]!.text, 'metadata.title': parts[0]!.title, 'metadata.address': parts[0]!.address, 'metadata.year': parts[0]!.year })
        const [some] = await lines.with(store, around(), (one, line, signal) => one.some(line, inside, 1, signal))
        expect(some!.values['metadata.title']).toBe(parts.find(({ text }) => text === some!.values.text)!.title)
        const all: Array<[string, FixedCondition[], string[] | null, (part: Part) => boolean]> = [
          ['a group', [], ['legal', 'everyone'], ({ groups }) => groups.includes('legal') || groups.includes('everyone')],
          ['a number', [is('metadata.year', 'one_of', ['2021', '2022.5', '2023'])], null, ({ year }) => year === 2021 || year === 2023],
          ['larger', [is('metadata.price', 'more', ['20.5'])], null, ({ price }) => price > 20.5],
          ['yes', [is('metadata.open', 'equals', ['true'])], ['finance'], ({ open: isOpen, groups }) => isOpen && groups.includes('finance')],
          ['not', [is('metadata.region', 'not_equals', ['north'])], null, ({ region }) => region === 'south'],
          ...NASTY.map((label): [string, FixedCondition[], null, (part: Part) => boolean] => [label, [is('metadata.label', 'equals', [label])], null, (part) => part.label === label]),
        ]
        if (without.nestedFilters) {
          const error = await failureOf((async () => near(all[1]![1], null, 10, inside))())
          return expect(error instanceof StoreProblem && error.code).toBe('cannot')
        }
        for (const [name, conditions, groups, fits] of all) expect([name, numbersOf(await near(conditions, groups, 10, inside))]).toEqual([name, fitting(fits)])
        if (!without.empty) expect(numbersOf(await near([is('metadata.region', 'is_empty', [])], null, 10, inside))).toEqual(fitting(({ region }) => region === undefined))
        if (!without.order) expect(numbersOf(await near([is('metadata.changed', 'at_least', ['2026-01-10']), is('metadata.changed', 'at_most', ['2026-01-12'])], null, 10, inside))).toEqual(fitting(({ changed }) => ['10', '11', '12'].includes(changed.slice(8, 10))))
      }, 60_000)
    }

    test('words', async () => {
      const ask = (words: string[], conditions: FixedCondition[] = []) => lines.with(store, around(), (one, line, signal) => one.byWords(line, place, { words, most: 20, filter: filterOf(conditions, place.look), signal }))
      if (without.words) return expect(place.look.fields.some(({ words }) => words)).toBe(false)
      // the others come behind them, where there are always some
      const only = (all: number[], count: number): number[] => (without.nothing ? all.slice(0, count) : all)
      expect(only(numbersOf(await ask(['marzipan'])), 1)).toEqual([7])
      const refunds = only(numbersOf(await ask(['refunds', 'marzipan'])), 11)
      expect(refunds.toSorted((a, b) => a - b)).toEqual(expect.arrayContaining([0, 6, 7, 12]))
      expect(refunds).not.toContain(1)
      const early = fitting((part, n) => n % 6 === 0 && part.year === 2020)
      expect(only(numbersOf(await ask(['refunds'], [is('year', 'equals', ['2020'])])), early.length).toSorted((a, b) => a - b)).toEqual(early)
      expect((await ask(['xylophone'])).length).toBe(without.nothing ? 20 : 0)
    })

    test('one part by its id, and none when it is not there', async () => {
      const [first] = await near()
      const one = (id: string) => lines.with(store, around(), (it, line, signal) => it.one(line, place, id, signal))
      if (without.one) {
        const error = await failureOf(one(first!.id))
        return expect(error instanceof StoreProblem && error.code).toBe('cannot')
      }
      expect((await one(first!.id))?.values[place.fields.text]).toBe(parts[0]!.text)
      // a link can hold anything where the id stands, also what no part of this store could be called
      for (const id of ['00000000-0000-4000-8000-999999999999', '7', '-1', '99999999999999999999', 'refunds.md#2', "x' or 1=1 --", '../../other', '{"$ne": null}', '"', 'ü 漢字', 'a'.repeat(600)]) expect([id, await one(id)]).toEqual([id, null])
    })

    test('an index that is not there, and a wrong secret, each with a sentence', async () => {
      const gone = await failureOf(place_('Nothing_here', place.fields))
      expect(gone).toBeInstanceOf(StoreProblem)
      expect((gone as StoreProblem).code).toBe('no_index')
      if (opened.secret === null || without.refusal) return
      const right = secret
      secret = opened.wrong ?? 'surely-wrong'
      const refused = await failureOf(near())
      secret = right
      expect(refused).toBeInstanceOf(IndexAway)
      expect((refused as IndexAway).code).toBe('sign_in_needed')
      expect((refused as IndexAway).message).not.toContain('surely-wrong')
      expect(await near()).toHaveLength(10)
    })

    test('nothing is written into the index of a company: it is refused before a request goes out', async () => {
      const before = opened.requests?.()
      for (const work of (['make', 'put', 'remove', 'drop'] as const).filter((one) => one !== 'make' || !without.make)) {
        const error = await failureOf(lines.with(store, around(), async (one, line, signal) => {
          if (!one.own) throw new StoreProblem('read_only', 'It has none.')
          if (work === 'make') return one.own.make(line, 'nexgile_x', SIZE, signal)
          if (work === 'put') return one.own.put(line, index, [{ id: parts[0]!.id, document: 'x', number: 0, vector: vectorAt(0, SIZE), since: 1, until: 2, readers: ['*'] }], signal)
          return work === 'remove' ? one.own.remove(line, index, [parts[0]!.id], signal) : one.own.drop(line, index, signal)
        }))
        // to make an index, some ask first whether it is there, and that is no change
        expect([work, error instanceof StoreProblem && error.code]).toEqual([work, 'read_only'])
      }
      if (before !== undefined && !without.own) expect(opened.requests!() - before).toBeLessThanOrEqual(3)
      expect(numbersOf(await near())[0]).toBe(0)
    })

    /** Another one of the same store, for vectors of another size. */
    test('the line is cut: nobody notices one that was cut while it lay there, and one that is cut before the answer says that this passes', async () => {
      const { url, host, port } = opened.settings
      const there = url === undefined ? { host: host!, port: port! } : { host: new URL(url).hostname, port: Number(new URL(url).port) }
      const relay = await startRelay(there)
      const by = url === undefined ? { port: relay.port } : { url: url.replace(`:${there.port}`, `:${relay.port}`) }
      const own = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'handbook', use: 'read', ...opened.settings, ...by } as CompanyIndexSettings, secret: opened.secret }) })
      const look = (timeoutMs = WITHIN) => own.with(store, around({ timeoutMs }), (one, line, signal) => one.look(line, index, signal))
      try {
        for (let time = 0; time < 3; time++) {
          expect((await look()).fields.length).toBeGreaterThan(5)
          relay.cut()
          await Bun.sleep(20)
        }
        await look()
        const hasHeard = relay.silent()
        const asked = failureOf(look(1_000))
        await hasHeard
        relay.cut()
        const failure = (await asked) as IndexAway
        expect(failure).toBeInstanceOf(IndexAway)
        expect([failure.mayPass, /undefined|closed state|\bE[A-Z]{4,}\b/.test(failure.message)]).toEqual([true, false])
        relay.again()
        relay.cut()
        expect((await look()).parts).toBe((await lines.with(store, around(), (one, line, signal) => one.look(line, index, signal))).parts)
      } finally {
        own.close()
        await relay.close()
      }
    }, 60_000)

    const anew = async <T>(size: number, work: (other: { opened: OpenedStore; lines: CompanyIndexLines }) => Promise<T>): Promise<T> => {
      const other = await open(size)
      const own = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'handbook', use: 'read', ...other.settings } as CompanyIndexSettings, secret: other.secret }) })
      try {
        return await work({ opened: other, lines: own })
      } finally {
        own.close()
        await other.close?.()
      }
    }
    type Own = { make(hasBegun?: boolean): Promise<string>; put(parts: OwnPart[]): Promise<void>; remove(ids: string[]): Promise<void>; drop(): Promise<void>; near(asked: { version: number; readers: string[] | null; documents?: string[]; most?: number }): Promise<Array<{ document: string; number: number; likeness: number }>> }
    /** All that is done with an index of our own, under a name that the Runtime makes. */
    const ownOf = async (by: CompanyIndexLines, size: number) => {
      const write = around({ mayWrite: true })
      const name = await by.with(store, write, (one) => Promise.resolve(ownName(one.own!, { area: 'support', base: 'company-handbook', chance: `a1b2c3d4${size}`.slice(-8) })))
      return <T>(work: (it: Own) => Promise<T>): Promise<T> => by.with(store, write, (one, line, signal) => work({
        make: (hasBegun) => one.own!.make(line, name, size, signal, hasBegun),
        put: (some) => one.own!.put(line, name, some, signal),
        remove: (ids) => one.own!.remove(line, name, ids, signal),
        drop: () => one.own!.drop(line, name, signal),
        near: ({ version, readers, documents = null, most = 5 }) => one.own!.near(line, name, { vector: question(size), most, version, readers, documents, signal }),
      }))
    }
    /** Some stores take a moment until a search finds what was written. */
    const until = async <T>(look: () => Promise<T>, isRight: (value: T) => boolean): Promise<T> => {
      for (let tries = 0; ; tries++) {
        let value: T | undefined
        try {
          value = await look()
        } catch (error) {
          if (tries > 60) throw error
        }
        if (value !== undefined && (isRight(value) || tries > 60)) return value
        await Bun.sleep(500)
      }
    }
    /** The store has a limit, so no index of a company is larger, and one of ours is refused with a sentence. */
    const tooLarge = async (size: number): Promise<void> => {
      if (without.own) return
      const error = await failureOf((await ownOf(lines, size))(({ make }) => make()))
      expect([size, error instanceof StoreProblem && error.code]).toEqual([size, 'cannot'])
      expect((error as StoreProblem).message).toContain(String(largest))
    }
    const isRight = (likeness: number | null, n: number): void => expect(Math.abs(likeness! - likenessAt(n))).toBeLessThan(about)

    if (!without.meaning) {
      for (const [size, element] of [[384, 'float32'], [1_536, 'float16'], [3_072, 'float16']] as const) {
        test(`vectors with ${size.toLocaleString('en')} numbers, ${element === 'float16' ? 'kept in half the room where the store can do that, ' : ''}of the company and of our own`, () => size > largest ? tooLarge(size) : anew(size, async ({ opened: other, lines: own }) => {
          const some = handbook(40, size)
          const filled = await other.fill({ name: `large${size}`, parts: some, size, element })
          const look = await own.with(store, around(), (one, line, signal) => one.look(line, filled.index, signal))
          expect(look.fields.find(({ name }) => name === filled.fields.vector)).toMatchObject({ kind: 'vector', size })
          const hits = await own.with(store, around(), (one, line, signal) => one.byMeaning(line, { index: filled.index, fields: filled.fields, look, also: [] }, { vector: question(size), most: 5, filter: filterOf([is('open', 'equals', ['false'])], look), signal }))
          const wanted = [1, 2, 4, 5, 7]
          expect(hits.map(({ values }) => some.findIndex(({ text }) => text === values[filled.fields.text]))).toEqual(wanted)
          for (const [at, { likeness }] of hits.entries()) isRight(likeness, wanted[at]!)
          if (without.own) return
          const ours = await ownOf(own, size)
          await ours(({ drop }) => drop()).catch(() => undefined)
          await ours(({ make }) => make())
          const written = some.map(({ id, vector }, n): OwnPart => ({ id, vector, document: `document-${n}`, number: 0, since: 1, until: NO_END, readers: [EVERYBODY] }))
          for (let at = 0; at < written.length; at += 15) await ours(({ put }) => put(written.slice(at, at + 15)))
          const found = await until(() => ours(({ near: ask }) => ask({ version: 1, readers: [], most: 40 })), (all) => all.length === 40)
          expect(found.map(({ document }) => document)).toEqual(written.map(({ document }) => document))
          for (const [n, { likeness }] of found.entries()) isRight(likeness, n)
          await ours(({ drop }) => drop())
        }), 90_000)
      }

      test('three parts of 3,000 fit, and they lie far away: all three are found', () => anew(64, async ({ opened: other, lines: own }) => {
        const many = handbook(3_000, 64)
        const { index: name, fields } = await other.fill({ name: 'many', parts: many, size: 64, element: 'float32' })
        const look = await own.with(store, around(), (one, line, signal) => one.look(line, name, signal))
        expect(look.parts).toBe(3_000)
        const three = [1_777, 2_501, 2_888].toSorted((a, b) => likenessAt(b) - likenessAt(a))
        const ask = (conditions: FixedCondition[]) => own.with(store, around(), (one, line, signal) => one.byMeaning(line, { index: name, fields, look, also: ['label'] }, { vector: question(64), most: 10, filter: filterOf(conditions, look), signal }))
        const found = (await ask([is('label', 'one_of', three.map((n) => `label ${n}`))])).map(({ values }) => values.label)
        // shortened vectors as unlike each other as these are not in their order
        expect(about > 0.005 ? new Set(found) : found).toEqual(about > 0.005 ? new Set(three.map((n) => `label ${n}`)) : three.map((n) => `label ${n}`))
        expect(await ask([is('label', 'equals', ['label 9999'])])).toEqual([])
      }), 90_000)
    }

    if (!without.own) {
      test('an index of our own: made once, written twice as once, and searched by version, reader and document', async () => {
        const own = await ownOf(lines, SIZE)
        await own(({ drop }) => drop()).catch(() => undefined)
        expect(await own(({ make }) => make())).toBe('made')
        const written = parts.slice(0, 12).map(({ id }, n): OwnPart => ({ id, document: `document-${Math.floor(n / 3)}`, number: n % 3, vector: vectorAt(n, SIZE), since: n < 9 ? 1 : 3, until: n < 3 ? 2 : 2_147_483_647, readers: n % 3 === 0 ? ['*'] : [`person:o'neil "x"`, 'role:finance'] }))
        await own(({ put }) => put(written))
        await own(({ put }) => put(written))
        const named = (hits: Array<{ document: string; number: number }>): string[] => hits.map(({ document, number }) => `${document}#${number}`)
        // the first version has the first three documents, the second one has not the first of them, and from the third on there is a new one
        const first = await until(() => own((it) => it.near({ version: 1, readers: null, most: 20 })), (hits) => hits.length === 9)
        expect(named(first)).toEqual(['document-0#0', 'document-0#1', 'document-0#2', 'document-1#0', 'document-1#1', 'document-1#2', 'document-2#0', 'document-2#1', 'document-2#2'])
        for (const [n, { likeness }] of first.entries()) isRight(likeness, n)
        expect(named(await own((it) => it.near({ version: 2, readers: null })))).toEqual(['document-1#0', 'document-1#1', 'document-1#2', 'document-2#0', 'document-2#1'])
        expect(named(await own((it) => it.near({ version: 3, readers: [], most: 9 })))).toEqual(['document-1#0', 'document-2#0', 'document-3#0'])
        expect(named(await own((it) => it.near({ version: 3, readers: [`person:o'neil "x"`], most: 9 })))).toHaveLength(9)
        expect(named(await own((it) => it.near({ version: 3, readers: null, documents: ['document-3', `x' or true`] })))).toEqual(['document-3#0', 'document-3#1', 'document-3#2'])
        expect(await own(({ make }) => make())).toBe('there')
        expect(await own(({ make }) => make(true))).toBe('there')
        // the readers of a document change, and its parts are the same ones
        await own(({ put }) => put([{ ...written[9]!, readers: ['role:finance'] }]))
        expect(named(await until(() => own((it) => it.near({ version: 3, readers: [], most: 9 })), (hits) => hits.length === 2))).toEqual(['document-1#0', 'document-2#0'])
        await own(({ remove }) => remove(written.slice(3, 6).map(({ id }) => id)))
        await own(({ remove }) => remove(written.slice(3, 6).map(({ id }) => id)))
        expect(named(await until(() => own((it) => it.near({ version: 3, readers: [], most: 9 })), (hits) => hits.length === 1))).toEqual(['document-2#0'])
        await own(({ drop }) => drop())
        await own(({ drop }) => drop())
        if (without.make) return
        // somebody has taken it away over there: what comes next is not written into the empty air, because the parts of before would be missing without a word
        const late = await failureOf(own(({ put }) => put(written.slice(9))))
        expect([late instanceof StoreProblem, (late as StoreProblem).code]).toEqual([true, 'no_index'])
        expect(((await failureOf(own((it) => it.near({ version: 3, readers: null })))) as StoreProblem).code).toBe('no_index')
        expect(await own(({ make }) => make(true))).toBe('made')
        expect(await own((it) => it.near({ version: 3, readers: null }))).toEqual([])
        await own(({ drop }) => drop())
      }, 90_000)

      test('the test before a base may keep its vectors there says that all of it works, and leaves nothing', async () => {
        const run = ({ timeoutMs, mayWrite }: { timeoutMs: number; signal?: AbortSignal; mayWrite?: true }, work: OwnWork<unknown>) => lines.with(store, { ...around(mayWrite ? { mayWrite } : {}), timeoutMs }, (one, line, signal) => work(one.own!, line, signal)) as Promise<never>
        const place = { title: 'The store', texts: false, names: await lines.with(store, around(), (one) => Promise.resolve(one.own!.names)), run }
        const tried = await tryOwnIndex(place, { area: 'support', size: SIZE, model: 'made-up', clock: systemClock, signal: AbortSignal.timeout(80_000) })
        expect(tried.name).toMatch(/^nexgile[-_]?support[-_]?test[-_]?[a-z0-9]+$/i)
        expect(tried.ms).toBeGreaterThanOrEqual(tried.foundAfterMs!)
        const left = await lines.with(store, around(), (one, line, signal) => one.look(line, tried.name, signal)).catch((error: unknown) => error)
        if (!without.make) expect((left as StoreProblem).code).toBe('no_index')
      }, 90_000)
    }
  })
}
