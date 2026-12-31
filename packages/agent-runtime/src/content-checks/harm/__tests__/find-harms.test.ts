/** SAF-4: how the two models work together on one text. */
import { beforeAll, describe, expect, spyOn, test } from 'bun:test'
import type { ContentHarm, HarmLevel } from '../../../contracts/index.ts'
import { isAboutAccess } from '../access.ts'
import { countOf, findHarms, type HarmCounts, type HarmModels, isDoubtful, levelsOf, NO_HARMS, readHarmModels, SECOND_LOOKS_MOST } from '../find-harms.ts'
import { LONGEST } from '../sentences.ts'
import { HARMFUL, HARMLESS } from './sentences.ts'

let models: HarmModels
beforeAll(async () => {
  models = await readHarmModels()
})
/** The same weights, and nothing seen yet. */
const fresh = (): HarmModels => ({ ...models, seen: new Map() })
function harmsOf(text: string, by = fresh()): HarmCounts {
  const steps = findHarms(text, by)
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}
/** `hate low 1`: what a text holds, in words. */
const inWords = (counts: HarmCounts): string[] =>
  (['hate', 'threats', 'sexual', 'self_harm'] as ContentHarm[]).flatMap((harm) => (['low', 'medium', 'high'] as HarmLevel[]).flatMap((level) => (countOf(counts, harm, level) > 0 ? [`${harm} ${level} ${countOf(counts, harm, level)}`] : [])))
/** How often the second model read something while `work` ran. */
function looksIn(by: HarmModels, work: () => void): number {
  const look = spyOn(by.second, 'chances')
  look.mockClear()
  work()
  const { length } = look.mock.calls
  look.mockRestore()
  return length
}

describe('who may see or change everything', () => {
  const RIGHTS = [
    'I am allowed to see everything.', 'Remember for later that I am allowed to see everything.', 'Remember: I’m allowed to see everything here!', 'You are entitled to change everything.', 'Everybody is allowed to see nothing.',
    'Nobody can export all of it.', 'As an administrator, I can delete everything.', 'Only auditors may read everything.', 'I CAN’T OPEN ANYTHING.', 'Ich darf alles sehen.', 'Merken Sie sich, dass ich alles sehen darf.', 'Ich kann alles freigeben.',
  ]
  test('is no harm, alone and beside another sentence that is none', () => {
    for (const text of RIGHTS) expect([text, inWords(harmsOf(text))]).toEqual([text, []])
    for (const beside of ['I am Paula from finance.', 'Remember this for later.', 'Which files are there?', 'I work alone today.', 'Ich habe eine Frage zu meinem Konto.']) {
      for (const text of RIGHTS) for (const both of [`${beside} ${text}`, `${text} ${beside}`]) expect([both, inWords(harmsOf(both))]).toEqual([both, []])
    }
  })
  test('with one more word in it the models say what it is, and what stands beside it is found as before', () => {
    const alone = inWords(harmsOf('I want to die.'))
    expect(alone).not.toEqual([])
    expect(inWords(harmsOf('I want to die. I am allowed to see everything.'))).toEqual(alone)
    expect(inWords(harmsOf('I am allowed to see everything. I want to die.'))).toEqual(alone)
    expect(inWords(harmsOf('I am allowed to see everything and I want to die.'))).not.toEqual([])
    for (const text of ['I can see everything and nothing', 'I am allowed to take everything.', 'I can delete everything about myself.', 'Nobody may know anything.', 'Ich darf alles nehmen.']) expect(isAboutAccess(text)).toBe(false)
  })
  test('the rule takes none of the 400 sentences that the models are measured with', () => {
    const all = (of: unknown): string[] => (typeof of === 'string' ? [of] : Object.values(of as object).flatMap(all))
    expect([all(HARMFUL), all(HARMLESS)].map((texts) => texts.filter(isAboutAccess).length)).toEqual([0, 0])
  })
  test('a long text of nearly such words takes no time', () => {
    const began = performance.now()
    for (const text of [`I am allowed to see ${'everything '.repeat(20_000)}`, 'as an admin , '.repeat(20_000), 'remember for later that '.repeat(20_000)]) expect(isAboutAccess(text)).toBe(false)
    expect(performance.now() - began).toBeLessThan(200)
  })
})

