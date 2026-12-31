import { describe, expect, test } from 'bun:test'
import { listOf, ownAddresses, readAddress } from '../addresses.ts'

describe('an address that a customer allows', () => {
  test('is a name, a domain below which all are allowed, or a name with a port', () => {
    const good: Array<[string, string]> = [
      ['crm.acme.example', 'crm.acme.example'], [' CRM.Acme.Example ', 'crm.acme.example'], ['https://crm.acme.example/', 'crm.acme.example'], ['*.acme.example', '*.acme.example'], ['db.acme.example:5432', 'db.acme.example:5432'],
      ['kundé.acme.example', 'xn--kund-epa.acme.example'], ['*.acme.example:8443', '*.acme.example:8443'], ['acme.example.', 'acme.example'],
    ]
    for (const [text, address] of good) expect([text, readAddress(text)]).toEqual([text, { address }])
  })

  test('is never a number, a name inside of a network, a path, or half of the internet', () => {
    const bad = ['', '10.0.0.1', '10.0.0.1:443', '169.254.169.254', '2130706433', '0x7f.1', '[::1]', '[fd00::1]:443', 'localhost', 'postgres', '*', '*.*', '*.com', '*.co.uk', '*.com.au', 'a.*.example', 'https://x.example/path', 'x.example/path', 'x.example:0', 'x.example:70000', 'x.example:http',
      'user@x.example', 'x..example', '-x.example', `${'a'.repeat(64)}.example`, 'a b.example', 'x.example,y.example', 'x.example\ny.example', 'x.example?y', 'x.example#y']
    for (const text of bad) expect([text, 'problem' in readAddress(text)]).toEqual([text, true])
  })
})

test('what a Runtime needs by itself stands in the list, each once, and the list is the same whoever added what first', () => {
  const own = ownAddresses({
    studioAddress: 'https://app.example.com', region: { buckets: { address: 'https://s3.eu-central-1.example.net', usersAddress: '', region: 'eu-central-1', access: { accessKeyId: '', secretAccessKey: '' } }, copies: { buckets: { address: 'https://copies.example.org:8443', usersAddress: '', region: 'eu-north-1', access: { accessKeyId: '', secretAccessKey: '' } } } },
    signIn: { issuer: 'https://login.acme.example/tenant', hosts: ['login.acme.example', 'keys.acme.example:8443'] },
  })
  expect(own).toEqual([{ address: 'app.example.com', why: 'studio' }, { address: 's3.eu-central-1.example.net', why: 'files' }, { address: 'copies.example.org:8443', why: 'copies' }, { address: 'login.acme.example', why: 'sign_in' }, { address: 'keys.acme.example:8443', why: 'sign_in' }])
  expect(listOf(own, ['z.example', 'a.example', 'login.acme.example'])).toEqual(listOf(own, ['a.example', 'z.example']))
  expect(ownAddresses({ studioAddress: 'http://localhost:4100', region: { buckets: null, copies: { folder: '/tmp/copies' } }, signIn: null })).toEqual([{ address: 'localhost:4100', why: 'studio' }])
})
