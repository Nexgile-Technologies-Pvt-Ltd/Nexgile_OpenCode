/** PRV-5 (#2480): every text and every guide of the company map uses the words of docs/cloud/company-map-words.md, and no other word for the same thing. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import terms from '../../packages/shared/src/i18n/terms.json'
import { isMapKey, proseOf, readMapWords, WORDS_PAGE, wrongWords, wrongWordsOfTheMap } from '../company-map-words'

const ROOT = join(import.meta.dir, '../..')
const PAGE = readFileSync(join(ROOT, WORDS_PAGE), 'utf8')
const words = readMapWords(PAGE)

describe('the list', () => {
  test('has the words that all tasks of the plan need, in both languages', () => {
    const english = words.en.map(({ word }) => word)
    for (const word of ['company map', 'thing', 'object', 'link', 'number', 'word', 'source', 'key rule', 'pair', 'plan', 'approve', 'who is responsible']) expect(english).toContain(word)
    expect(words.de.length).toBe(words.en.length)
    expect(words.de.filter(({ word }) => word === '')).toEqual([])
  })

  test('names no word twice, and none that it forbids somewhere else', () => {
    for (const language of ['en', 'de'] as const) {
      const all = words[language].map(({ word }) => word)
      // "ablehnen" is what a person does with a proposal, and what an answer without a number does: both say no.
      expect(all.filter((word, at) => all.indexOf(word) !== at)).toEqual(language === 'de' ? ['ablehnen'] : [])
      for (const { word } of words[language]) expect({ word, wrong: wrongWords(word, words, language) }).toEqual({ word, wrong: [] })
    }
  })

  test('the translations of the app use its German words', () => {
    const german: Record<string, string> = terms.languages.de.terms
    for (const [at, { word }] of words.en.entries()) {
      const told = german[`${word} (company map)`]
      if (told !== undefined) expect({ word, told }).toEqual({ word, told: words.de[at]!.word })
    }
    expect(Object.keys(german).filter((term) => term.endsWith(' (company map)')).length).toBeGreaterThan(10)
  })
})

describe('what is found', () => {
  const found = (text: string, language: 'en' | 'de' = 'en') => wrongWords(text, words, language).map((one) => `${one.found} > ${one.write}`)

  test('a word that nobody writes, also in another form, with capitals and beside a sign', () => {
    expect(found('Metrics and entities')).toEqual(['entities > thing', 'Metrics > number'])
    expect(found('The entity “Customer”, a KPI.')).toEqual(['entity > thing', 'KPI > number'])
    expect(found('Delete this entry')).toEqual(['Delete > take out'])
    expect(found('Alle Kennzahlen und Datenquellen', 'de')).toEqual(['Kennzahlen > Zahl', 'Datenquellen > Quelle'])
  })

  test('not a part of a longer word, a value, a tag, an address or a phrase that is right', () => {
    expect(found('A geometric form, {{metric}}, <metric>here</metric>, https://example.test/metric')).toEqual([])
    expect(found('The semantic view of a warehouse')).toEqual([])
    expect(found('Delete this question')).toEqual([])
    expect(found('Ask about your work items, and delete the pair')).toEqual([])
  })

  test('of a guide only what people read', () => {
    const text = proseOf('See [the metric](a/metric.md), `metric`.\n```\nmetric\n```\nA metric.')
    expect(text.split('\n').map((line) => found(line).length)).toEqual([1, 0, 0, 0, 1])
  })

  test('keys of the map in any part of the product', () => {
    expect(['companyMap.title', 'specs.companyMap.word', 'studio.map.title', 'companyMapping.x'].map(isMapKey)).toEqual([true, true, false, false])
  })
})

test('no text and no guide of the company map has another word', () => {
  expect(wrongWordsOfTheMap(ROOT)).toEqual([])
})
