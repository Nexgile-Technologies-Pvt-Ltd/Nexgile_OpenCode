/** SCN-7: the four kinds of licences. */
import { describe, expect, it } from 'bun:test'
import { byKind, licenceKind, type LicenceKind } from '../licences.ts'

describe('the kind of a licence', () => {
  const cases: Array<[string, LicenceKind]> = [
    ['MIT', 'permissive'], ['Apache-2.0', 'permissive'], ['BSD-3-Clause', 'permissive'], ['ISC', 'permissive'], ['0BSD', 'permissive'], ['mit', 'permissive'],
    ['LGPL-2.1-only', 'weak'], ['MPL-2.0', 'weak'], ['EPL-2.0', 'weak'], ['CDDL-1.1', 'weak'],
    ['GPL-3.0', 'strong'], ['GPL-2.0-or-later', 'strong'], ['AGPL-3.0-only', 'strong'], ['EUPL-1.2', 'strong'], ['CC-BY-SA-4.0', 'strong'], ['SSPL-1.0', 'strong'],
    // whoever uses it may choose, or has to keep both
    ['MIT OR GPL-3.0-only', 'permissive'], ['(MIT OR GPL-2.0-only)', 'permissive'], ['MIT AND GPL-2.0-only', 'strong'], ['LGPL-2.1-only OR GPL-2.0-only', 'weak'],
    ['MIT AND (LGPL-2.1-only OR GPL-2.0-only)', 'weak'], ['mit or gpl-3.0-only', 'permissive'],
    // AND binds before OR
    ['MIT OR GPL-2.0-only AND AGPL-3.0-only', 'permissive'],
    ['GPL-2.0-only WITH Classpath-exception-2.0', 'weak'], ['GPL-3.0-or-later WITH GCC-exception-3.1', 'weak'], ['GPL-2.0-only WITH something-else', 'strong'],
    ['Apache-2.0 WITH LLVM-exception', 'permissive'],
    // nobody knows: the one that asks for most
    ['', 'unknown'], ['UNLICENSED', 'unknown'], ['SEE LICENSE IN LICENSE.md', 'unknown'], ['Custom', 'unknown'], ['MIT OR', 'unknown'], ['(MIT', 'unknown'], ['MIT GPL-3.0', 'unknown'], ['MIT WITH', 'unknown'], [')', 'unknown'],
    ['MIT AND Custom', 'unknown'], ['MIT OR Custom', 'permissive'],
  ]
  it.each(cases)('%s: %s', (licence, kind) => expect(licenceKind(licence)).toBe(kind))

  it('the one that asks for least comes first', () => {
    expect(['Custom', 'GPL-3.0', 'MIT', 'MPL-2.0'].sort(byKind)).toEqual(['MIT', 'MPL-2.0', 'GPL-3.0', 'Custom'])
  })

  it('a long word from outside takes no time', () => {
    const began = performance.now()
    licenceKind(`${'('.repeat(2_000)}MIT${' OR MIT'.repeat(5_000)}`)
    expect(performance.now() - began).toBeLessThan(500)
  })
})
