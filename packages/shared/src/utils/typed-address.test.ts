import { describe, expect, test } from 'bun:test'
import { typedHostAddress, typedSearchAddress } from './typed-address'

describe('an address typed without a scheme', () => {
  test('a public host gets https', () => {
    expect(typedHostAddress('example.com')).toBe('https://example.com')
    expect(typedHostAddress(' shop.example.com:8443/cart?a=1#b ')).toBe('https://shop.example.com:8443/cart?a=1#b')
    expect(typedHostAddress('example.com?q=1')).toBe('https://example.com?q=1')
    expect(typedHostAddress('localhost.example.com')).toBe('https://localhost.example.com')
  })

  test('a host of this machine or its network gets http: development servers have no certificate', () => {
    for (const host of ['localhost', 'localhost:3000', 'LOCALHOST:3000/a', '127.0.0.1:8080/x', '0.0.0.0:5173', '192.168.1.20', '[::1]:3000/', 'shop.localhost:3000', 'printer.local']) {
      expect(typedHostAddress(host)).toBe(`http://${host}`)
    }
  })

  test('words and other schemes are no host', () => {
    for (const typed of ['best pizza', 'localhost of my machine', 'kazoo', '', 'javascript:alert(1)', 'file:///etc/passwd', 'about:blank']) expect(typedHostAddress(typed)).toBeNull()
    expect(typedSearchAddress(' best pizza & beer ')).toBe('https://duckduckgo.com/?q=best%20pizza%20%26%20beer')
  })
})
