/** What the page about the new parts of Studio says of one part (RDY-1), without React. */
import type { TFunction } from 'i18next'
import { AREA_PARTS, STUDIO_GROUPS, type StudioGroup } from '@nexgile/agent-spec/parts'
import { written } from '@nexgile/agent-spec/signs'
import { StudioPartRefusal, type StudioGapsGroup, type StudioPart, type StudioPartStops } from '@nexgile/platform-client'
import { codeOf, detailsOf } from '../../shell/errors'
import { studioProblem, type StudioProblem } from '../studio-errors'
import { whoWords, type Who } from '../who'

export interface PartHere {
  name: StudioGapsGroup
  about: StudioGroup
  now: StudioPart
}

/** In the order of the service. A part that is newer than this page is left out: the page could not say what it is. */
export const partsHere = (parts: readonly StudioPart[]): PartHere[] =>
  parts.flatMap((now) => (Object.hasOwn(STUDIO_GROUPS, now.part) ? [{ name: now.part as StudioGapsGroup, about: STUDIO_GROUPS[now.part as StudioGapsGroup], now }] : []))

/** What the page offers for a part. `no_place`: it is open, and this installation cannot do it. */
export type PartState = 'on' | 'open' | 'closed' | 'no_place'
export const stateOf = ({ isOn, standing, lacks }: StudioPart): PartState => (isOn ? 'on' : standing === 'closed' ? 'closed' : lacks === null ? 'open' : 'no_place')

/** The parts of an area with which a Runtime does the same, by the names that its Console shows. */
export const partsOfRuntime = ({ parts = [] }: StudioGroup): string => parts.map((name) => `“${AREA_PARTS[name].title.en}”`).join(', ')

/** The part as it is now, and why something else came of the press. Null: another error. */
export function refusalOf(error: unknown): StudioPartRefusal | null {
  if (codeOf(error) !== 'conflict') return null
  const said = StudioPartRefusal.safeParse(detailsOf(error))
  return said.success ? said.data : null
}

const nameOf = (t: TFunction, by: Who | null): string => written(whoWords(t, by, t('studio.parts.gone')))

/** "Turned on 30 Dec 2026 by Olivia Owner:", without the reason. */
export const turnedWords = (t: TFunction, { isOn, by, at }: NonNullable<StudioPart['turned']>, dateOf: (at: string) => string): string =>
  t(isOn ? 'studio.parts.turnedOn' : 'studio.parts.turnedOff', { date: dateOf(at), name: nameOf(t, by) })

export const askedWords = (t: TFunction, { by, at }: NonNullable<StudioPart['asked']>, dateOf: (at: string) => string): string =>
  t('studio.parts.asked', { date: dateOf(at), name: nameOf(t, by) })

const OF_REFUSAL = { closed: 'studio.parts.refused.closed', no_place: 'studio.parts.noPlace', open_already: 'studio.parts.refused.openAlready' } as const

/** The words for what a dialog of this page could not do. */
export function partProblem(t: TFunction, error: unknown): { text: string } | StudioProblem {
  const refusal = refusalOf(error)
  if (refusal === null) return studioProblem(error)
  if (refusal.reason !== 'turned') return { text: t(OF_REFUSAL[refusal.reason]) }
  const { turned } = refusal.part
  if (turned === null) return studioProblem(error)
  return { text: t(turned.isOn ? 'studio.parts.refused.turnedOn' : 'studio.parts.refused.turnedOff', { name: nameOf(t, turned.by), reason: written(turned.reason) }) }
}

/** What stops when a part goes off, and what holds all the same: each with a word for one and for many. */
export const WHAT: Readonly<Record<StudioPartStops['stops' | 'holds'][number]['what'], string>> = {
  tokens: 'studio.parts.what.tokens',
  trial: 'studio.parts.what.trial',
  waiting_skills: 'studio.parts.what.waiting_skills',
  waiting_tests: 'studio.parts.what.waiting_tests',
  waiting_tables: 'studio.parts.what.waiting_tables',
  mail_designs: 'studio.parts.what.mail_designs',
  waiting_rules: 'studio.parts.what.waiting_rules',
  hosted_runtime: 'studio.parts.what.hosted_runtime',
  locks: 'studio.parts.what.locks',
  unit_rules: 'studio.parts.what.unit_rules',
  shut_projects: 'studio.parts.what.shut_projects',
  owners_needed: 'studio.parts.what.owners_needed',
  skill_approval: 'studio.parts.what.skill_approval',
  known_answers: 'studio.parts.what.known_answers',
  content_rules: 'studio.parts.what.content_rules',
  severities: 'studio.parts.what.severities',
}
