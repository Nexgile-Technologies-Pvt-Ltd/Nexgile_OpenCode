/** The thread that an address names is taken out of it, and nothing else is. */
import { expect, test } from 'bun:test'
import { addressWithoutThread, asksForChanges, goalOfAddress, projectOfAddress } from '../thread-in-address'

test('the thread goes out of the address, the project and everything else stay', () => {
  expect(addressWithoutThread('http://app.test/o/acme/agents/w/w1?route=projects%2Fproject%2Fp1&thread=t%201#end')).toBe('http://app.test/o/acme/agents/w/w1?route=projects%2Fproject%2Fp1#end')
  expect(addressWithoutThread('http://app.test/o/acme/agents/w/w1?thread=t1&thread=t2')).toBe('http://app.test/o/acme/agents/w/w1')
  expect(addressWithoutThread('http://app.test/o/acme/agents/w/w1?route=x')).toBe('http://app.test/o/acme/agents/w/w1?route=x')
  expect(addressWithoutThread('http://app.test/o/acme/agents/w/w1?route=x&thread=t1&show=changes')).toBe('http://app.test/o/acme/agents/w/w1?route=x')
})

test('an address asks for the changes of its thread by one word alone', () => {
  expect(['?thread=t1&show=changes', '?thread=t1&show=', '?thread=t1&show=chat', '?thread=t1'].map(asksForChanges)).toEqual([true, false, false, false])
})

test('the project that an address leads to, and whether it asks for its goal', () => {
  const searches = ['?route=projects%2Fproject%2Fp1&thread=t1', '?route=projects/project/p1/files&show=goal', '?route=allSessions/session/p1&show=goal', '?thread=t1', '']
  expect(searches.map(projectOfAddress)).toEqual(['p1', 'p1', null, null, null])
  expect(searches.map(goalOfAddress)).toEqual([null, 'p1', null, null, null])
})
