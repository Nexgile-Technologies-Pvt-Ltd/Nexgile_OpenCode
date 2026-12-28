/** How the pages for employees look: what the settings take, and what they refuse with a sentence that never repeats the value. */
import { describe, expect, test } from 'bun:test'
import { readValue } from '../settings.ts'
import { LONGEST_ABOUT, MOST_SIGN_CHARACTERS, workSchema } from '../work-look.ts'

const data = (kind: string, bytes: number[]) => `data:image/${kind};base64,${Buffer.from(bytes).toString('base64')}`
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 1]
const WEBP = [...Buffer.from('RIFF1234WEBPVP8 ')]
const read = (value: unknown) => {
  const reading = readValue(workSchema, value)
  return reading.ok ? reading.value : reading.problems.map(({ path, message }) => `${path.join('.')}: ${message}`)
}

describe('the look of the pages for employees', () => {
  test('all of it, a part of it, and nothing', () => {
    const all = { name: 'Größe & Söhne <b>', colour: '#00857a', sign: 'GS', about: { de: 'Die IT betreibt das.', any: 'IT runs this.\nAsk them.' }, contact: 'it-help@acme.test' }
    expect(read(all)).toEqual(all)
    expect(read({})).toEqual({})
    expect(read({ name: '  Acme  ', colour: '#ABCDEF' })).toEqual({ name: 'Acme', colour: '#abcdef' })
    // one text for everybody
    expect(read({ about: 'IT runs this.' })).toEqual({ about: { any: 'IT runs this.' } })
  })

  test('a sign is one or two letters, or a small picture whose bytes are one', () => {
    for (const sign of ['A', 'ÄÖ', '李', '🦊', 'e\u0301b', data('png', PNG), data('jpeg', JPEG), data('webp', WEBP)]) expect(read({ sign })).toEqual({ sign })
    for (const sign of ['ABC', 'A B', '', '\u200b']) expect(read({ sign })).toEqual([expect.stringMatching(/^sign: (?:has more than two letters|is one or two letters, or a picture)$/)])
    const noPicture = 'sign: is no picture that this program knows: PNG, JPEG or WebP, as data:image/png;base64,…'
    for (const sign of [data('png', JPEG), data('svg+xml', [...Buffer.from('<svg onload="x()"/>')]), data('gif', [0x47, 0x49, 0x46]), 'data:text/html;base64,PGI+', 'data:image/png,abc', `${data('png', PNG)}"`, 'data:']) expect(read({ sign })).toEqual([noPicture])
    expect(read({ sign: `data:image/png;base64,${'A'.repeat(MOST_SIGN_CHARACTERS)}` })).toEqual(['sign: is a picture of more than 30 KB'])
    // an address would tell another host who opens the page
    expect(read({ sign: 'https://acme.test/logo.png' })).toEqual(['sign: has more than two letters'])
  })

  test('what is wrong is said with its field, and never with the value', () => {
    expect(read({ name: '', colour: 'teal', about: {}, contact: 'x'.repeat(201), logo: 'x' })).toEqual(['name: is empty', 'colour: is no colour such as "#00857a"', 'about: has no text', 'contact: is longer than 200 characters', 'logo: is not a setting'])
    expect(read({ name: 'x'.repeat(61) })).toEqual(['name: is longer than 60 characters'])
    expect(read({ name: 'Acme\u202eagents' })).toEqual(['name: has signs in it that nobody can see'])
    expect(read({ name: 'Acme\nagents' })).toEqual(['name: has signs in it that nobody can see'])
    expect(read({ about: { deutsch: 'IT' } })).toEqual(['about.deutsch: is not a language, such as de, en or any'])
    expect(read({ about: { de: 'x'.repeat(LONGEST_ABOUT + 1) } })).toEqual([`about.de: is longer than ${LONGEST_ABOUT} characters`])
    expect(read({ about: ['a'] })).toHaveLength(1)
  })
})
