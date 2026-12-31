import { afterAll, describe, expect, test } from 'bun:test'
import { processMeaningFinder } from '../../content-checks/index.ts'
import type { Json } from '../../contracts/index.ts'
import { type DatesOfCase, moveTogether } from '../dates.ts'
import { strictFinder } from '../finder.ts'
import { madeUp } from '../marks.ts'
import { CaseReplacer, type ReplacerState, replaceTogether } from '../replace.ts'
import { SharedValues } from '../shared.ts'
import { caseNumber, stillThere } from './cases.ts'

const meanings = processMeaningFinder()
afterAll(() => meanings.close())
const find = strictFinder({ own: [], readable: [] }, meanings)

const together = (count: number, shared = new SharedValues(), states: ReplacerState[] = []) => Array.from({ length: count }, (_, at) => new CaseReplacer({ ...(states[at] ?? { days: -364, order: 'day_first', near: { y: 2026, m: 11, d: 3 } }), find, isInPackage: () => false, shared }))
async function replacedAll<T extends Json>(values: readonly T[]): Promise<{ out: T[]; states: ReplacerState[] }> {
  const replacers = together(values.length)
  const looked = await Promise.all(values.map((value, at) => replacers[at]!.look(value)))
  const marked = await replaceTogether(replacers.map((replacer, at) => ({ replacer, looked: looked[at]! })))
  return { out: marked.map((value, at) => madeUp(value, replacers[at]!.pieces) as T), states: replacers.map(({ state }) => state) }
}

describe('the cases of one set', () => {
  test('the same person, order, phone and address has the same made-up one in every case, and another one has another', async () => {
    const { out } = await replacedAll([
      { from: 'Petra Müllerschön <petra.muellerschoen@mailhaus.test>', order_id: 'KD-448211', text: 'Meine Nummer ist +49 171 5550417, Lindenstraße 14, 24103 Kiel. Petra Müllerschön' },
      { from: 'Uwe Haferkamp <uwe@nordlicht-privat.test>', order_id: 'KD-448212', text: 'Ich schreibe für Frau Müllerschön. Telefon: 0171/555-0417. Uwe Haferkamp' },
      { from: 'Müllerschön, Petra', order_id: 'KD-448211', text: 'Noch einmal zu KD-448211, Lindenstraße 14, 24103 Kiel. Grüße, Petra Müllerschön' },
    ])
    const [given, family] = /^(\p{Lu}\p{Ll}+) (\p{Lu}\p{Ll}+) </u.exec(out[0]!.from)!.slice(1) as [string, string]
    expect(out[0]!.from).toBe(`${given} ${family} <${given.toLowerCase()}.${family.toLowerCase()}@example.test>`)
    expect(out[2]!.from).toBe(`${family}, ${given}`)
    expect(out[1]!.text).toContain(`für Frau ${family}`)
    expect(out[1]!.from).toMatch(/^\p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+ <\p{Ll}+@example-2\.test>$/u)
    for (const name of [given, family]) expect(out[1]!.from).not.toContain(name)
    expect(out[2]!.order_id).toBe(out[0]!.order_id)
    expect(out[1]!.order_id).not.toBe(out[0]!.order_id)
    const digits = (text: string) => text.replace(/\D/g, '')
    expect(digits(/0\d+\/[\d-]+/.exec(out[1]!.text)![0]).slice(1)).toBe(digits(/\+49 [\d ]+/.exec(out[0]!.text)![0]).slice(2))
    const place = /ist .+?, (.+)\. \p{Lu}\p{Ll}+ \p{Lu}/u.exec(out[0]!.text)![1]!
    expect(out[2]!.text).toContain(place)
    expect(JSON.stringify(out)).not.toMatch(/Müllerschön|Haferkamp|Petra|Uwe|448211|Linden|Kiel|24103/i)
  })

  test('a name that says in one case who is meant says it in all of them', async () => {
    const { out } = await replacedAll([{ text: 'Es schreibt Haferkamp wegen der Lampe.', customer_name: 'Haferkamp' }, { text: 'Es schreibt Uwe Haferkamp wegen der Lampe.', customer_name: 'Uwe Haferkamp' }])
    // alone the first one would be a given name
    expect(out.map(({ customer_name: name }) => name)).toEqual(['Muster', 'Ada Muster'])
  })

  test('numbers keep their order over all cases, and the clerk sees in which case the later letter came', async () => {
    const { out } = await replacedAll<{ letter_id: number; after?: { letter_id: number } }>([{ letter_id: 90_417 }, { letter_id: 90_102 }, { letter_id: 90_950, after: { letter_id: 90_417 } }])
    expect(out.map(({ letter_id: id }) => id)).toEqual([10_002, 10_001, 10_003])
    expect(out[2]!.after).toEqual({ letter_id: 10_002 })
  })

  test('a number that only a letter names is found by how those of the other cases look', async () => {
    const { out } = await replacedAll<{ letter: string; invoice_id?: string }>([{ letter: 'The lamp of inv-1012 is broken.' }, { letter: 'Broken.', invoice_id: 'inv-1003' }, { letter: 'I ask for inv-1012 again', invoice_id: 'inv-1012' }])
    expect(JSON.stringify(out)).not.toMatch(/inv-10(?:12|03)/)
    expect(out[0]!.letter).toBe(`The lamp of ${out[2]!.invoice_id} is broken.`)
  })

  test('no made-up value of one case is a real one of another', async () => {
    const { out } = await replacedAll([{ customer_name: 'Petra Haferkamp', invoice_number: 'INV-7123' }, { customer_name: 'Ada Muster', invoice_number: 'INV-1001' }, { customer_name: 'Ben Beispiel', invoice_number: 'INV-1002' }])
    const real = new Set(['Petra', 'Haferkamp', 'Ada', 'Muster', 'Ben', 'Beispiel', 'INV-7123', 'INV-1001', 'INV-1002'])
    for (const { customer_name: name, invoice_number: number } of out) for (const one of [...name.split(' '), number]) expect([one, real.has(one)]).toEqual([one, false])
    expect(new Set(out.map(({ customer_name: name }) => name)).size).toBe(3)
  })

  test('each case keeps only what stands in it: nothing of one case lies with another', async () => {
    const { states } = await replacedAll([{ text: 'Petra Haferkamp, KD-448211, Lindenstraße 14, 24103 Kiel, 0171 5550417' }, { text: 'Uwe Rautenberg, KD-993310, Ahornweg 7, 99084 Erfurt, 0160 7770123' }])
    expect(JSON.stringify(states[1])).not.toMatch(/petra|haferkamp|448211|linden|kiel|24103|5550417/i)
    expect(JSON.stringify(states[0])).not.toMatch(/uwe|rautenberg|993310|ahorn|erfurt|99084|7770123/i)
  })

  test('something that a person replaces later has one value in all cases too, also after the program was started again', async () => {
    const texts = ['Ask Zumthor about it, or Petra Haferkamp.', 'Zumthor knows.', 'Nobody else knows it.']
    const before = await replacedAll(texts.map((text) => ({ text })))
    const states = JSON.parse(JSON.stringify(before.states)) as ReplacerState[]
    const replacers = together(texts.length, new SharedValues(states), states)
    // as a person sees it, with whatever the first look had found
    const by = replacers.map((replacer, at) => replacer.byHand({ text: texts[at]! }, 'Zumthor'))
    const out = by.map(({ value }, at) => (madeUp(value, replacers[at]!.pieces) as { text: string }).text)
    const made = /^Ask (\p{L}+) about/u.exec(out[0]!)![1]!
    expect(made).not.toBe('Zumthor')
    expect(out[1]).toBe(`${made} knows.`)
    expect(by.map(({ isThere }) => isThere)).toEqual([true, true, false])
    expect(out[0]).not.toContain('Haferkamp')
    expect(made).not.toBe('Muster')
  })

  test('forty cases with twelve kinds of personal data: nothing real is left in any of them, not of its own and not of another one', async () => {
    const cases = Array.from({ length: 40 }, (_, seed) => caseNumber(seed))
    const { out } = await replacedAll(cases.map(({ value }) => value))
    expect(out.flatMap((value, at) => stillThere(value, cases[at]!.real))).toEqual([])
  }, 60_000)
})

