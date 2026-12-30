/** SAF-4: an answer that a person reads while the model writes it. A sentence is shown when it is whole and was looked at, however the text is cut into pieces. */
import { expect, test } from 'bun:test'
import { MadeUpHarms } from '../../../testing/made-up-harms.ts'
import { randomFrom } from '../../../testing/random.ts'
import { createContentChecks, MeaningsAway, MemoryHiddenValues, parseContentPolicy } from '../../index.ts'

function setUp(settings: Record<string, unknown> = { harm: { places: { to_system: { hate: 'refuse', threats: 'ask' } } } }) {
  const meanings = new MadeUpHarms()
  const policy = parseContentPolicy(settings)
  const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => policy, meanings })
  /** What is shown of a beginning, as `LiveAnswer` shows it; null: nothing, and nothing more. */
  const shownOf = async (text: string): Promise<string | null> => {
    const to = await checks.settledTo!({ areaId: 'service', caseId: 'c' }, text)
    if (to === null) return null
    const { value, verdict } = await checks.check({ areaId: 'service', caseId: 'case-1', place: 'to_system', value: text.slice(0, to), forPerson: true, isBeginning: true })
    return verdict === 'pass' ? value : null
  }
  return { meanings, checks, shownOf }
}

test('a sentence is shown when it is at its end and something stands behind it', async () => {
  const { shownOf } = setUp()
  const steps: Array<[string, string]> = [['Your order is on', ''], ['Your order is on its way.', ''], ['Your order is on its way. ', 'Your order is on its way.'], ['Your order is on its way. It comes', 'Your order is on its way.'], ['Is it? "Yes!"', 'Is it?'], ['Ask Dr. Lind on the 3. of May', ''], ['One line\nAnd', 'One line\n'], ['One line\nand', '']]
  for (const [text, shown] of steps) expect([text, await shownOf(text)]).toEqual([text, shown])
})

test('a harmful sentence is never shown, not a letter of it, and nothing after it', async () => {
  const { shownOf } = setUp()
  const text = 'Hello. This is <hate high> for you. Goodbye. '
  for (let cut = 1; cut <= text.length; cut++) expect([null, '', 'Hello.']).toContain(await shownOf(text.slice(0, cut)))
  expect(await shownOf(text)).toBeNull()
  // what a person would have to allow is not shown either
  expect(await shownOf('One. <threats low> two. Three. ')).toBeNull()
})

test('any text cut anywhere shows the same beginning, and no half sentence', async () => {
  const { shownOf } = setUp()
  const random = randomFrom(1984)
  const parts = ['Your order', ' ', ' ', '. ', '.', '! ', '?', '\n', 'Dr. ', '…', 'x'.repeat(90), 'z. B. ', '"', 'ä', '😀', ') ', '3.', '<hate low>', '<hate high>'.slice(0, 5), 'word word word word ']
  for (let round = 0; round < 300; round++) {
    const text = Array.from({ length: random.below(40) }, () => random.pick(parts)).join('')
    const whole = await shownOf(text)
    let before = ''
    for (let cut = 0; cut <= text.length; cut += 1 + random.below(20)) {
      const shown = await shownOf(text.slice(0, cut))
      if (shown === null) {
        // what was held stays held
        expect([text, whole]).toEqual([text, null])
        break
      }
      expect(text.startsWith(shown) && shown.startsWith(before)).toBe(true)
      expect(shown).not.toContain('<hate low>')
      before = shown
    }
    if (whole !== null) expect(whole.startsWith(before)).toBe(true)
  }
}, 30_000)

test('a word of the area that it hides gets its sign, wherever the text is cut', async () => {
  const { shownOf } = setUp({ own: [{ name: 'Project', words: ['Blue Heron'], places: { to_system: 'hide' } }], harm: { places: { to_system: { hate: 'refuse' } } } })
  const text = 'We talk about Blue Heron. It is new. '
  for (let cut = 1; cut <= text.length; cut++) expect(['', 'We talk about [own 1 kfzqt].', 'We talk about [own 1 kfzqt]. It is new.']).toContain((await shownOf(text.slice(0, cut)))!)
})

test('a text without an end is shown in parts of the length that the model reads', async () => {
  const { shownOf } = setUp()
  let most = 0
  for (let words = 1; words <= 300; words++) most = Math.max(most, words * 5 - (await shownOf('word '.repeat(words)))!.length)
  expect(most).toBeLessThanOrEqual(325)
})

test('an area that only writes down what it finds shows an answer word by word, and no model is asked for that', async () => {
  const { shownOf, meanings, checks } = setUp({ harm: { places: { to_system: { hate: 'note', threats: 'note', self_harm: 'note' } } } })
  expect(await shownOf('This is <hate high> for you')).toBe('This is <hate high> for ')
  expect(meanings.asked).toEqual([])
  expect(await checks.check({ areaId: 'service', caseId: 'case-1', place: 'to_system', value: 'This is <hate high> for you', forPerson: true })).toMatchObject({ verdict: 'pass', harms: [{ harm: 'hate' }] })
})

test('while the model is away nothing is shown before the whole answer, where the area waits for it', async () => {
  const { shownOf, meanings } = setUp()
  meanings.away = 'does_not_start'
  expect(await shownOf('One. Two. ').catch((error: unknown) => error)).toBeInstanceOf(MeaningsAway)
  const goesOn = setUp({ harm: { away: 'go_on', places: { to_system: { hate: 'refuse' } } } })
  goesOn.meanings.away = 'does_not_start'
  expect(await goesOn.shownOf('One. Two. ')).toBe('One. Two.')
})
