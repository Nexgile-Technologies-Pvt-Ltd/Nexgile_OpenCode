/**
 * HLP-3: what the empty places and the tips say, against the limits of the plan: a tip has 60 words at most and the sentence of a
 * place 20, every place has one, every word is explained in the guide that a tip leads to, and Getting started has the same words.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { GUIDE_FILES, guideProblems, readGuide } from '../../../guides/guides'
import { en } from '../../__tests__/fixtures'
import { SENTENCE_LIMIT, TITLE_LIMIT } from '../../components/piece-text'
import { MENU_GROUPS } from '../../components/project-places'
import { EMPTY_PLACES, type EmptyPlace } from '../places'
import { goodExample, WORD_IDS, WORDS, wordWords } from '../words'
import strings from '@nexgile/shared/i18n/locales/en.json'

const REPO = resolve(import.meta.dir, '../../../../../..')
const read = (file: string) => readFileSync(join(REPO, file), 'utf8').replace(/\r\n/g, '\n')
const count = (text: string) => text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length
const all = strings as Record<string, string>
const t = ((key: string) => en(key)) as Parameters<typeof wordWords>[1]

/** A tip as somebody reads it, with the first words of each rule. */
const tipText = (word: (typeof WORD_IDS)[number]) => {
  const { question, answer, makeNew, putUnder, useThere, doNot } = wordWords(word, t)
  const rule = (lead: string, rest?: string) => (rest ? [`${en(`specs.pieces.tip.${lead}`)} ${rest}`] : [])
  return [question, answer, ...rule('makeNew', makeNew), ...rule('putUnder', putUnder), ...rule('useThere', useThere), ...rule('doNot', doNot), en('specs.pieces.tip.example')].join(' ')
}

describe('the ten words', () => {
  test('each has a question, an answer, when to make one, when to use another, and what not to do', () => {
    expect(WORD_IDS).toHaveLength(10)
    for (const word of WORD_IDS) {
      const words = wordWords(word, t)
      expect(words.question).toEndWith('?')
      expect([words.answer, words.makeNew, words.doNot].every(Boolean)).toBe(true)
      expect([words.putUnder, words.useThere].filter(Boolean)).toHaveLength(1)
    }
  })

  test('a tip has 60 words at most, and nothing of it is cut', () => {
    for (const word of WORD_IDS) {
      expect({ word, words: count(tipText(word)) <= 60 }).toEqual({ word, words: true })
      const { question, example: _, ...sentences } = wordWords(word, t)
      expect(question.length).toBeLessThanOrEqual(TITLE_LIMIT)
      for (const sentence of Object.values(sentences)) expect(sentence!.length).toBeLessThanOrEqual(SENTENCE_LIMIT)
    }
  })

  test('each rule goes on after its first words: it begins small and ends with a full stop', () => {
    for (const word of WORD_IDS) {
      const { makeNew, putUnder, useThere, doNot } = wordWords(word, t)
      for (const rule of [makeNew, putUnder, useThere, doNot]) if (rule) expect(rule).toMatch(/^\p{Ll}.*\.$/su)
    }
  })

  test('each has its good example in the guide, which can be shown', () => {
    const source = read(GUIDE_FILES['good-examples'])
    expect(guideProblems(source)).toEqual([])
    const sections = readGuide(source)!.blocks.flatMap((block) => (block.type === 'heading' && block.level === 2 ? [block.id] : []))
    expect(sections).toEqual(WORD_IDS.map((word) => WORDS[word].example))
    expect(goodExample('criterion')).toBe('/guides/good-examples#a-criterion')
  })

  test('where a feature has one page, screens and guides say the same two sentences (DPH-7)', () => {
    const both = 'The page of a feature says what it does. A change says what will be different.'
    const one = wordWords('requirement-page', t, true)
    expect(one).toEqual({ ...wordWords('requirement-page', t), answer: both })
    expect(count([one.question, one.answer, one.makeNew, one.putUnder, one.doNot].join(' '))).toBeLessThanOrEqual(50)
    for (const word of WORD_IDS.slice(1)) expect(wordWords(word, t, true)).toEqual(wordWords(word, t))
    expect(en('specs.onePage.newFeature')).toStartWith(both)
    const words = (path: string) => read(path).replace(/\*\*/g, '').replace(/\s+/g, ' ')
    for (const guide of ['getting-started', 'features', 'spec-folders']) expect({ guide, says: words(`docs/specs/${guide}.md`).includes(both) }).toEqual({ guide, says: true })
    expect(words('docs/specs/good-examples.md')).toContain(both.slice(0, -1))
  })

  test('Getting started says the same of each as its tip', () => {
    const rows = [...read('docs/specs/getting-started.md').split('## The ten words')[1]!.split('\n## ')[0]!.matchAll(/^\| \*\*(.+?)\*\* \| (.+?) \|$/gm)].map(([, word, meaning]) => [word!.toLowerCase(), meaning!])
    expect(rows).toHaveLength(10)
    rows.forEach(([word, meaning], index) => {
      const { question, answer } = wordWords(WORD_IDS[index]!, t)
      expect(question.toLowerCase()).toContain(word!)
      expect(answer.replace(/\.$/, '')).toBe(meaning!)
    })
  })
})

describe('the empty places', () => {
  const places = Object.entries(EMPTY_PLACES) as Array<[EmptyPlace, (typeof EMPTY_PLACES)[EmptyPlace]]>

  test('each of the eight places of the menu has one, and so has an empty folder', () => {
    const inMenu = MENU_GROUPS.flatMap((group) => group.places)
    expect(inMenu).toHaveLength(8)
    for (const id of inMenu) expect(Object.keys(EMPTY_PLACES)).toContain(id)
    expect(places.map(([id]) => id).filter((id) => !(inMenu as readonly string[]).includes(id))).toEqual(['folder', 'knowledgeFolder'])
  })

  test('a heading fits on one line and a sentence has 20 words at most', () => {
    const sentences = Object.entries(all).filter(([key]) => /^specs\.help\.empty\.\w+\.sentence/.test(key))
    expect(sentences.length).toBeGreaterThanOrEqual(places.length)
    for (const [key, sentence] of sentences) {
      expect({ key, fits: count(sentence) <= 20 && sentence.length <= SENTENCE_LIMIT }).toEqual({ key, fits: true })
      expect(sentence).toEndWith('.')
    }
    for (const [, { heading }] of places) expect(en(heading).length).toBeLessThanOrEqual(TITLE_LIMIT)
    expect(count(en('specs.menu.tools.intro'))).toBeLessThanOrEqual(20)
  })

  test('a place explains the word that its page has beside its name', () => {
    expect(places.map(([id, { word }]) => [id, word])).toEqual([
      ['specs', 'requirement-page'],
      ['design', 'design'],
      ['items', 'work-item'],
      ['tests', 'test'],
      ['feedback', 'feedback-theme'],
      ['knowledge', 'knowledge'],
      ['automations', 'automation'],
      ['skills', 'skill'],
      ['folder', 'requirement-page'],
      ['knowledgeFolder', 'knowledge'],
    ])
  })
})
