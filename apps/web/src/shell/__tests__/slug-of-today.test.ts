import { describe, expect, test } from 'bun:test'
import { bySlug, withSlug } from '../slug-of-today'

const acme = { slug: 'acme', formerSlugs: ['acme-dev', 'acme-old'] }
const globex = { slug: 'acme-old' }

describe('the organisation that an address means', () => {
  test('is the one with the URL name, else the one that had it before', () => {
    expect(bySlug([acme], 'acme')).toBe(acme)
    expect(bySlug([acme], 'acme-dev')).toBe(acme)
    expect(bySlug([acme], 'globex')).toBeUndefined()
    for (const none of [undefined, null, '']) expect(bySlug([acme], none)).toBeUndefined()
    expect(bySlug(undefined, 'acme')).toBeUndefined()
  })

  test('whoever has the name today goes before whoever had it once', () => {
    expect(bySlug([acme, globex], 'acme-old')).toBe(globex)
  })
})

describe('the same address with the URL name of today', () => {
  const now = (address: string) => withSlug('acme', new URL(address, 'https://app.test'))

  test('changes the name only and keeps the rest to the letter', () => {
    expect(now('/o/acme-dev/agents/w/1?route=projects%2Fproject%2Facme-dev&thread=t1#acme-dev')).toBe('/o/acme/agents/w/1?route=projects%2Fproject%2Facme-dev&thread=t1#acme-dev')
    expect(now('/o/acme-dev')).toBe('/o/acme')
    expect(now('/shared/acme-dev/doc/1?c=2')).toBe('/shared/acme/doc/1?c=2')
    expect(now('/answer/acme-dev/1')).toBe('/answer/acme/1')
  })

  test('an address without an organisation stays', () => {
    expect(now('/account/profile?o=acme-dev')).toBe('/account/profile?o=acme-dev')
  })
})