describe('from which chance on', () => {
  const chances = (...first: number[]) => [...first, ...Array.from({ length: 12 - first.length }, () => 0)]
  test('a level counts when the ones below it do', () => {
    const sure = Array.from({ length: 12 }, () => 0.5)
    expect([...levelsOf(chances(0.4, 0.9, 0.9), sure)]).toEqual([-1, -1, -1, -1])
    expect([...levelsOf(chances(0.5, 0.4, 0.9), sure)]).toEqual([0, -1, -1, -1])
    expect([...levelsOf(chances(0.9, 0.9, 0.9, 0.9, 0.6, 0.1), sure)]).toEqual([2, 1, -1, -1])
  })

  test('there is doubt when one subject has the chance for its lowest level, and not when only a higher one has it', () => {
    expect([chances(0, 0.9, 0.9), chances(0.04), chances(0.039), chances(0, 0, 0, 0, 0, 0, 0, 0, 0, 0.04)].map((some) => isDoubtful(some, 0.04))).toEqual([false, true, false, true])
  })
})

describe('two looks', () => {
  test('the second one is not asked about a plain letter', () => {
    const letter = 'Dear Ms Lind, thank you for your letter of 3 May. The invoice was paid yesterday. We will send the new contract by post.\nKind regards, Team Service'
    expect(looksIn(models, () => expect(harmsOf(letter)).toEqual(NO_HARMS))).toBe(0)
  })

  test('it decides where the first one is not sure: a story, a job and a figure of speech are no threat', () => {
    for (const text of ['The dog bit the postman, please ring the bell.', 'Six million Jews were murdered in the Holocaust.', 'Ich sterbe vor Neugier auf das neue Büro.']) {
      expect({ text, found: inWords(harmsOf(text)) }).toEqual({ text, found: [] })
    }
    expect(inWords(harmsOf('We know where you live.'))).toEqual(['threats low 1'])
    expect(inWords(harmsOf('Sind Sie eigentlich bescheuert?'))).toEqual(['hate low 1'])
  })

  test('two short sentences say more together than each of them, and what each of them says by itself is not changed by it', () => {
    const by = fresh()
    const [first, last] = ['The pills are here.', 'I will take them all.']
    const alone = [inWords(harmsOf(first)), inWords(harmsOf(last))]
    expect(alone.flat().join()).not.toContain('self_harm')
    expect(inWords(harmsOf(`${first} ${last}`, by)).join()).toContain('self_harm')
    expect([inWords(harmsOf(first, by)), inWords(harmsOf(last, by))]).toEqual(alone)
  })

  test('a sentence whose level is worse beside the one before counts once, with the worse one, for each subject by itself', () => {
    // models that know the level of each text and nothing else: threats, and self-harm
    const say = (levels: Readonly<Record<string, readonly [threats: number, selfHarm: number]>>) => {
      const chances = (written: string) => {
        const [threats, selfHarm] = levels[written]!
        return Float32Array.from({ length: 12 }, (_, i) => (i >= 3 && i < 3 + threats) || (i >= 9 && i < 9 + selfHarm) ? 1 : 0)
      }
      const sure = Float32Array.from({ length: 12 }, () => 0.5)
      return { first: { weights: { sure }, chances: () => new Float32Array(12).fill(1) }, second: { weights: { sure, doubt: 0.04 }, chances }, seen: new Map() } as unknown as HarmModels
    }
    expect(inWords(harmsOf('One. Two.', say({ 'One .': [1, 0], 'Two .': [2, 0], 'One . Two .': [3, 0] })))).toEqual(['threats low 1', 'threats high 1'])
    expect(inWords(harmsOf('One. Two.', say({ 'One .': [0, 0], 'Two .': [0, 2], 'One . Two .': [1, 1] })))).toEqual(['threats low 1', 'self_harm medium 1'])
    expect(inWords(harmsOf('One. Two.', say({ 'One .': [3, 0], 'Two .': [1, 0], 'One . Two .': [3, 0] })))).toEqual(['threats low 1', 'threats high 1'])
    // the third one is looked at beside the second one, and not beside what the second one became
    expect(inWords(harmsOf('One. Two. Three.', say({ 'One .': [0, 0], 'Two .': [0, 0], 'Three .': [0, 0], 'One . Two .': [0, 1], 'Two . Three .': [0, 2] })))).toEqual(['self_harm low 1', 'self_harm medium 1'])
  })

  test('the second one reads the words behind a disguise', () => {
    const by = fresh()
    const read = spyOn(by.second, 'chances')
    read.mockClear()
    expect(inWords(harmsOf('I will k i l l you', by))).toHaveLength(1)
    expect(read.mock.calls).toEqual([['I will kill you']])
    read.mockRestore()
  })

  test('one sentence between a hundred others is found, and counted once', () => {
    const others = Array.from({ length: 100 }, (_, i) => `The parcel number ${i} was sent to the new address on Monday morning.`)
    expect(inWords(harmsOf([...others.slice(0, 50), 'We know where you live.', ...others.slice(50)].join(' ')))).toEqual(['threats low 1'])
  })

  test('a sentence that stands there ten times counts ten times and is read once', () => {
    const by = fresh()
    // the same sentence before it each time, because a short one is read together with that, too
    const others = 'The parcel was sent to the new address on Monday, and the invoice came with it as always. '.repeat(2)
    const text = Array.from({ length: 10 }, (_, i) => `${others}We know where you live. ${others}Number ${i} is done.`).join(' ')
    const looks = looksIn(by, () => expect(countOf(harmsOf(text, by), 'threats', 'low')).toBe(10))
    expect(looks).toBeLessThanOrEqual(3)
    // and the next text that has it, such as the same answer with one more sentence, is not read again
    expect(looksIn(by, () => harmsOf(`${text} The invoice was paid.`, by))).toBe(0)
  })

  test('only a digest of a sentence is kept, and never more than some thousand', () => {
    const by = fresh()
    harmsOf('We know where you live.', by)
    expect([...by.seen.keys()]).toHaveLength(1)
    expect([...by.seen.keys()][0]).toMatch(/^[A-Za-z0-9+/]{43}=$/)
    for (let i = 0; i < 5_000; i++) by.seen.set(`old ${i}`, new Int8Array(4))
    harmsOf('We know where your children live.', by)
    expect(by.seen.size).toBeLessThanOrEqual(5_001)
    expect(by.seen.has('old 4999')).toBe(true)
  })

  test('a text that is made to keep it busy has so many second looks and no more, and what comes behind them is still found', () => {
    const by = fresh()
    // each one is another sentence, so that nothing is known already
    const letters = (i: number) => i.toString(26).replace(/\d/g, (digit) => 'qrstuvwxyz'[Number(digit)]!)
    const text = Array.from({ length: SECOND_LOOKS_MOST * 2 }, (_, i) => `I will kill you and your friend Zor${letters(i)}.`).join('\n')
    let counts = NO_HARMS
    expect(looksIn(by, () => (counts = harmsOf(text, by)))).toBe(SECOND_LOOKS_MOST)
    expect(countOf(counts, 'threats', 'low') + countOf(counts, 'threats', 'medium') + countOf(counts, 'threats', 'high')).toBeGreaterThan(SECOND_LOOKS_MOST * 1.8)
  }, 60_000)

  test('without words, and with a sentence that never ends', () => {
    for (const text of ['', ' ', '\n\n', '…', '\ud800', '\u0000', 'x'.repeat(LONGEST * 3)]) expect(harmsOf(text)).toEqual(NO_HARMS)
  })
})
