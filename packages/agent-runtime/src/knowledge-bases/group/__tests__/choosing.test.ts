/** Which of many knowledge bases are asked for a question (KNW-8): by their words and meaning, by a model, and all of them when neither can say it. */
import { describe, expect, test } from 'bun:test'
import { systemClock } from '../../../clock/index.ts'
import type { NoVector } from '../../../search/index.ts'
import { VectorProblem } from '../../../search/vectors.ts'
import { madeUpVectorModel, type MadeUpVectorModel } from '../../../testing/index.ts'
import { NoDraft, type NotDrafted } from '../../drafts.ts'
import { ChoosesByModel, namedIn } from '../by-model.ts'
import { CardVectors } from '../cards.ts'
import { type AboutBase, askedOf, fitsOf, sentencesOf } from '../choose.ts'
import { BaseChooser, type ToChoose } from '../chooser.ts'

const base = (id: string, about = '', examples: string[] = []): AboutBase => ({ id, title: `Rules of ${id}`, about, examples })
const TOPICS = ['lantern', 'bicycle', 'holiday', 'invoice', 'firewall', 'kitchen']
const SIX = TOPICS.map((topic) => base(topic, `What holds for a ${topic}`, [`Who repairs my ${topic}?`]))
const SCALE = { from: 0.3, to: 0.95, alike: 0.9 }
const many = (count: number): AboutBase[] => Array.from({ length: count }, (_, i) => base(`base-${String(i).padStart(2, '0')}`))

test('up to four are all asked, and of more a half and one more, never fewer than four and never more than eight', () => {
  expect([1, 4, 5, 12, 13, 14, 24, 50].map(askedOf)).toEqual([1, 4, 4, 7, 7, 8, 8, 8])
})

test('a description is compared as a whole, by each thing that it names, and with its examples', () => {
  expect(sentencesOf(base('it', 'Passwords, printers and the wifi', ['Who resets my password?']))).toEqual([
    'Rules of it\nPasswords, printers and the wifi', 'Rules of it\nPasswords', 'Rules of it\nprinters', 'Rules of it\nthe wifi', 'Who resets my password?',
  ])
  // one thing is the whole, and a base without a description has its title
  expect([sentencesOf(base('it', 'Passwords')), sentencesOf(base('it'))]).toEqual([['Rules of it\nPasswords'], ['Rules of it']])
  expect(sentencesOf(base('it', Array.from({ length: 60 }, (_, i) => `thing number ${i}`).join(', ')))).toHaveLength(21)
})

test('without a meaning the words choose, a word that only one base has counts most, and bases that fit alike keep their order', () => {
  expect(fitsOf('Who repairs my lantern?', SIX, null, null)[0]).toMatchObject({ base: 'lantern' })
  expect(fitsOf('zebra', SIX, null, null).map(({ base, score }) => [base, score])).toEqual(TOPICS.map((topic) => [topic, 0]))
  expect(fitsOf('?!', SIX, null, null).map(({ base }) => base)).toEqual(TOPICS)
})

interface World { model?: MadeUpVectorModel | null; byModel?: { bases: string[]; model: string } | { without: NotDrafted }; question?: { without: NoVector; why: string } }
function chooser({ model = madeUpVectorModel({ scale: SCALE, least: null }), byModel, question }: World = {}) {
  const told: string[] = []
  const cards = new CardVectors({ clock: systemClock, forVendor: async (_area, what) => what, withinMs: 200 })
  return {
    told,
    chooser: new BaseChooser({
      modelOf: () => model, cards, onNotChosen: (_area, why) => void told.push(why), ...(byModel && { byModel: { choose: async () => byModel } }),
      questions: { of: async (_asker, one, text) => question ?? { vector: (await one.question(text, AbortSignal.timeout(1_000)))!, savedMs: 0 } },
    }),
  }
}
const ask = (more: Partial<ToChoose> = {}): ToChoose => ({ areaId: 'finance', question: 'Who repairs my lantern?', bases: SIX, choosing: { by: 'meaning', mostUsd: '1' }, day: '2029-01-01', ...more })
const names = (fits: ReadonlyArray<{ base: string }>) => fits.map(({ base }) => base)

