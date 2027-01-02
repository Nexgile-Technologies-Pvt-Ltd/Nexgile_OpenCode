import { describe, expect, test } from 'bun:test'
import { noteWithoutName } from '../settle.ts'

describe('the note of a disagreement without the name of somebody whose account is deleted', () => {
  const right = 'the rule is right as it is.'
  const wrong = 'it is not right, this is: Three days, says Ben Beck.'
  const silent = 'it is not right. What is, they did not say.'

  test('alone, first, in the middle and last of those who said the same; what was said stays', () => {
    expect(noteWithoutName(`Ben Beck: ${right}\nAnna Arndt: ${wrong}`, 'Ben Beck')).toBe(`Someone who has left: ${right}\nAnna Arndt: ${wrong}`)
    expect(noteWithoutName(`Ben Beck, Anna Arndt: ${wrong}`, 'Ben Beck')).toBe(`Someone who has left, Anna Arndt: ${wrong}`)
    expect(noteWithoutName(`Anna Arndt, Ben Beck, Cleo: ${silent}`, 'Ben Beck')).toBe(`Anna Arndt, Someone who has left, Cleo: ${silent}`)
    expect(noteWithoutName(`Anna Arndt, Ben Beck: ${silent}`, 'Ben Beck')).toBe(`Anna Arndt, Someone who has left: ${silent}`)
    // somebody who has another name from today
    expect(noteWithoutName(`Anna Arndt, Ben Beck: ${wrong}`, 'Ben Beck', 'Bea $& New')).toBe(`Anna Arndt, Bea $& New: ${wrong}`)
  })

  test('a name inside of another name, and what a person wrote there, stay', () => {
    for (const note of [`Ben Beckmann, Dr. Ben Beck: ${right}`, `We ask Ben Beck: he knows.\nBen Beck, please look.`, 'Ben Beck', `Ben Beck: ${right} Really.`]) expect(noteWithoutName(note, 'Ben Beck')).toBe(note)
    expect(noteWithoutName(`Ben Beck: ${right}`, '')).toBe(`Ben Beck: ${right}`)
  })

  test('names with a comma, a colon and signs of a pattern or of a replacement', () => {
    for (const name of ['Beck, Ben', 'Dr: Beck', '$& (Ben) [x]*', '贝克', '👩‍💻']) expect(noteWithoutName(`Anna, ${name}: ${wrong}\n${name}: ${right}`, name)).toBe(`Anna, Someone who has left: ${wrong}\nSomeone who has left: ${right}`)
  })

  test('a line that ends in the middle, because the note was too long', () => {
    for (const end of ['', 'the', 'the rule is right as it is', 'it is not right, this is', 'it is not right, this is: Three da', 'it is not right. What is, they']) expect(noteWithoutName(`Anna Arndt: ${right}\nBen Beck: ${end}…`, 'Ben Beck')).toBe(`Anna Arndt: ${right}\nSomeone who has left: ${end}…`)
    for (const line of ['Ben Beck: he knows…', 'Ben Beck…', 'Please ask Ben Beck: the…', ': the…']) expect(noteWithoutName(line, 'Ben Beck')).toBe(line)
  })

  test('a note that is full stays within its length', () => {
    const lines = Array.from({ length: 11 }, () => `Bo: it is not right, this is: ${'😀'.repeat(330)}`).join('\n')
    const without = noteWithoutName(lines, 'Bo')
    expect([Array.from(without).length <= 4000, without.startsWith('Someone who has left: it is')]).toEqual([true, true])
    expect(noteWithoutName('A: '.repeat(1300), 'A')).toBe('A: '.repeat(1300))
  })
})
