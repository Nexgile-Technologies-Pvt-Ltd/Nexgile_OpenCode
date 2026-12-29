/** The same word with and without its accents: what a text holds beside itself, and what a question asks for. */
import { describe, expect, test } from 'bun:test'
import { accentedWords, baseLetters, letterWays, umlautsAsTwo, umlautWays, withUmlauts } from '../accents.ts'
import { findMarks } from '../highlight.ts'
import { readPassage } from '../passage.ts'
import { readQuestion } from '../words.ts'

describe('the forms of a word', () => {
  test('base letters, of Latin and Greek words only', () => {
    for (const [text, base] of [
      ['Größe', 'Grosse'],
      ['STRAẞE', 'STRASSE'],
      ['crème brûlée à la carte', 'creme brulee a la carte'],
      ['Œuvre, smørrebrød, Łódź, Þór, ılık', 'OEuvre, smorrebrod, Lodz, THor, ilik'],
      ['Nguyễn Văn Đức', 'Nguyen Van Duc'],
      ['παραγγελία', 'παραγγελια'],
      // letters of their own in these scripts
      ['Йод', 'Йод'],
      ['ガイド', 'ガイド'],
      ['हिन्दी', 'हिन्दी'],
      ['plain ASCII, 1.200', 'plain ASCII, 1.200'],
    ] as const) expect([text, baseLetters(text)]).toEqual([text, base])
    // letters written apart, as a Mac has them in file names
    expect(baseLetters('Größe'.normalize('NFD'))).toBe('Grosse')
  })

  test('an umlaut as two letters, and back only where the two letters can be one', () => {
    expect(umlautsAsTwo('Rückerstattung über die Straßenkasse, Änderung')).toBe('Rueckerstattung ueber die Strassenkasse, Aenderung')
    expect(withUmlauts('Rueckerstattung, Groesse, AENDERUNG, Uebergabe')).toBe('Rückerstattung, Grösse, ÄNDERUNG, Übergabe')
    for (const word of ['Steuer', 'neue', 'Quelle', 'Bauer', 'Treue', 'Dauer', 'Feuer']) expect(withUmlauts(word)).toBe(word)
  })

  test('the ways of a question: each word by itself up to three, then all or none', () => {
    expect(letterWays('Größe')).toEqual(['Größe', 'Grosse', 'Groesse'])
    expect(letterWays('café')).toEqual(['café', 'cafe'])
    expect(letterWays('value of a queue')).toEqual(['value of a queue'])
    expect(umlautWays('aktuelle Groesse')).toEqual(['aktuelle Groesse', 'aktülle Groesse', 'aktuelle Grösse', 'aktülle Grösse'])
    expect(umlautWays('Rechnung der Kasse')).toEqual(['Rechnung der Kasse'])
    expect(umlautWays('ueber groesse maenner fuer')).toEqual(['ueber groesse maenner fuer', 'über grösse männer für'])
  })
})

describe('a text', () => {
  test('holds its accented words once more in base letters, each once; a German one needs none for its umlauts', () => {
    expect(accentedWords('Das Café in der Königstraße, das Café', false)).toBe('Cafe Konigstrasse')
    expect(accentedWords('Das Café in der Königstraße', true)).toBe('Cafe')
    expect(accentedWords('Größe und Maß', true)).toBeNull()
    expect(accentedWords('Müller-Straße 4', false)).toBe('Muller-Strasse')
    expect(accentedWords('Plain text — with a dash “and quotes” 請求書', false)).toBeNull()
  })

  test('is read with them; without an accent nothing changes', () => {
    const read = (text: string, whole: 'en' | 'de' | 'fr') => readPassage(text, { whole, org: [] })
    expect(read('The order of the buyer is ready.', 'en').plain).toBeNull()
    expect(read('The café is open.', 'en').plain).toBe('The café is open.\ncafe')
    expect(read('Die Größe der Sendung', 'de').plain).toBeNull()
    expect(read('Le prélèvement est refusé.', 'fr').plain).toBe('Le prélèvement est refusé.\nprelevement refuse')
  })
})

describe('a question', () => {
  const words = (q: string) => readQuestion(q).groups.map((g) => g.words)
  test('asks for each way an accented word is written, and in German for the umlaut behind two letters', () => {
    expect(words('Größe')).toEqual(['Größe', 'Grosse', 'Groesse'])
    expect(words('Groesse')).toEqual(['Groesse'])
    expect(readQuestion('Groesse').german.map((g) => g.words)).toEqual(['Groesse', 'Grösse'])
    // English words with these letters are asked as they are
    expect(readQuestion('value of the queue')).toMatchObject({ groups: [{ words: 'value of the queue' }] })
    // a phrase stays a phrase, and a number keeps its ways
    expect(words('"große Straße"')).toEqual(['"große Straße"', '"grosse Strasse"'])
    expect(words('Gebühr 1.200')).toHaveLength(9)
  })

  test('leaves out what is excluded in each of its forms', () => {
    expect(readQuestion('Preis -Größe').groups).toEqual([{ words: 'Preis', not: ['Größe', 'Grosse', 'Groesse'], runs: null, not_runs: [] }])
    expect(readQuestion('Preis -Groesse').german[0]!.not).toEqual(['Groesse', 'Grösse'])
  })

  test('is marked in the text whichever way the text has it', () => {
    const marks = (q: string, text: string) => findMarks(text, readQuestion(q).marks).map(([a, b]) => text.slice(a, b))
    expect(marks('cafe', 'Das Café schließt.')).toEqual(['Café'])
    expect(marks('Groesse', 'Die Größe zählt.')).toEqual(['Größe'])
    expect(marks('Größe', 'KUNDENGROESSE und GROESSE')).toEqual(['GROESSE'])
    expect(marks('strasse', 'Die Straße, die Strasse')).toEqual(['Straße', 'Strasse'])
    expect(marks('cafe', 'Das Café'.normalize('NFD'))).toEqual(['Café'.normalize('NFD')])
  })
})
