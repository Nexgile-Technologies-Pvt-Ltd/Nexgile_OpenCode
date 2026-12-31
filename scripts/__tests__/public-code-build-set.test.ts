/** The set of fingerprints of open projects (SCN-7): the list that people write, licences as registries say them, and what goes into the file. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { compare, readSet } from '../../packages/shared/src/public-code/compare.ts'
import { printsOf, tokensOf } from '../../packages/shared/src/public-code/fingerprints.ts'
import { licenceKind } from '../../packages/shared/src/public-code/licences.ts'
import { SetMaker } from '../public-code/build-set.ts'
import { type Fetched, IS_TEST, licenceOfText, licenceSaid, readList } from '../public-code/sources.ts'

describe('the list', () => {
  test('a registry, a name, a version and a licence; comments and empty lines', () => {
    expect(readList('# head\n\nnpm:lodash\n  npm:@tanstack/query-core@5.1.0  # why\nmaven:org.hibernate:hibernate-core@5.0.0 LGPL-2.1-only\ngo:github.com/spf13/cobra\r\npypi:pylint GPL-2.0-or-later OR MIT # said by them\n')).toEqual([
      { from: 'npm', name: 'lodash' }, { from: 'npm', name: '@tanstack/query-core', version: '5.1.0' }, { from: 'maven', name: 'org.hibernate:hibernate-core', version: '5.0.0', licence: 'LGPL-2.1-only' },
      { from: 'go', name: 'github.com/spf13/cobra' }, { from: 'pypi', name: 'pylint', licence: 'GPL-2.0-or-later OR MIT' },
    ])
  })
  test('a line that is none is named with its number', () => {
    for (const line of ['lodash', 'gem:rails', 'npm:', 'npm: lodash', 'NPM:lodash', 'npm:@scope', 'npm:a@']) expect(() => readList(`npm:lodash\n${line}`)).toThrow('Line 2 of the list')
  })
  test('the list of this repository can be read, names nothing twice, and has all kinds of licences and languages', () => {
    const list = readList(readFileSync(join(import.meta.dir, '../public-code/projects.txt'), 'utf8'))
    const names = list.map((w) => `${w.from}:${w.name}`)
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([])
    expect(new Set(list.map((w) => w.from)).size).toBe(5)
    expect(list.length).toBeGreaterThan(150)
    for (const w of list) if (w.licence) expect([w.name, licenceKind(w.licence)]).not.toEqual([w.name, 'unknown'])
  })
})

describe('licences', () => {
  test('as a registry says them', () => {
    for (const [said, is] of [
      ['MIT', 'MIT'], ['(MIT OR GPL-3.0-only)', '(MIT OR GPL-3.0-only)'], ['Apache-2.0 WITH LLVM-exception', 'Apache-2.0 WITH LLVM-exception'], ['The Apache Software License, Version 2.0', 'Apache-2.0'], ['GNU General Public License v2 or later (GPLv2+)', 'GPL-2.0-or-later'],
      ['GNU Lesser General Public License v3 (LGPLv3)', 'LGPL-3.0-only'], ['GNU Affero General Public License v3', 'AGPL-3.0-or-later'], ['Eclipse Public License - v 2.0', 'EPL-2.0'], ['Mozilla Public License 2.0 (MPL 2.0)', 'MPL-2.0'], ['BSD License', 'BSD-3-Clause'],
      ['', null], ['UNKNOWN', null], ['SEE LICENSE IN LICENSE.txt', null], ['Our own words', null], ['x'.repeat(200), null],
    ] as const) expect([said, licenceSaid(said)]).toEqual([said, is])
  })
  test('by the text of the licence, also when it names another one', () => {
    for (const [text, is] of [
      ['Permission is hereby granted, free of charge,\nto any person obtaining a copy of this', 'MIT'], ['GNU GENERAL PUBLIC LICENSE\n   Version 3, 29 June 2007', 'GPL-3.0-only'], ['GNU LESSER GENERAL PUBLIC LICENSE Version 2.1, February 1999', 'LGPL-2.1-only'],
      ['GNU AFFERO GENERAL PUBLIC LICENSE Version 3, 19 November 2007', 'AGPL-3.0-only'], [`Mozilla Public License Version 2.0 ${'.'.repeat(3_000)} GNU General Public License, Version 2.0`, 'MPL-2.0'], ['Apache License Version 2.0, January 2004', 'Apache-2.0'],
      ['Redistribution and use in source and binary forms ... Neither the name of', 'BSD-3-Clause'], ['Redistribution and use in source and binary forms', 'BSD-2-Clause'], ['All rights reserved.', null],
    ] as const) expect([text.slice(0, 40), licenceOfText(text)]).toEqual([text.slice(0, 40), is])
  })
})

test('the tests of a project are left out, and nothing that only sounds like one', () => {
  for (const path of ['test/a.js', 'src/__tests__/a.ts', 'a_test.go', 'src/a.spec.ts', 'tests/test_a.py', 'src/FooTest.java', 'docs/conf.py']) expect([path, IS_TEST.test(path)]).toEqual([path, true])
  for (const path of ['src/latest.js', 'lib/contest.py', 'src/attestation/a.go', 'testing.go', 'src/Protest.java', 'spec.rb']) expect([path, IS_TEST.test(path)]).toEqual([path, false])
})

describe('what goes into the file', () => {
  /** Thirty functions that are not alike: names and numbers do not count. */
  const code = (word: string) => Array.from({ length: 30 }, (_, i) => `export function ${word}${i}(a, b) {\n  if (a > b.${word}${'.next'.repeat(i % 5)}) return b.size${' - a'.repeat(1 + (i % 7))}\n  for (const x of b.${word}All(${'a, '.repeat(i % 4)}${i})) a += x.${word}${'[0]'.repeat(i % 3)}\n  return ${word}Of(a)\n}`).join('\n')
  const project = (name: string, ...files: Array<[string, string]>): Fetched => ({ name, version: '1.0.0', from: 'npm', licence: 'MIT', url: '', files: files.map(([path, text]) => ({ path, text })) })
  test('numbers and names, no code; the same list gives the same file', () => {
    const make = () => {
      const maker = new SetMaker()
      expect(maker.add(project('one', ['a.js', code('alpha')], ['b.min.js', code('beta')], ['notes.md', code('gamma')], ['short.js', 'export const a = 1']))).toBeGreaterThan(20)
      return maker.bytes('2026-12-01')
    }
    const { bytes, ...numbers } = make()
    expect(numbers).toMatchObject({ projects: 1, files: 1, usual: 0 })
    expect(make().bytes).toEqual(bytes)
    const set = readSet(bytes)
    expect(set.files).toEqual([[0, 'a.js']])
    expect(new TextDecoder('latin1').decode(bytes)).not.toMatch(/alphaAll|return|function/)
    // functions that are much alike: what comes back too often stands not in the set, and is not taken for a difference
    const [hit] = compare(printsOf(tokensOf(code('alpha'), 'js')), set)
    expect(hit).toMatchObject({ path: 'a.js', project: { name: 'one' }, to: 148, theirTo: 148 })
    expect(hit!.alike).toBeGreaterThan(85)
  })
  test('what more than six projects share is no sign of a copy, and stays out', () => {
    const maker = new SetMaker()
    const usual = code('usual')
    for (let i = 0; i < 7; i++) maker.add(project(`p${i}`, ['a.js', usual], ['own.js', `// ${i}\n${code('own').split('\n').map((l, n) => (n % 5 === 1 ? l.replace('return', `use(${'x,'.repeat(i)}1); return`) : l)).join('\n')}`]))
    const set = readSet(maker.bytes('2026-12-01').bytes)
    expect(compare(printsOf(tokensOf(usual, 'js')), set)).toEqual([])
    expect(set.count).toBeGreaterThan(0)
  })
  test('a table that repeats itself does not fill the file', () => {
    const maker = new SetMaker()
    const table = `module.exports = [\n${Array.from({ length: 4_000 }, (_, i) => `  { id: ${i}, name: 'n${i}', from: ${i}, to: ${i + 1} },`).join('\n')}\n]`
    expect(maker.add(project('table', ['t.js', table]))).toBeLessThan(200)
  })
})
