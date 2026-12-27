import { describe, expect, test } from 'bun:test'
import { nameFromDomain } from '../domain-name.ts'

describe('nameFromDomain', () => {
  test.each([
    ['northwind.com', 'Northwind'],
    ['acme.co.uk', 'Acme'],
    ['blue-harbour.com.au', 'Blue Harbour'],
    ['mail.contoso.de', 'Contoso'],
    ['co.uk', 'Co'],
    ['3m.com', '3m'],
    ['xn--mller-kva.de', null],
    ['localhost', null],
  ])('%s is called %p', (domain, name) => {
    expect(nameFromDomain(domain)).toBe(name)
  })
})