describe('the dates of a set', () => {
  const day = (text: string): number => Math.round(Date.parse(text) / 86_400_000)
  const of = (at: string, fixed: string[] = []): DatesOfCase => ({ days: [day(at)], moments: [new Date(`${at}T09:00:00Z`)], timeZone: 'Europe/Berlin', fixed: fixed.map(day) })

  test('all cases move by the same days', () => {
    for (let n = 0; n < 40; n++) {
      const moved = moveTogether([of('2026-12-01'), of('2026-12-14'), of('2027-01-09')], () => n / 40)
      expect(new Set(moved).size).toBe(1)
      expect(Math.abs(moved[0]!) % 7).toBe(0)
      expect(moved[0]).not.toBe(0)
    }
  })
  test('one that has no room there moves by itself, and one that has none at all stays', () => {
    const many = Array.from({ length: 30 }, (_, at) => of(`2026-11-${String(at + 1).padStart(2, '0')}`))
    const moved = moveTogether([...many, of('2026-12-01', ['2026-11-20', '2026-12-31']), of('2026-12-01', ['2026-11-30', '2026-12-03'])], () => 0.4)
    expect(new Set(moved.slice(0, 30)).size).toBe(1)
    expect(Math.abs(moved[30]!)).toBeLessThan(30)
    expect(moved[31]).toBeNull()
  })
  test('nine in the morning stays nine in the morning in each of them', () => {
    const offset = (at: number) => new Intl.DateTimeFormat('en', { timeZone: 'Europe/Berlin', timeZoneName: 'longOffset' }).formatToParts(at).at(-1)!.value
    const days = ['2026-03-27', '2026-03-28', '2026-03-29', '2026-03-30', '2026-10-24', '2026-10-25', '2026-07-01']
    for (const [at, shift] of moveTogether(days.map((one) => of(one)), () => 0.7).entries()) {
      const moment = Date.parse(`${days[at]}T09:00:00Z`)
      expect([days[at], offset(moment + shift! * 86_400_000)]).toEqual([days[at], offset(moment)])
    }
  })
})
