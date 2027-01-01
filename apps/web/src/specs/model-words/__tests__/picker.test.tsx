/**
 * TIM-2: the picker "How strong shall the model be?": what stands beside each word, what it costs, the names under Details, and the button. Its
 * list, the keyboard and the sheet of a phone: `specs-model-picker.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { MODEL_WORDS, type ProjectModelWords } from '@nexgile/platform-client'
import { en as t, render, textOf } from '../../__tests__/fixtures'
import { modelDetails, ModelDetails } from '../../agent/chat/ModelDetails'
import { aboutWords, modelWordUse, namesBehind, pricesOfWork } from '../model-words'
import { ModelWordButton, ModelWordPicker } from '../ModelWordPicker'
import type { ModelWordsHere } from '../use-model-words'
import { WORDS } from './model-words.test'

const PRICES: ProjectModelWords['prices'] = {
  read: { recommended: 0.01, strong: 0.2, quick: 0.01 },
  other: { recommended: 0.05, strong: 0.3, quick: 0.02 },
  check: { recommended: 0.4, strong: 0.5, quick: 0.05 },
  build: { recommended: 0.6, strong: 1.1, quick: null },
}
const HERE: ModelWordsHere = { ...WORDS, prices: PRICES, of: 'agent' }

describe('what each word is good for and costs', () => {
  test('in the words of the drawing; a run has its own; and Recommended says when it is as before', () => {
    expect(MODEL_WORDS.map((word) => t(modelWordUse(word, 'agent', true)))).toEqual(['strong for writing, quick for sorting', 'for long and hard pages', 'for questions and small changes'])
    expect(MODEL_WORDS.map((word) => t(modelWordUse(word, 'run', true)))).toEqual(['strong for building, smaller for the rest', 'for hard work', 'for simple work'])
    expect(MODEL_WORDS.map((word) => t(modelWordUse(word, 'run', false)))[0]).toBe('the same model as until now')
  })

  test('it is the price of the work that is asked for; sorting and summing up cost what finding costs', () => {
    expect(pricesOfWork(HERE, 'build')).toEqual(PRICES!.build!)
    for (const work of ['sort', 'summary', 'read'] as const) expect(pricesOfWork(HERE, work)).toEqual(PRICES!.read!)
    expect(pricesOfWork(WORDS, 'build')).toBeUndefined()
    expect(pricesOfWork(null, 'build')).toBeUndefined()
  })

  test('without a price it says so, and nothing ever costs 0', () => {
    expect([0.6, 1.1, 0.005, 0.0049, 0.00001, 9.994, 10.4, 163.7].map((usd) => aboutWords(usd, t))).toEqual([
      'about $0.60', 'about $1.10', 'about $0.01', 'less than $0.01', 'less than $0.01', 'about $9.99', 'about $10', 'about $164',
    ])
    for (const nothing of [null, 0, -1, Number.NaN]) expect(aboutWords(nothing, t)).toBe('no price known')
  })
})

describe('the names behind the words', () => {
  test('Recommended says what does what, and a stand-in names whom it stands in for', () => {
    expect(namesBehind(HERE, 'agent', t).map((n) => n.names)).toEqual([
      'gpt-5.5-pro writes and checks, gpt-5.5-mini instead of gpt-5-nano finds and sorts, gpt-5.5 does the rest.',
      'gpt-5.5-pro',
      'gpt-5.5-mini instead of gpt-5-nano',
    ])
    expect(namesBehind(HERE, 'run', t)[0]!.names).toBe('gpt-5.5-pro builds and checks, gpt-5.5 reads and tests, gpt-5.5-mini instead of gpt-5-nano sums up.')
    expect(namesBehind({ ...HERE, isSet: false }, 'run', t)[0]!.names).toBe('the same model as until now.')
  })
  test('no model behind any word: nothing to name', () => expect(namesBehind({ words: null, isSet: false }, 'agent', t)).toEqual([]))
})

describe('the button', () => {
  const button = (more: Partial<Parameters<typeof ModelWordButton>[0]> = {}) => render(<ModelWordButton id="m" value="strong" words={HERE} work="build" onChange={() => {}} {...more} />)

  test('shows one word, and a screen reader hears what it is for; no name of a model is anywhere', () => {
    const html = button()
    expect(textOf(html)).toBe('Model Strong')
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('data-model-word-choice="strong"')
    expect(html).not.toMatch(/gpt/)
  })

  test('a named model stays shown, as it is written', () => {
    const name = '<b>模型</b> größer 😀'
    const html = button({ value: null, named: { value: 'fast/x', label: name, groups: [], onChange: () => {} } })
    expect(html).toContain('&lt;b&gt;模型&lt;/b&gt; größer 😀')
    expect(html).toContain('data-model-word-choice="named"')
  })

  test('with the switch off it is the list of before', () => {
    const html = render(<ModelWordPicker id="m" value="quick" words={WORDS} work="build" selectClass="" onChange={() => {}} />)
    expect(html).toContain('<option value="quick" selected="">')
    const now = render(<ModelWordPicker id="m" value="quick" words={HERE} work="build" selectClass="" onChange={() => {}} />)
    expect(now).not.toContain('<select')
    expect(now).toContain('aria-labelledby="m-label')
    expect(textOf(now)).toContain('For simple work: fast, and costs least.')
  })

  test('where a skill or an item says it, the button says so', () => {
    expect(textOf(button({ value: null, unset: { label: 'What the skill says', hint: '' } }))).toBe('Model What the skill says')
  })
})

describe('Details under an answer', () => {
  const by = { word: 'recommended', kind: 'strong', model: 'big-2' } as const
  const said = (...args: Parameters<typeof modelDetails>) => modelDetails(...args).map(({ key, values, word }) => t(key, word ? { ...values, word: t(word) } : values))

  test('names the model, and says what was different this time', () => {
    expect(said('big-2', by, false)).toEqual(['Recommended: written with big-2.'])
    expect(said('big-2', { ...by, insteadOf: 'big-3', before: 'big-1', helpers: 'small-1' }, false)).toEqual([
      'Recommended: written with big-2.',
      'big-3 belongs to this word and is away, so big-2 answered.',
      'Your answer before this one had big-1. The word now stands for big-2.',
      'Its helpers read with small-1.',
    ])
    // it asked no helper: there is nothing to say of one
    expect(said('big-2', { ...by, helpers: 'small-1' }, false, false)).toEqual(['Recommended: written with big-2.'])
    expect(said('big-2', by, true)[0]).toBe('The model you chose for this chat is no longer allowed, so Recommended answered.')
  })
  test('a named model, or an answer from before the words, has its name there too; without a name there is nothing to open', () => {
    expect(said('big-2', undefined, false)).toEqual(['Written with big-2.'])
    expect(render(<ModelDetails of="a" model={null} by={undefined} />)).toBe('')
  })
  test('it is closed at first', () => {
    const html = render(<ModelDetails of="a-closed" model="big-2" by={by} />)
    expect(textOf(html)).toBe('Details')
    expect(html).toContain('aria-expanded="false"')
  })
})
