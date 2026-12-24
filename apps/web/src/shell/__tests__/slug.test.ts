/** WEB-03 step 6: the URL name the create form fills in from the organisation's name. */
import { describe, expect, test } from 'bun:test'
import { isSlugShape, slugFromName, SLUG_MAX_CHARS } from '../slug'

describe('slugFromName', () => {
  test.each([
    ['Example Team abcd1234', 'example-team-abcd1234'],
    ['Acme Dev', 'acme-dev'],
    ['  Acme   Dev  ', 'acme-dev'],
    ['ACME', 'acme'],
    ['Café Crème', 'cafe-creme'],
    ['Straßen Øst', 'strassen-ost'],
    ['R&D / Ops!', 'rd-ops'],
    ['a_b c', 'a-b-c'],
    ['--Acme--', 'acme'],
    ['日本語', ''],
    ['<img src=x onerror=alert(1)>', 'img-srcx-onerroralert1'],
  ])('%s → %s', (name, slug) => {
    expect(slugFromName(name)).toBe(slug)
  })

  test('cut to 40 characters, without a `-` left at the end', () => {
    const slug = slugFromName(`${'a'.repeat(39)} b`)
    expect(slug.length).toBeLessThanOrEqual(SLUG_MAX_CHARS)
    expect(slug).toBe('a'.repeat(39))
    expect(slugFromName('x'.repeat(60))).toBe('x'.repeat(40))
  })

  test('names of letters and spaces give a slug the Slug schema accepts', () => {
    for (const name of ['Example Team abcd1234', 'My Test', 'Team 42', 'Über Labs']) expect(isSlugShape(slugFromName(name))).toBe(true)
  })
})

describe('isSlugShape (PLT-13 Slug)', () => {
  test.each(['ab', '-acme', 'Acme', 'acme-', 'a'.repeat(41), 'ac me', ''])('%s is refused', slug => {
    expect(isSlugShape(slug)).toBe(false)
  })
  test.each(['abc', 'acme-dev', 'a1b', 'a'.repeat(40)])('%s is accepted', slug => {
    expect(isSlugShape(slug)).toBe(true)
  })
})
