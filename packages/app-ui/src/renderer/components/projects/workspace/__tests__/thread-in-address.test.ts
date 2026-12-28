/** The thread that an address names is taken out of it, and nothing else is. */
import { expect, test } from 'bun:test'
import { addressWithoutThread } from '../thread-in-address'

test('the thread goes out of the address, the project and everything else stay', () => {
  expect(addressWithoutThread('http://app.test/o/acme/agents/w/w1?route=projects%2Fproject%2Fp1&thread=t%201#end')).toBe('http://app.test/o/acme/agents/w/w1?route=projects%2Fproject%2Fp1#end')
  expect(addressWithoutThread('http://app.test/o/acme/agents/w/w1?thread=t1&thread=t2')).toBe('http://app.test/o/acme/agents/w/w1')
  expect(addressWithoutThread('http://app.test/o/acme/agents/w/w1?route=x')).toBe('http://app.test/o/acme/agents/w/w1?route=x')
})
