/** The word in front of `state` that brings people to the copy that they look at (RDY-7). */
import { expect, test } from 'bun:test'
import { besideOf, signsInBeside } from '../door.ts'

const LABEL = 'abcdefghij0123456789'
const sent = (location: string | null): string | null => {
  const headers = new Headers(location === null ? {} : { location })
  signsInBeside(headers, LABEL)
  return headers.get('location')
}

test('only the way to the sign-in service gets the word, whatever its state looks like', () => {
  const to = 'https://login.customer.test/authorize?redirect_uri=https%3A%2F%2Fx.test%2Fsign-in%2Fcallback&state=look_a%20b%26c%0Ad'
  const url = new URL(sent(to)!)
  expect(url.searchParams.get('state')).toBe(`look_${LABEL}_look_a b&c\nd`)
  // and back again as it was
  expect(besideOf(new URL(`https://x.test/sign-in/callback?${new URLSearchParams({ state: url.searchParams.get('state')!, code: 'ä/+' })}`))).toEqual({ label: LABEL, path: '/sign-in/callback?state=look_a+b%26c%0Ad&code=%C3%A4%2F%2B' })
  for (const other of [null, '/areas?state=1', 'https://elsewhere.test/?state=1', 'https://login.customer.test/authorize?state=1&redirect_uri=https%3A%2F%2Fx.test%2Fmy-connections', 'https://login.customer.test/authorize?redirect_uri=https%3A%2F%2Fx.test%2Fsign-in%2Fcallback'])
    expect(sent(other)).toBe(other)
})

test('whatever else comes back is for the Runtime itself', () => {
  for (const [path, state] of [['/sign-in/callback', 's-1'], ['/sign-in/callback', `look_${LABEL}_`], ['/sign-in/callback', `look_${LABEL.toUpperCase()}_s`], ['/sign-in/callback', 'look_short_s'], ['/areas', `look_${LABEL}_s`]] as const)
    expect(besideOf(new URL(`https://x.test${path}?${new URLSearchParams({ state })}`))).toBeNull()
  expect(besideOf(new URL('https://x.test/sign-in/callback'))).toBeNull()
})
