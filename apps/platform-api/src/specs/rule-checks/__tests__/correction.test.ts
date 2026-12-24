import { describe, expect, test } from 'bun:test'
import { changedWords, rightWords } from '../correction.ts'

describe('what is right, as the text of a rule', () => {
  test('one line of plain words, without the id the rule has', () => {
    expect(rightWords('  REQ-BIL-014: A refund above 500 euros needs a second person. ', 'REQ-BIL-014')).toBe('A refund above 500 euros needs a second person.')
    expect(rightWords('A refund\n\nneeds a second\tperson.', 'REQ-BIL-014')).toBe('A refund needs a second person.')
    // an id that is another rule's is part of what they say
    expect(rightWords('REQ-BIL-020: applies here too', 'REQ-BIL-014')).toBe('REQ-BIL-020: applies here too')
    expect(rightWords('REQ-BIL-020: applies here too', null)).toBe('REQ-BIL-020: applies here too')
    // the name of a folder in the code is no bold word, also when the words are read again
    expect(rightWords('The name __markers__ is **never** allowed.', null)).toBe('The name __markers__ is never allowed.')
    expect(rightWords('The name __markers__ is never allowed.', null)).toBe('The name __markers__ is never allowed.')
  })
})

describe('the words that differ', () => {
  const change = (before: string, after: string) => {
    const c = changedWords(before, after)
    return c && [before.slice(c.from, c.to), c.text, before.slice(0, c.from) + c.text + before.slice(c.to)]
  }

  test('a number, a word in the middle, the end', () => {
    expect(change('At most 5 tries a day.', 'At most 7 tries a day.')).toEqual(['5', '7', 'At most 7 tries a day.'])
    expect(change('Invoices go out by post.', 'Invoices go out by email.')).toEqual(['post.', 'email.', 'Invoices go out by email.'])
    expect(change('A refund needs a second person.', 'Every refund needs one person.')).toEqual(['A refund needs a second', 'Every refund needs one', 'Every refund needs one person.'])
  })

  test('words that only come or only go', () => {
    expect(change('Refunds need a person.', 'Refunds need a second person.')).toEqual(['', 'second ', 'Refunds need a second person.'])
    expect(change('Refunds need a second person.', 'Refunds need a person.')).toEqual(['second ', '', 'Refunds need a person.'])
    expect(change('Refunds are free', 'Refunds are free in May')).toEqual(['', ' in May', 'Refunds are free in May'])
    expect(change('free', '')).toEqual(['free', '', ''])
  })

  test('a word that repeats, other spaces, the same words', () => {
    expect(change('one two two three', 'one two three')?.[2]).toBe('one two three')
    expect(change('one two three', 'one two two three')?.[2]).toBe('one two two three')
    expect(changedWords('At  most 5', 'At most 5')).toBeNull()
    expect(changedWords('At most 5', 'At most 5')).toBeNull()
  })
})