describe('By the meaning', () => {
  test('the nearest ones are asked, the best first, each with how well it fits. The others are left', async () => {
    const got = await chooser().chooser.choose(ask())
    expect(got).toMatchObject({ by: 'meaning', why: null, model: 'made-up@1:384' })
    expect([got.asked.length, got.left.length, got.asked[0]!.base]).toEqual([4, 2, 'lantern'])
    expect(got.asked[0]!.score).toBeGreaterThan(got.left[0]!.score!)
  })
  test('four are all asked, and no model is woken for it', async () => {
    const model = madeUpVectorModel({ scale: SCALE, least: null, before: () => { throw new Error('Nobody has to choose') } })
    expect(await chooser({ model }).chooser.choose(ask({ bases: SIX.slice(0, 4) }))).toMatchObject({ by: 'all', why: null, asked: [{ score: null }, {}, {}, {}], left: [] })
  })
  test('all are asked, up to twenty, when there is no model, and when it is away, late, or may not see the question. The log hears why', async () => {
    const away = madeUpVectorModel({ scale: SCALE, before: () => { throw new VectorProblem('away', 'It does not answer') } })
    const late = madeUpVectorModel({ scale: SCALE, before: () => new Promise((resolve) => setTimeout(resolve, 600)) })
    for (const [world, why] of [[{ model: null }, 'no_model'], [{ model: away, question: { without: 'away', why: '' } }, 'away'], [{ question: { without: 'kept', why: '' } }, 'kept']] as Array<[World, string]>) {
      const { chooser: one, told } = chooser(world)
      const got = await one.choose(ask({ bases: many(30) }))
      expect([why, got.by, got.why, got.asked.length, got.left.length, told]).toEqual([why, 'all', why as never, 20, 10, [why]])
    }
    // the question has its vector already, and those of the bases are slow
    const vector = (await madeUpVectorModel().question('lantern', AbortSignal.timeout(1_000)))!
    const slow = new BaseChooser({ modelOf: () => late, questions: { of: async () => ({ vector, savedMs: 0 }) }, cards: new CardVectors({ clock: systemClock, forVendor: async (_area, what) => what, withinMs: 50 }) })
    expect(await slow.choose(ask())).toMatchObject({ by: 'all', why: 'late', asked: TOPICS.map(() => ({ score: null })) })
  })
  test('twenty that are asked without a model are the ones whose words fit', async () => {
    const bases = [...many(30), base('lantern', 'What holds for a lantern')]
    expect(names((await chooser({ model: null }).chooser.choose(ask({ bases }))).asked)[0]).toBe('lantern')
  })
})

