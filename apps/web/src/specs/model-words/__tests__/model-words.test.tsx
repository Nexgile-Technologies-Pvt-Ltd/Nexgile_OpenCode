/**
 * CWK-7: the words Recommended, Strong and Quick wherever a person chooses one: an item, the dialog of a run, stories, an automation. What
 * is said without the name of a model, and where the choice is not there at all. Saving and the skills: `specs-model-words.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { MODEL_KINDS, MODEL_WORDS, type ProjectModelWords } from '@nexgile/platform-client'
import { en as t, render, textOf } from '../../__tests__/fixtures'
import { MODEL_KIND_NAMES, MODEL_WORD_NAMES, mayChooseModel, modelWordHint, modelWordTip } from '../model-words'
import { ModelWordSelect } from '../ModelWordSelect'

export const WORDS: ProjectModelWords = {
  canChoose: true,
  isSet: true,
  words: {
    recommended: { model: 'gpt-5.5', connectionName: 'Team key', insteadOf: null },
    strong: { model: 'gpt-5.5-pro', connectionName: 'Team key', insteadOf: null },
    quick: { model: 'gpt-5.5-mini', connectionName: 'Team key', insteadOf: 'gpt-5-nano' },
  },
}

describe('the words for a model', () => {
  test('there is a choice only where the words mean different models, and none while nobody knows', () => {
    expect([WORDS, { ...WORDS, canChoose: false }, { canChoose: false, isSet: false, words: null }, null].map(mayChooseModel)).toEqual([true, false, false, false])
  })

  test('each word says in one sentence what it does; Recommended says it where nothing is set yet', () => {
    expect(MODEL_WORDS.map((word) => t(modelWordHint(word, WORDS)))).toEqual([
      'Decides by the work: a strong model builds and checks, a quick one reads, sorts and sums up.',
      'For hard work: thinks longest and costs most.',
      'For simple work: fast, and costs least.',
    ])
    expect(t(modelWordHint('recommended', { isSet: false }))).toStartWith('Works with the same model as until now.')
  })

  test('the tooltip names the model, and the one it stands in for', () => {
    expect(modelWordTip('strong', WORDS, t)).toBe('gpt-5.5-pro')
    expect(modelWordTip('quick', WORDS, t)).toBe('gpt-5.5-mini instead of gpt-5-nano')
    expect(modelWordTip('recommended', WORDS, t)).toBe('Strong: gpt-5.5-pro. Quick: gpt-5.5-mini instead of gpt-5-nano. Everything between: gpt-5.5.')
    // Nobody said what stands behind the words: Recommended is the model of before, which is not one of these
    expect(modelWordTip('recommended', { ...WORDS, isSet: false }, t)).toBe('')
    for (const none of [null, { ...WORDS, words: null }]) expect(MODEL_WORDS.map((word) => modelWordTip(word, none, t))).toEqual(['', '', ''])
  })

  test('every word and kind has a name', () => {
    expect(MODEL_WORDS.map((word) => t(MODEL_WORD_NAMES[word]))).toEqual(['Recommended', 'Strong', 'Quick'])
    expect(MODEL_KINDS.map((kind) => t(MODEL_KIND_NAMES[kind]))).toEqual(['Strong', 'Recommended', 'Quick'])
  })
})

describe('the choice', () => {
  const choice = (more: Partial<Parameters<typeof ModelWordSelect>[0]> = {}) => render(<ModelWordSelect id="m" value="quick" words={WORDS} selectClass="" onChange={() => {}} {...more} />)

  test('is a labelled list of the three words with the sentence of the chosen one; a model is named in the tooltip only', () => {
    const html = choice()
    expect([...html.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2]])).toEqual([['recommended', 'Recommended'], ['strong', 'Strong'], ['quick', 'Quick']])
    expect(html).toContain('<label for="m"')
    expect(html).toContain('aria-describedby="m-hint"')
    expect(html).toContain('<option value="quick" selected="">')
    expect(textOf(html)).toContain('For simple work: fast, and costs least.')
    expect(textOf(html)).not.toMatch(/gpt/)
    expect(html).toContain('title="gpt-5.5-mini instead of gpt-5-nano"')
  })

  test('where a skill or an item says it, that is the first entry with a sentence of its own', () => {
    const unset = { label: 'What the skill says', hint: 'A skill can say how hard its work is.' }
    const html = choice({ value: null, unset })
    expect(html).toMatch(/<option value="" selected="">What the skill says<\/option><option value="recommended">/)
    expect(textOf(html)).toContain(unset.hint)
    expect(html).not.toContain('title=')
    expect(textOf(choice({ value: 'strong', unset }))).toContain('For hard work: thinks longest and costs most.')
  })
})
