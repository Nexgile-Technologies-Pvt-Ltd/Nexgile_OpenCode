/** The end of a name that is shown whole, because another name in the list is its beginning. */
import { describe, expect, test } from 'bun:test'
import { endsApart, restOfName } from '../names-apart'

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

describe('what a row shows of the short name of one of two documents with one title', () => {
  test('nothing where the title says it already, else what comes after that', () => {
    expect([restOfName('Checkout service', 'checkout-service'), restOfName('Checkout service', 'checkout-service-2'), restOfName(' checkout  SERVICE', 'checkout-service-design')]).toEqual(['', ' (…-2)', ' (…-design)'])
  })

  test('all of a name that has nothing of the title, and the last letters of a long one', () => {
    expect([restOfName('Checkout', 'pay-here'), restOfName('سلة', 'basket-2')]).toEqual([' (pay-here)', ' (basket-2)'])
    // the name of a very long title is cut, so that it does not begin with all that the title says
    const title = 'A customer who has no account gives back a part of an order in a shop'
    expect(restOfName(title, 'a-customer-who-has-no-account-gives-back-a-part-of-an-order-in-2')).toBe(' (…art-of-an-order-in-2)')
  })
})
