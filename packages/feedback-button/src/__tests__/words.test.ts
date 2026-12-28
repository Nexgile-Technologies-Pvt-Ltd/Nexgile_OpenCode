/** The six languages, the colours, and the settings. */
import { describe, expect, test } from 'bun:test'
import { luminance, textOn } from '../color.ts'
import { LABELS, LANGUAGES, languageOf } from '../language.ts'
import { en, WORDS, type Words } from '../words.ts'

const holes = (words: string) => words.match(/\{\w+\}/g) ?? []

describe('the words', () => {
  test('every language has every word, with the same places to fill in, and says it in its own way', () => {
    for (const language of LANGUAGES) {
      expect(Object.keys(WORDS[language])).toEqual(Object.keys(en))
      for (const key of Object.keys(en) as (keyof Words)[]) {
        expect(WORDS[language][key].trim()).toBe(WORDS[language][key])
        expect(WORDS[language][key]).not.toBe('')
        expect(`${language}.${key} ${holes(WORDS[language][key])}`).toBe(`${language}.${key} ${holes(en[key])}`)
      }
      expect(LABELS[language].every(Boolean)).toBe(true)
    }
    for (const language of LANGUAGES.filter((one) => one !== 'en')) {
      const same = (Object.keys(en) as (keyof Words)[]).filter((key) => WORDS[language][key] === en[key])
      // "Version" and "1 error" are the same word in some of them
      expect(same.filter((key) => !['version', 'partVersion', 'page', 'partPage', 'oneError'].includes(key))).toEqual([])
    }
  })
  test('hindi and arabic are written in their own letters', () => {
    for (const key of Object.keys(en) as (keyof Words)[]) {
      expect(WORDS.hi[key]).toMatch(/\p{Script=Devanagari}/u)
      expect(WORDS.ar[key]).toMatch(/\p{Script=Arabic}/u)
    }
  })
  test('the first wish that is one of ours counts', () => {
    expect(languageOf('de-AT')).toBe('de')
    expect(languageOf('', null, 'FR_ca')).toBe('fr')
    expect(languageOf('nl', 'es-MX')).toBe('es')
    expect(languageOf('nl', undefined)).toBe('en')
    expect(languageOf('english')).toBe('en')
  })
})

describe('the colour', () => {
  test('black or white on it, whichever has more contrast', () => {
    const contrast = (a: string, b: string) => {
      const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number]
      return (light + 0.05) / (dark + 0.05)
    }
    for (const color of ['#00796b', '#ffd54a', '#ff0000', '#777777', '#767676', '#ffffff', '#000000', '#1e90ff', '#2dd4bf']) {
      const best = contrast('#ffffff', color) >= contrast('#000000', color) ? '#fff' : '#000'
      expect(`${color} ${textOn(color)}`).toBe(`${color} ${best}`)
      expect(contrast(best === '#fff' ? '#ffffff' : '#000000', color)).toBeGreaterThan(4.5)
    }
  })
})
