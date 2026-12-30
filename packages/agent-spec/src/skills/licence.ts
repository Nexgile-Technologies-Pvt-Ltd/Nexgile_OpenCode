/**
 * Under which licence a skill of somebody else stands (BLD-7), as far as a program can say it: from the field `license` of its head, a file such as
 * `LICENSE` in its folder, or the one of the repository above it. It is a help for the person who approves, and no advice of a lawyer.
 */

/**
 * - `free`: whoever has it may use it, also in a company. Mostly its name has to stay with it.
 * - `conditions`: it may be used, and whoever changes it, passes it on or offers it as a service has something to keep to.
 * - `forbids`: its words do not let a company use it.
 * - `unknown`: there are words of a licence, and nobody here knows them.
 * - `none`: nothing says that anybody may use it.
 */
export const LICENCE_KINDS = ['free', 'conditions', 'forbids', 'unknown', 'none'] as const
export type LicenceKind = (typeof LICENCE_KINDS)[number]

export interface SkillLicence {
  kind: LicenceKind
  /** How it is called: `MIT`, `Apache-2.0`. Empty: it has no name that is known here. */
  name: string
  /** The file whose words say it, seen from the repository. Null: the head of the skill does, or nothing. */
  file: string | null
}

/** The names of the open list of licences (SPDX) that are known here. Of two that fit at the same place the first one counts, so the narrower ones come first. */
const KNOWN: ReadonlyArray<{ name: string; kind: 'free' | 'conditions' | 'forbids'; /** In the words of the licence itself, on one line. */ words: RegExp; /** As a person writes its name. */ called: RegExp }> = [
  { name: 'BUSL-1.1', kind: 'forbids', words: /business source license 1\.1/i, called: /^(?:busl|bsl|business source)[- ]?(?:license )?(?:v?1\.1)?$/i },
  { name: 'PolyForm-Noncommercial', kind: 'forbids', words: /polyform (?:noncommercial|free trial|strict|internal use) license/i, called: /^polyform[- ](?:noncommercial|strict)/i },
  { name: 'CC-BY-NC', kind: 'forbids', words: /attribution-noncommercial(?:-(?:sharealike|noderivatives|noderivs))? \d\.\d|creativecommons\.org\/licenses\/by-nc/i, called: /^cc[- ]by[- ]nc/i },
  { name: 'CC-BY-SA', kind: 'conditions', words: /attribution-sharealike \d\.\d|creativecommons\.org\/licenses\/by-sa/i, called: /^cc[- ]by[- ]sa/i },
  { name: 'CC-BY-ND', kind: 'conditions', words: /attribution-noderiv(?:ative)?s \d\.\d|creativecommons\.org\/licenses\/by-nd/i, called: /^cc[- ]by[- ]nd/i },
  { name: 'CC-BY-4.0', kind: 'free', words: /(?:^|creative commons )attribution \d\.\d (?:international|unported)|creativecommons\.org\/licenses\/by\//i, called: /^cc[- ]by(?:[- ]\d\.\d)?$/i },
  { name: 'CC0-1.0', kind: 'free', words: /cc0 1\.0 universal|creativecommons\.org\/publicdomain\/zero/i, called: /^cc0/i },
  { name: 'AGPL-3.0', kind: 'conditions', words: /gnu affero general public license/i, called: /^(?:gnu )?(?:agpl|affero)/i },
  { name: 'LGPL', kind: 'conditions', words: /gnu lesser general public license|gnu library general public license/i, called: /^(?:gnu )?(?:lgpl|lesser)/i },
  { name: 'GPL-3.0', kind: 'conditions', words: /gnu general public license version 3/i, called: /^(?:gnu )?gpl[- ]?v?3/i },
  { name: 'GPL-2.0', kind: 'conditions', words: /gnu general public license/i, called: /^(?:gnu )?gpl/i },
  { name: 'SSPL-1.0', kind: 'conditions', words: /server side public license/i, called: /^(?:sspl|server side)/i },
  { name: 'Elastic-2.0', kind: 'conditions', words: /elastic license 2\.0/i, called: /^(?:elastic|elv2)/i },
  { name: 'MPL-2.0', kind: 'conditions', words: /mozilla public license,? version 2\.0/i, called: /^(?:mpl|mozilla)/i },
  { name: 'EPL-2.0', kind: 'conditions', words: /eclipse public license - v 2\.0/i, called: /^(?:epl|eclipse public)/i },
  { name: 'Apache-2.0', kind: 'free', words: /apache license,? version 2\.0/i, called: /^apache/i },
  { name: 'MIT-0', kind: 'free', words: /mit no attribution/i, called: /^mit-0/i },
  { name: 'MIT', kind: 'free', words: /permission is hereby granted, free of charge, to any person obtaining a copy/i, called: /^mit\b/i },
  { name: 'BSD-3-Clause', kind: 'free', words: /redistribution and use in source and binary forms.*neither the name/i, called: /^bsd[- ]3/i },
  { name: 'BSD-2-Clause', kind: 'free', words: /redistribution and use in source and binary forms/i, called: /^bsd/i },
  { name: 'ISC', kind: 'free', words: /permission to use, copy, modify, and\/?(?:or)? distribute this software for any purpose with or without fee is hereby granted, provided/i, called: /^isc\b/i },
  { name: '0BSD', kind: 'free', words: /permission to use, copy, modify, and\/?(?:or)? distribute this software for any purpose/i, called: /^0bsd/i },
  { name: 'Unlicense', kind: 'free', words: /this is free and unencumbered software released into the public domain/i, called: /^(?:the )?unlicense\b/i },
  { name: 'Zlib', kind: 'free', words: /this software is provided 'as-is', without any express or implied warranty/i, called: /^zlib/i },
]
/** Words that take the right away again which stands before them. */
const NO_SALE = /commons clause/i
const NOT_FOR_YOU = [
  /\bproprietary\b|\bconfidential\b/i,
  /\ball rights reserved\b(?!.*\b(?:permission is hereby granted|redistribution and use|licensed under)\b)/i,
  /\b(?:not|never)\b[^.]{0,40}\bfor commercial (?:use|purposes?)\b|\bnon-?commercial (?:use|purposes?) only\b|\bno commercial use\b/i,
  /\b(?:may|must|shall|can) not\b[^.]{0,60}\b(?:use|copy|reproduce|modify)\b[^.]{0,60}\bwithout\b[^.]{0,60}\b(?:permission|consent)\b/i,
]

const onOneLine = (text: string): string => text.replace(/^[ \t]*(?:\/\/|#|\*|>)?[ \t]?/gm, '').replace(/\s+/g, ' ').trim()

/** Of the words of a licence. Null: there are none. */
export function licenceOfWords(text: string): Omit<SkillLicence, 'file'> | null {
  const words = onOneLine(text)
  if (words === '') return null
  // a licence names others further down, so the one that comes first is meant
  const known = KNOWN.map((one) => ({ ...one, at: words.search(one.words) })).filter(({ at }) => at >= 0).sort((a, b) => a.at - b.at)[0]
  if (known?.kind === 'free' && NO_SALE.test(words)) return { kind: 'conditions', name: `${known.name} with Commons Clause` }
  if (known) return { kind: known.kind, name: known.name }
  return NOT_FOR_YOU.some((one) => one.test(words)) ? { kind: 'forbids', name: '' } : { kind: 'unknown', name: '' }
}

/** Of what the head of a skill says: a name, or that a file has all of it. Null: it says nothing that helps. */
export function licenceOfHead(said: string): Omit<SkillLicence, 'file'> | null {
  const words = onOneLine(said)
  if (words === '') return null
  const known = KNOWN.find((one) => one.called.test(words))
  if (known) return { kind: known.kind, name: known.name }
  if (NOT_FOR_YOU.some((one) => one.test(words)) || /^(?:commercial|unlicensed|none|closed)$/i.test(words)) return { kind: 'forbids', name: '' }
  // "Complete terms in LICENSE.txt"
  return /\b(?:licen[cs]e|copying|terms)\b/i.test(words) ? null : { kind: 'unknown', name: words.length <= 60 ? words : '' }
}

const FILE = /^(?:un)?(?:licen[cs]e|copying)(?:[-_.][\w.-]+)?$/i
/** Whether a file with this name holds the words of a licence: `LICENSE`, `LICENSE.txt`, `LICENCE-MIT`, `COPYING`. */
export const isLicenceFile = (path: string): boolean => FILE.test(path.slice(path.lastIndexOf('/') + 1)) && !/\.(?:py|js|mjs|cjs|ts|sh|json|ya?ml)$/i.test(path)

const STRICTER: readonly LicenceKind[] = ['forbids', 'conditions', 'unknown', 'none', 'free']

/**
 * The licence of a skill. `own`: the files with a licence in its folder, `above`: those of the nearest folder above it that has one, both with their
 * words. What stands nearer counts more, and where its head and its own file say two things, the stricter one.
 */
export function licenceOf({ head, own, above }: { head: string; own: ReadonlyArray<readonly [path: string, words: string]>; above: ReadonlyArray<readonly [path: string, words: string]> }): SkillLicence {
  const strictest = (found: SkillLicence[]): SkillLicence | undefined => found.sort((a, b) => STRICTER.indexOf(a.kind) - STRICTER.indexOf(b.kind))[0]
  const inFiles = (files: typeof own): SkillLicence[] => files.flatMap(([file, words]) => { const read = licenceOfWords(words); return read ? [{ ...read, file }] : [] })
  const said = licenceOfHead(head)
  // two licences of which one may choose, as `LICENSE-MIT` and `LICENSE-APACHE`: the freer one
  const choice = (files: typeof own): SkillLicence[] => { const all = inFiles(files); return all.length > 1 && all.every(({ kind }) => kind === 'free' || kind === 'conditions') ? [strictest(all.filter(({ kind }) => kind === 'free')) ?? all[0]!] : all }
  return strictest([...(said ? [{ ...said, file: null }] : []), ...choice(own)]) ?? strictest(choice(above)) ?? { kind: 'none', name: '', file: null }
}