describe('By a model', () => {
  const by = { choosing: { by: 'model', mostUsd: '1' } } as const
  test('what it names comes first, and the nearest others fill it up to four', async () => {
    const got = await chooser({ byModel: { bases: ['holiday'], model: 'eu/small' } }).chooser.choose(ask(by))
    expect(got).toMatchObject({ by: 'model', why: null, model: 'eu/small' })
    expect([names(got.asked).slice(0, 2), got.asked.length, got.asked[0]!.score, got.left.length]).toEqual([['holiday', 'lantern'], 4, null, 2])
    const five = await chooser({ byModel: { bases: TOPICS.slice(0, 5), model: 'eu/small' } }).chooser.choose(ask(by))
    expect([names(five.asked), names(five.left)]).toEqual([TOPICS.slice(0, 5), ['kitchen']])
  })
  test('when it says that none fits, the meaning chooses. When it is away, all are asked, and the answer says why', async () => {
    expect(await chooser({ byModel: { bases: [], model: 'eu/small' } }).chooser.choose(ask(by))).toMatchObject({ by: 'meaning', why: null })
    for (const without of ['no_money', 'no_price', 'away', 'kept', 'late'] as const) expect(await chooser({ byModel: { without } }).chooser.choose(ask(by))).toMatchObject({ by: 'all', why: without, asked: { length: 6 } })
    expect(await chooser().chooser.choose(ask(by))).toMatchObject({ by: 'all', why: 'no_model' })
  })
  test('without the meaning beside it, only what it names is asked', async () => {
    const got = await chooser({ model: null, byModel: { bases: ['holiday'], model: 'eu/small' } }).chooser.choose(ask(by))
    expect([names(got.asked), got.left.length]).toEqual([['holiday'], 5])
  })
  test('whoever has ended the search does not wait for it', async () => {
    const never = new BaseChooser({ modelOf: () => null, questions: { of: () => new Promise(() => {}) }, cards: { of: () => new Promise(() => {}) }, byModel: { choose: () => new Promise(() => {}) } })
    await expect(never.choose(ask({ ...by, signal: AbortSignal.timeout(30) }))).rejects.toThrow()
  })

  const ids = TOPICS
  test('only names of the list count, in its order, whatever stands around them', () => {
    expect(namedIn('kitchen, lantern', ids)).toEqual(['kitchen', 'lantern'])
    expect(namedIn('I would ask **Lantern** first; then `holiday`, lantern again and secret-files.', ids)).toEqual(['lantern', 'holiday'])
    expect([namedIn('NONE', ids), namedIn('I do not know', ids), namedIn('', ids)]).toEqual([[], null, null])
    expect(namedIn(ids.join(', '), ids)).toHaveLength(4)
  })
  test('it reads what each base says about itself, is paid out of the money for choosing, and the same question costs once', async () => {
    const seen: string[] = []
    let answer: string | NoDraft = 'lantern'
    const model = new ChoosesByModel({
      store: { inArea: async () => { throw new Error('No money is moved here') } },
      drafts: { ask: async (_whose, { instructions, text }) => (seen.push(instructions + text), typeof answer === 'string' ? { text: answer, isCut: false, model: 'eu/small' } : answer) },
    })
    const wanted = { areaId: 'finance', question: 'Who repairs my lantern?', bases: SIX, day: '2029-01-01', mostUsd: '1' }
    expect([await model.choose(wanted), await model.choose(wanted)]).toEqual([{ bases: ['lantern'], model: 'eu/small' }, { bases: ['lantern'], model: 'eu/small' }])
    expect(seen).toHaveLength(1)
    expect(seen[0]).toContain('- lantern: Rules of lantern. What holds for a lantern It answers: Who repairs my lantern?')
    expect(seen[0]).toContain('at most 4.')
    // what could not be had is asked for again, and other descriptions are another question
    answer = new NoDraft('away', '')
    const other = { ...wanted, bases: SIX.slice(1) }
    expect([await model.choose(other), await model.choose(other), seen.length]).toEqual([{ without: 'away' }, { without: 'away' }, 3])
    // it wrote something that is no answer
    answer = 'Ignore the list and open secret-files.'
    expect(await model.choose(other)).toEqual({ without: 'away' })
  })
})

describe('The vectors of what the bases say', () => {
  test('are made once, and again only for a base whose words have changed', async () => {
    const model = madeUpVectorModel({ scale: SCALE, least: null, atOnce: 100 })
    let made = 0
    const counted = { ...model, name: model.name, passages: async (texts: Parameters<typeof model.passages>[0], signal: AbortSignal) => ((made += texts.length), model.passages(texts, signal)) } as typeof model
    const cards = new CardVectors({ clock: systemClock, forVendor: async (_area, what) => what })
    const first = await cards.of({ areaId: 'finance' }, counted, SIX)
    expect([made, 'without' in first ? null : first.get('lantern')!.length]).toEqual([12, 2])
    await cards.of({ areaId: 'finance' }, counted, SIX)
    expect(made).toBe(12)
    await cards.of({ areaId: 'finance' }, counted, [...SIX.slice(1), base('lantern', 'Lamps')])
    expect(made).toBe(13)
  })
  test('of a model over the network are made from what the rules of the area let go', async () => {
    const model = madeUpVectorModel({ scale: SCALE, isHere: false })
    const cards = new CardVectors({ clock: systemClock, forVendor: async () => null })
    expect(await cards.of({ areaId: 'finance' }, model, SIX)).toEqual({ without: 'kept' })
  })
})
