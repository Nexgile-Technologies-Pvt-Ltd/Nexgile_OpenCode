/** BLD-7 (#2206): which licence a skill of somebody else has, from its head, its own file, or the one of its repository. */
import { expect, test } from 'bun:test'
import { isLicenceFile, licenceOf, licenceOfHead, licenceOfWords } from '../licence.ts'

const MIT = 'MIT License\n\nCopyright (c) 2026 Acme\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction …\n'
const APACHE = '                                 Apache License\n                           Version 2.0, January 2004\n                        http://www.apache.org/licenses/\n\n   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION\n'
const WORDS: ReadonlyArray<readonly [string, string, string]> = [
  [MIT, 'free', 'MIT'],
  [APACHE, 'free', 'Apache-2.0'],
  ['Copyright 2026 Acme. All rights reserved.\n\nRedistribution and use in source and binary forms, with or without\nmodification, are permitted …\n3. Neither the name of the copyright holder', 'free', 'BSD-3-Clause'],
  ['Redistribution and use in source and binary forms, with or without\nmodification, are permitted', 'free', 'BSD-2-Clause'],
  ['Permission to use, copy, modify, and/or distribute this software for any\npurpose with or without fee is hereby granted, provided that the above', 'free', 'ISC'],
  ['Permission to use, copy, modify, and/or distribute this software for any\npurpose with or without fee is hereby granted.', 'free', '0BSD'],
  ['This is free and unencumbered software released into the public domain.', 'free', 'Unlicense'],
  ['Creative Commons Legal Code\n\nCC0 1.0 Universal', 'free', 'CC0-1.0'],
  ['Attribution 4.0 International\n\n=====', 'free', 'CC-BY-4.0'],
  ['Attribution-ShareAlike 4.0 International', 'conditions', 'CC-BY-SA'],
  ['Attribution-NonCommercial-ShareAlike 4.0 International', 'forbids', 'CC-BY-NC'],
  ['Attribution-NoDerivatives 4.0 International', 'conditions', 'CC-BY-ND'],
  ['                    GNU GENERAL PUBLIC LICENSE\n                       Version 3, 29 June 2007', 'conditions', 'GPL-3.0'],
  ['GNU GENERAL PUBLIC LICENSE\n Version 2, June 1991', 'conditions', 'GPL-2.0'],
  ['GNU AFFERO GENERAL PUBLIC LICENSE\n Version 3, 19 November 2007', 'conditions', 'AGPL-3.0'],
  ['GNU LESSER GENERAL PUBLIC LICENSE', 'conditions', 'LGPL'],
  ['Mozilla Public License Version 2.0', 'conditions', 'MPL-2.0'],
  ['Business Source License 1.1\n\nLicensor: Acme', 'forbids', 'BUSL-1.1'],
  ['PolyForm Noncommercial License 1.0.0', 'forbids', 'PolyForm-Noncommercial'],
  [`"Commons Clause" License Condition v1.0\n\n${MIT}`, 'conditions', 'MIT with Commons Clause'],
  ['© 2026 Acme. All rights reserved.\n\nUse of these materials is governed by your agreement with Acme.', 'forbids', ''],
  ['You may use this for non-commercial purposes only.', 'forbids', ''],
  ['Nobody may copy it. You may not reproduce or use this work without the written permission of Acme.', 'forbids', ''],
  ['The rose licence: be kind to each other and water the roses.', 'unknown', ''],
]
test.each(WORDS.map((one) => [...one] as const))('the words %p', (words, kind, name) => {
  expect(licenceOfWords(words)).toEqual({ kind, name } as never)
})
test('an empty file says nothing', () => expect(licenceOfWords(' \n\n')).toBeNull())

test('the head of a skill: a name, a sentence, or a hint at a file', () => {
  for (const [said, is] of [
    ['MIT', { kind: 'free', name: 'MIT' }], ['MIT License', { kind: 'free', name: 'MIT' }], ['Apache-2.0', { kind: 'free', name: 'Apache-2.0' }], ['Apache 2.0', { kind: 'free', name: 'Apache-2.0' }], ['GPLv3', { kind: 'conditions', name: 'GPL-3.0' }],
    ['CC-BY-NC-4.0', { kind: 'forbids', name: 'CC-BY-NC' }], ['CC BY 4.0', { kind: 'free', name: 'CC-BY-4.0' }], ['Proprietary. LICENSE.txt has complete terms', { kind: 'forbids', name: '' }], ['UNLICENSED', { kind: 'forbids', name: '' }],
    ['The Unlicense', { kind: 'free', name: 'Unlicense' }], ['Complete terms in LICENSE.txt', null], ['', null], ['Rose 1.0', { kind: 'unknown', name: 'Rose 1.0' }], ['mitigation', { kind: 'unknown', name: 'mitigation' }],
  ] as const) expect([said, licenceOfHead(said)]).toEqual([said, is as never])
})

test('files that hold a licence are known by their names', () => {
  expect(['LICENSE', 'LICENSE.txt', 'licence.md', 'LICENSE-MIT', 'COPYING', 'a/b/License', 'UNLICENSE', 'COPYING.LESSER'].filter((path) => !isLicenceFile(path))).toEqual([])
  expect(['README.md', 'license.py', 'licenses/list.md', 'LICENSE.json', 'my-license', 'licensee.md'].filter(isLicenceFile)).toEqual([])
})

test('what stands nearer counts more, and of two words in one place the stricter one', () => {
  const [mit, apache, own] = [['LICENSE', MIT], ['LICENSE', APACHE], ['skills/x/LICENSE.txt', 'All rights reserved.']] as const
  expect(licenceOf({ head: '', own: [], above: [mit] })).toEqual({ kind: 'free', name: 'MIT', file: 'LICENSE' })
  expect(licenceOf({ head: 'Apache-2.0', own: [], above: [mit] })).toEqual({ kind: 'free', name: 'Apache-2.0', file: null })
  expect(licenceOf({ head: 'Complete terms in LICENSE.txt', own: [own], above: [mit] })).toEqual({ kind: 'forbids', name: '', file: 'skills/x/LICENSE.txt' })
  expect(licenceOf({ head: 'MIT', own: [own], above: [mit] })).toMatchObject({ kind: 'forbids', file: 'skills/x/LICENSE.txt' })
  expect(licenceOf({ head: 'MIT', own: [['x/LICENSE', 'Water the roses.']], above: [] })).toMatchObject({ kind: 'unknown' })
  expect(licenceOf({ head: '', own: [], above: [] })).toEqual({ kind: 'none', name: '', file: null })
  // one may choose between these two
  expect(licenceOf({ head: '', own: [], above: [['LICENSE-GPL', 'GNU GENERAL PUBLIC LICENSE'], ['LICENSE-MIT', MIT]] })).toMatchObject({ kind: 'free', name: 'MIT' })
  expect(licenceOf({ head: '', own: [], above: [['LICENSE-APACHE', APACHE], ['LICENSE-MIT', MIT]] })).toMatchObject({ kind: 'free' })
  expect(licenceOf({ head: '', own: [apache], above: [own] })).toMatchObject({ kind: 'free', name: 'Apache-2.0' })
})
