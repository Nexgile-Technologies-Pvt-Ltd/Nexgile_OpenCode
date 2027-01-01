/** A piece of the id of a run is no house number (found on #2494: one start by hand of a hundred was refused). */
import { afterAll, describe, expect, test } from 'bun:test'
import { CONTENT_SHAPES, type ContentShape } from '../../../contracts/content.ts'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues, processMeaningFinder } from '../../index.ts'
import { findInText } from '../../find.ts'
import { outsideCodes } from '../codes.ts'

const ID = '01a2d0a2-b73e-7316-b662-767573fbe22c'
/** What is left of the finds `«…»` in a text. */
function left(marked: string): string[] {
  const found: Array<{ start: number; end: number }> = []
  const text = marked.replace(/«([^»]*)»/g, (_, words: string, at: number) => {
    const start = at - found.length * 2
    found.push({ start, end: start + words.length })
    return words
  })
  return outsideCodes(text, found).map(({ start, end }) => text.slice(start, end))
}

describe('what a small model finds', () => {
  test('in the middle of an id, a commit or a digest is nothing', () => {
    expect(left('01a2d0a2-b73e-7316-b662-767573fbe«22c»')).toEqual([])
    expect(left('The run «01a2d0a2»-b73e-«7316-b662»-767573fbe22c has failed.')).toEqual([])
    expect(left(`The run 01A2D0A2-B73E-7316-«B662»-767573FBE22C has failed.`)).toEqual([])
    expect(left('01a2d0a2b73e7316b662767573fbe«22c»')).toEqual([])
    expect(left('Fixed with 9bd98«23fcb», see run_01a2d0a2-b73e-7316-b662-767573fbe«22c».')).toEqual([])
    expect(left(`«${ID}»`)).toEqual([])
  })

  test('beside one stays, without the piece of it', () => {
    expect(left('«Petra Klein 01a2d0a2»-b73e-7316-b662-767573fbe22c')).toEqual(['Petra Klein'])
    expect(left('01a2d0a2-b73e-7316-b662-767573fbe«22c, Musterweg 3, 12345 Kleinstadt»')).toEqual(['Musterweg 3, 12345 Kleinstadt'])
    expect(left('01a2d0a2b73«e, Petra Klein, 9bd98»23fcb')).toEqual(['Petra Klein'])
    expect(left(`«Petra Klein» ${ID} «Anna Weber»`)).toEqual(['Petra Klein', 'Anna Weber'])
    expect(left(`«Petra Klein ${ID} Musterweg 3»`)).toEqual([`Petra Klein ${ID} Musterweg 3`])
    expect(left('01a2d0a2b73«e - 9bd98»23fcb')).toEqual([])
  })

  test('as a whole one stays where a word says whose it is', () => {
    expect(left(`user: «${ID}»`)).toEqual([ID])
    expect(left(`{"username":"«${ID}»"}`)).toEqual([ID])
    expect(left(`run: «${ID}»`)).toEqual([])
  })

  test('in anything else that has digits and letters stays', () => {
    for (const text of ['Musterweg «22c»', '«12a» 34b', '«ada1985»', 'petra«85»', '10115«Berlin»030', '01ARZ3NDEKTSV4RRFFQ69G5«FAV»', 'face«book»', '«Abe» 2b3', `«Ada»${ID}`, '9bD98«23fcb»', '4500012«345»', `${ID}«x»`]) expect(left(text)).toHaveLength(1)
  })
})

test('a long text with many of them takes time in proportion to its length', () => {
  const took = (many: number) => {
    const line = `Petra Klein ${ID} 9bd9823fcb\n`
    const text = line.repeat(many) + 'a1'.repeat(many * 20) + '1'.repeat(many * 20) + ID.slice(0, 35).repeat(many)
    const found = Array.from({ length: many }, (_, i) => [{ start: i * line.length, end: i * line.length + 11 }, { start: i * line.length + 45, end: i * line.length + 52 }]).flat()
    const began = performance.now()
    expect(outsideCodes(text, found)).toHaveLength(many)
    return performance.now() - began
  }
  took(1000)
  // eight times the length: 64 times the time, if each find were held against each code
  const [short, long] = [1, 2, 3].map(() => [took(2500), took(20_000)]).reduce((best, one) => [Math.min(best[0]!, one[0]!), Math.min(best[1]!, one[1]!)])
  expect(long! / Math.max(short!, 1)).toBeLessThan(32)
})

// in Chile a RUN is the number of a person
test('the first part of an id has the check digit of an identity card by chance, and is none', () => {
  const cards = (text: string) => findInText(text, new Set<ContentShape>(['national_id'])).map(({ start, end }) => text.slice(start, end))
  expect(cards('The run 25441850-d525-476e-9db6-438b414a57d3 has failed.')).toEqual([])
  expect(cards('RUN 25441850')).toEqual(['25441850'])
})

describe('with the small models', () => {
  const meanings = processMeaningFinder()
  afterAll(() => meanings.close())
  const all = Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, 'hide' as const])) as Record<(typeof CONTENT_SHAPES)[number], 'hide'>
  const checks = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => ({ ...DEFAULT_CONTENT_POLICY, places: { input: all, from_outside: all, to_model: all, to_system: all } }), meanings })
  const check = async (value: string[]) => (await checks.check({ areaId: 'a', caseId: 'c', place: 'input', value })).value as string[]

  test('3,000 ids come through as they are, alone and in a sentence, in an area that hides everything', async () => {
    // The same ones at each run. Before, this was 47 of the first 1,500
    const hex = (i: number) => new Bun.CryptoHasher('sha256').update(`id ${i}`).digest('hex')
    const uuid = (i: number) => hex(i).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5')
    const ids = Array.from({ length: 1500 }, (_, i) => uuid(i))
    const texts = [...ids, ...ids.map((id) => `The run ${id} has failed.`), ...ids.slice(0, 300).map((_, i) => `sha256:${hex(i)}`)]
    expect((await check(texts)).filter((text, i) => text !== texts[i])).toEqual([])
  }, 30_000)

  test('what stands around one is hidden as before', async () => {
    const [text] = await check([`Anna Weber, Musterweg 22c, 12345 Kleinstadt, asks about the run ${ID}.`])
    expect(text).not.toMatch(/Anna|Weber|Musterweg|22c,|Kleinstadt/)
    expect(text).toContain(ID)
  })
})
