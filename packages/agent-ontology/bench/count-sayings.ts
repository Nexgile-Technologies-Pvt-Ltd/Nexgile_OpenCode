/** What became of the notes and terms of Lumina Lamps (`sayings.ts`), beside what should have. */
import type { Became, Saying } from '../src/sayings/index.ts'
import { SAID_BEFORE, type SaidBefore } from './sayings.ts'

const DATABASE = /^note:/
/** As the platform hands them over: with the source of a note, and with the place where each of them stands. */
export function sayingOf({ at, about, text, language, also }: SaidBefore, index: number): Saying {
  const [, where] = at.split(':') as [string, string]
  return {
    about: about.includes('.') ? { table: about } : { word: about }, text, since: '2026-11-03', place: `${about} (${index + 1})`, where: DATABASE.test(at) ? `Note on the database “${where}”` : where === 'org' ? 'Term of Specs' : `Term of Specs, project ${where}`,
    ...(language && { language }), ...(also && { also }), ...(DATABASE.test(at) && { source: where }),
  }
}

export interface CountedSayings {
  /** Planted ones that were found, those that were not, and ones that are none. */
  found: string[]
  missed: string[]
  wrong: string[]
  /** About the same word, and taken for two words; and the other way round. */
  apart: string[]
  mixed: string[]
  /** No entry where there should be one, and the other way round. */
  kept: string[]
  notKept: string[]
  /** Nobody could tell whether they say the same. */
  unsure: string[]
}
export function countSayings(said: readonly SaidBefore[], became: readonly Became[]): CountedSayings {
  const counted: CountedSayings = { found: [], missed: [], wrong: [], apart: [], mixed: [], kept: [], notKept: [], unsure: [] }
  const nameOf = (index: number) => `${said[index]!.at} ${said[index]!.about}`
  const firstOf = (index: number) => said.findIndex(({ topic, none }) => topic === said[index]!.topic && !none)
  for (const [index, one] of became.entries()) {
    const right = said[index]!
    if (right.none) { if (one.is !== 'none') counted.notKept.push(nameOf(index)); continue }
    if (one.is === 'none') { counted.kept.push(nameOf(index)); if (right.differs) counted.missed.push(nameOf(index)); continue }
    const to = one.is === 'joins' && 'saying' in one.to ? one.to.saying : index
    const first = firstOf(index)
    if (to !== first) counted[to === index ? 'apart' : 'mixed'].push(to === index ? nameOf(index) : `${nameOf(index)} with ${nameOf(to)}`)
    const isDifferent = one.is === 'joins' && one.says === 'differs'
    if (one.is === 'joins' && one.says === 'unsure') counted.unsure.push(nameOf(index))
    if (right.differs) counted[isDifferent && to === first ? 'found' : 'missed'].push(nameOf(index))
    else if (isDifferent) counted.wrong.push(`${nameOf(index)}: ${one.by ?? '?'}`)
  }
  return counted
}
/** Those that a program reads at all: what stands in a project that only some people see is not. */
export const READ_BEFORE: readonly SaidBefore[] = SAID_BEFORE.filter(({ none }) => none !== 'private')
