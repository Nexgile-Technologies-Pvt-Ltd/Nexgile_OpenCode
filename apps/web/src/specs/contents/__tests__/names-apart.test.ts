/** The end of a name that is shown whole, because another name in the list is its beginning. */
import { describe, expect, test } from 'bun:test'
import { endsApart } from '../names-apart'

const endsOf = (...names: string[]) => Object.fromEntries(endsApart(names))

describe('names that begin alike', () => {
  test('a page and its summary: the summary keeps its end', () => {
    expect(endsOf('Returning things from a phone', 'Returning things from a phone on one page')).toEqual({ 'Returning things from a phone on one page': ' on one page' })
  })

  test('the longest name before it counts, whatever the order', () => {
    expect(endsOf('Returns on one page 2', 'Returns', 'Returns on one page')).toEqual({ 'Returns on one page 2': ' 2', 'Returns on one page': ' on one page' })
  })

  test('only whole words, not a part of one, nor the name itself twice', () => {
    expect(endsOf('Return', 'Returns', 'Returns')).toEqual({})
  })

  test('an end that is a sentence of its own is cut off as before', () => {
    expect(endsOf('Returns', 'Returns of things that nobody bought here')).toEqual({})
  })

  test('nothing, one name, empty names and names of spaces', () => {
    expect(endsOf()).toEqual({})
    expect(endsOf('Returns on one page')).toEqual({})
    expect(endsOf('', ' ', '  ', ' Returns')).toEqual({ '  ': ' ' })
  })
})
