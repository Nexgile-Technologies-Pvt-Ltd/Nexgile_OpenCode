/** What a test out of a real case is called on the pages, how far it is, and why it waits (docs/agents/case-tests.md). */
import type { Answer, ApiError } from '../api/client.ts'
import { inWords } from '../i18n/in-words.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { areaPath } from '../state/address.ts'
import { visible } from '../ui/outside.ts'

export type CaseTest = Answer<'case_tests.get'>
export type OpenCase = NonNullable<CaseTest['open']>
export type ShownCase = OpenCase['shown']
/** A text in pieces. One with `kind` is made up. */
export type Marks = ShownCase['input'][number]['value']
export type ShownField = ShownCase['input'][number]
export type ListedTest = Answer<'case_tests.list'>['tests'][number]
export type TestState = CaseTest['state']
export const TEST_STATES = ['draft', 'asked', 'agreed', 'sent'] as const satisfies readonly TestState[]

/** The page of one of them, and without it the list of all. */
export const testPath = (area: string, ...test: string[]): string => areaPath(area, 'quality', 'tests', ...test)

export const plainOf = (text: Marks): string => text.map((piece) => piece.text).join('')

/** Why Studio does not have it yet, for whoever could do something about it. */
const WAITS: Readonly<Record<string, TextKey>> = {
  away: 'caseTests.waits.away',
  off: 'caseTests.waits.off',
  stopped: 'caseTests.waits.stopped',
  studio_too_old: 'caseTests.waits.studio_too_old',
  package_unknown: 'caseTests.waits.package_unknown',
  full: 'caseTests.waits.full',
  not_usable: 'caseTests.waits.not_usable',
  classed: 'caseTests.waits.classed',
}
export const waitsText = ({ t }: Pick<Texts, 't'>, why: string): string => (Object.hasOwn(WAITS, why) ? t(WAITS[why]!) : t('caseTests.waits.other', { why: visible(why) }))

/** Somebody whose name is gone has another word for it. */
export const byName = ({ t }: Pick<Texts, 't'>, { by: { name } }: { by: { name: string | null } }): string => (name === null ? t('shell.somebody') : visible(name))

/** Why nothing came of a step, by the reason that the Runtime gives. */
const REFUSED: Readonly<Record<string, TextKey>> = {
  changed: 'caseTests.error.changed',
  own: 'caseTests.error.own',
  off: 'caseTests.error.off',
  is_test: 'caseTests.error.is_test',
  nothing_there: 'caseTests.error.nothing_there',
  not_over: 'caseTests.error.not_over',
  canceled: 'caseTests.error.canceled',
  conversation: 'caseTests.error.conversation',
  asked: 'caseTests.error.asked',
  no_workflow: 'caseTests.error.no_workflow',
  too_much: 'caseTests.error.too_much',
  classed: 'caseTests.error.classed',
  not_looked_at: 'caseTests.error.not_looked_at',
  others_data: 'caseTests.error.others_data',
  refused: 'caseTests.error.refused',
  no_test: 'caseTests.error.no_test',
}
/** Null: the page has no words of its own for it. `more`: what somebody else has said, or what a program found, as it came. */
export function refusalOf({ t }: Pick<Texts, 't'>, { reason, say, message }: Pick<ApiError, 'reason' | 'say' | 'message'>): { text: string; more: string | null } | null {
  if (reason === null || !Object.hasOwn(REFUSED, reason)) return null
  return { text: inWords(t, REFUSED, reason), more: reason === 'refused' ? say : reason === 'no_test' ? message : null }
}
