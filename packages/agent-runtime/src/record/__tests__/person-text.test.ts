/** A name, an address and a number, in the ways in which people and systems write them (RTM-8, #1637). All made up. */
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import { personText, textsIn, TextTooShort } from '../person-text.ts'

const isFound = (text: string, value: Json): boolean => textsIn([personText(text)], value).length === 1

describe('a text of a person', () => {
  test.each<[string, Json]>([
    ['Ada Example', 'ADA EXAMPLE'],
    ['Ada Example', 'Dear Ada\n  Example, your letter'],
    ['Ada Example', 'Ada Examples letter'],
    ['Ada Example', '**Ada** _Example_'],
    ['Ada Example', { from: { name: 'Ada-Example' } }],
    ['Ada Example', [[['x', { deep: ['ada example'] }]]]],
    ['Ada Example', { 'Ada Example': 3 }],
    ['ada@example.test', 'to: <Ada@Example.Test>'],
    ['Élodie Müller', 'ELODIE MULLER'],
    ['Elodie Muller', 'Élodie Mu\u0308ller'],
    ['Großstraße', 'GROSSSTRASSE 4'],
    ['Søren Đorić', 'Soren Doric'],
    ['Οδυσσέας', 'ΟΔΥΣΣΕΑΣ'],
    ['Ada', '\uff21\uff24\uff21'],
    ['Ada Example', 'A\u00adda Ex\u200bample'],
    ['ILKER', 'ılker'],
    ['ILKER', 'İlker'],
    ['DE89 3704 0044 0532 0130 00', 'DE89370400440532013000'],
    ['DE89370400440532013000', 'IBAN: DE89 3704 0044 0532 0130 00.'],
    ['DE89370400440532013000', 'de89-3704-0044-0532-0130-00'],
    ['+49 170 1234567', '+49 (170) 123-45-67'],
    ['1701234567', '170/1234567'],
    ['104212', 104212],
    ['104212', 'INV104212'],
    ['王芳', '你好,王芳女士'],
    ['محمد علي', 'رسالة لمُحَمَّد علي'],
    ['สมชาย', 'คุณสมชายครับ'],
    ['राम कुमार', 'श्री राम कुमार जी'],
  ])('%p is in %j', (text, value) => {
    expect(isFound(text, value)).toBe(true)
  })

  test.each<[string, Json]>([
    ['Ada Example', 'Ada and an Example'],
    ['Ada', 'Canada'],
    ['Ann Lee', 'Joann Leeds'],
    ['104212', '1042123'],
    ['104212', '9104212'],
    ['राम', 'रीमा'],
    ['Ada Example', null],
    ['Ada Example', true],
  ])('%p is not in %j', (text, value) => {
    expect(isFound(text, value)).toBe(false)
  })

  test('a first and a last name in fields of their own, in any order, and with a second first name', () => {
    expect(isFound('Ada Example', { first: 'Ada', last: 'Example' })).toBe(true)
    expect(isFound('Ada Example', { last: 'EXAMPLE', city: 'Berlin', first: 'Ada Maria' })).toBe(true)
    expect(isFound('Ada Example', { name: 'Example, Ada' })).toBe(true)
    expect(isFound('Ada Example', { name: 'Example, Ada Maria' })).toBe(true)
  })

  test('two other people beside each other are not one, nor two words of a letter', () => {
    expect(isFound('Ada Example', { buyer: 'Ada Smith', seller: 'Tom Example' })).toBe(false)
    expect(isFound('Ada Example', { first: 'Ada', letter: `An example ${'of a long letter '.repeat(10)}` })).toBe(false)
    expect(isFound('Ada Example', { one: { first: 'Ada' }, two: { last: 'Example' } })).toBe(false)
    expect(isFound('Ada Example', ['Ada', 'Example'])).toBe(false)
  })

  test('in JSON that a system wrote into a text', () => {
    expect(isFound('Ada Example', { body: JSON.stringify({ customer: { first: 'Ada', last: 'Example' } }) })).toBe(true)
    expect(isFound('Élodie', ` ["\\u00c9lodie"]`)).toBe(true)
    expect(isFound('Ada Example', '{ this is no JSON, says Ada Example')).toBe(true)
    expect(isFound('Ada Example', '[1, 2')).toBe(false)
  })

  test('the answer names each text that is there', () => {
    const texts = ['Ada Example', 'ada@example.test', '104212'].map(personText)
    expect(textsIn(texts, { note: 'customer 104212', name: 'Ada Example' })).toEqual([0, 2])
    expect(textsIn(texts, {})).toEqual([])
  })

  test('nothing in it is a pattern, and what would be found everywhere is refused', () => {
    expect(isFound('a.b|c*d', 'a b c d')).toBe(true)
    expect(isFound('a.b|c*d', 'axb')).toBe(false)
    for (const text of ['', '.*', 'ab', 'Li', '  7 ', '🙂🙂🙂🙂']) expect(() => personText(text)).toThrow(TextTooShort)
    expect(isFound('王芳', '王芳')).toBe(true)
    expect(() => personText('王')).toThrow(TextTooShort)
  })

  test('a value that is nested deeply, and a long text, take no time', () => {
    let deep: Json = 'Ada Example'
    for (let i = 0; i < 100_000; i++) deep = [deep]
    const from = performance.now()
    expect(isFound('Ada Example', deep)).toBe(true)
    expect(isFound('DE89 3704 0044 0532 0130 00', 'DE89 3704 0044 0532 0130 0 '.repeat(100_000))).toBe(false)
    expect(isFound('Ada Example', 'Ada '.repeat(500_000))).toBe(false)
    expect(performance.now() - from).toBeLessThan(5_000)
  })
})
