import { expect, test } from 'bun:test'
import { webhookAddress, webhookHost } from '../address.ts'

const read = (text: string, plain = false): string => {
  const url = webhookAddress(text, { plain })
  return typeof url === 'string' ? url : url.href
}

test('an address is written in one way, whatever a person writes', () => {
  expect(read(' HTTPS://ERP.Acme.test/Agents ')).toBe('https://erp.acme.test/Agents')
  expect(read('https://erp.acme.test')).toBe('https://erp.acme.test/')
  expect(read('https://erp.acme.test:443/a')).toBe('https://erp.acme.test/a')
  expect(read('https://erp.acme.test:8443/a/../b')).toBe('https://erp.acme.test:8443/b')
  expect(read('https://bücher.test/a')).toBe('https://xn--bcher-kva.test/a')
  expect(read('https://[2001:DB8::1]/a')).toBe('https://[2001:db8::1]/a')
  // an address of numbers, written so that nobody sees which one it is
  expect(read('https://2130706433/')).toBe('https://127.0.0.1/')
  expect(read('http://localhost:9000/a', true)).toBe('http://localhost:9000/a')
})

test('what is no address of a program is refused, and says why', () => {
  for (const text of ['', 'erp.acme.test', 'ftp://erp.acme.test/', 'https://', 'https://a b.test/', 'https://erp.acme.test/a b', 'https://erp.acme.test/\u202ea', 'https://*.acme.test/', 'https://erp..test/', 'https://erp.acme.test./', `https://erp.acme.test/${'a'.repeat(2000)}`, 'javascript:alert(1)'])
    expect([text, read(text, true)]).toEqual([text, 'no_address'])
  expect(read('http://erp.acme.test/')).toBe('not_https')
  for (const text of ['https://user@erp.acme.test/', 'https://:word@erp.acme.test/']) expect(read(text)).toBe('has_login')
  for (const text of ['https://erp.acme.test/?key=1', 'https://erp.acme.test/?', 'https://erp.acme.test/#a']) expect(read(text)).toBe('has_question')
})

test('what follows a "?" is taken where it is kept as a secret, and what follows a "#" never is', () => {
  const kept = (text: string) => {
    const url = webhookAddress(text, { takesQuestion: true })
    return typeof url === 'string' ? url : url.href
  }
  expect(kept('https://erp.acme.test/a?code=1&b=%20')).toBe('https://erp.acme.test/a?code=1&b=%20')
  for (const text of ['https://erp.acme.test/a#b', 'https://erp.acme.test/a?code=1#b', 'https://erp.acme.test/a#']) expect([text, kept(text)]).toEqual([text, 'has_mark'])
  expect(kept('https://user:word@erp.acme.test/a?code=1')).toBe('has_login')
})

test('a host is its name alone, and its port when it is another one', () => {
  expect(webhookHost(' ERP.acme.test ')).toBe('erp.acme.test')
  expect(webhookHost('erp.acme.test:443')).toBe('erp.acme.test')
  expect(webhookHost('erp.acme.test:8443')).toBe('erp.acme.test:8443')
  for (const text of ['', '*', '*.acme.test', '.acme.test', 'erp.acme.test.', 'https://erp.acme.test', 'erp.acme.test/a', 'user@erp.acme.test', 'erp.acme.test?a', 'erp.acme.test#a', 'erp acme', 'erp.acme.test:99999', 'a\\b']) expect([text, webhookHost(text)]).toEqual([text, null])
})
