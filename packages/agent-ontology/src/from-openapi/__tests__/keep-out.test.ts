/** Whether the address of a file holds a key. What is taken out of examples is in `curl.test.ts` and `postman.test.ts`. */
import { expect, test } from 'bun:test'
import { keyInAddress } from '../keep-out.ts'

const word = ['Winter', '2027', 'abc'].join('-')

test.each([
  `https://mia:${word}@files.acme.test/ledgerly.json`,
  `https://${word}@files.acme.test/ledgerly.json`,
  `https://files.acme.test/ledgerly.json?token=${word}`,
  `https://files.acme.test/ledgerly.json?version=3&api_key=${word}`,
  `https://files.acme.test/ledgerly.json?X-Amz-Signature=${word}`,
  `https://files.acme.test/ledgerly.json?sv=2027-01-01&sig=${word}`,
  `https://files.acme.test/ledgerly.json#access_token=${word}`,
  `  https://files.acme.test/ledgerly.json?code=${word}  `,
])('%s holds a key', (address) => { expect(keyInAddress(address)).toBe(true) })

test.each([
  'https://files.acme.test/ledgerly.json',
  'https://files.acme.test/ledgerly.json?version=3.1&lang=en',
  'https://files.acme.test/ledgerly.json?token=',
  'https://files.acme.test/ledgerly.json#/paths/~1refunds',
  'https://files.acme.test/3f2a9c1be07d4456a8b1c9d2e3f4a5b6c7d8e9f0/ledgerly.json',
  'https://files.acme.test/ledgerly.json?page_token=2',
  'files.acme.test/ledgerly.json',
  'no address at all',
  '',
])('"%s" holds none', (address) => { expect(keyInAddress(address)).toBe(false) })
