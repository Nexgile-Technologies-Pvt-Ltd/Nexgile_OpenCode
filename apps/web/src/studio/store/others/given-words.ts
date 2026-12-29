/** The words for projects that go from one organisation to others (LIB-4, docs/agents/given-projects.md): what the program found, the licences, and why something was refused. */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import { StudioGivenRefusal, type StudioGivenLicence, type StudioGivenNote, type StudioGivenReportKind, type StudioGivenStop, type StudioGivingVersion } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { codeOf, detailNumber, detailsOf, detailString, reasonOf } from '../../../shell/errors'
import { personWords, storeProblem, type StoreProblem } from '../store-words'

/** Why a project stays here. */
export const STOP_WORDS: Readonly<Record<StudioGivenStop['code'], string>> = {
  mistake: 'studio.gift.stop.mistake', secret: 'studio.gift.stop.secret', address: 'studio.gift.stop.address', person: 'studio.gift.stop.person', program: 'studio.gift.stop.program',
  unseen: 'studio.gift.stop.unseen', order: 'studio.gift.stop.order', licence: 'studio.gift.stop.licence', other_project: 'studio.gift.stop.otherProject', closed_file: 'studio.gift.stop.closedFile',
  few_tests: 'studio.gift.stop.fewTests', no_test: 'studio.gift.stop.noTest', failing_test: 'studio.gift.stop.failingTest',
}
/** What the person at Nexgile who reads it looks at. */
export const NOTE_WORDS: Readonly<Record<StudioGivenNote['code'], string>> = {
  warning: 'studio.gift.note.warning', tests_not_run: 'studio.gift.note.testsNotRun', past_people: 'studio.gift.note.pastPeople', account: 'studio.gift.note.account', phone: 'studio.gift.note.phone',
  order_in_test: 'studio.gift.note.orderInTest', changes: 'studio.gift.note.changes', web: 'studio.gift.note.web', system: 'studio.gift.note.system', row_without_test: 'studio.gift.note.rowWithoutTest',
  maybe_no_test: 'studio.gift.note.maybeNoTest', office_file: 'studio.gift.note.officeFile',
}
/** The place of something beside the files. */
export const BESIDE_WORDS: Readonly<Record<string, string>> = { title: 'studio.projects.title', description: 'studio.store.putIn.description', note: 'studio.store.note.new' }

/** The name of a licence is the same in every language; what it lets somebody do is not. */
export const LICENCE_WORDS: Readonly<Record<StudioGivenLicence, { name: string; about: string }>> = {
  'CC0-1.0': { name: 'CC0 1.0', about: 'studio.gift.licence.cc0' },
  MIT: { name: 'MIT', about: 'studio.gift.licence.mit' },
  'Apache-2.0': { name: 'Apache 2.0', about: 'studio.gift.licence.apache' },
  'CC-BY-4.0': { name: 'CC BY 4.0', about: 'studio.gift.licence.ccBy' },
}

export const REPORT_WORDS: Readonly<Record<StudioGivenReportKind, string>> = {
  secret: 'studio.gift.report.kind.secret', person: 'studio.gift.report.kind.person', harmful: 'studio.gift.report.kind.harmful', licence: 'studio.gift.report.kind.licence',
  wrong: 'studio.gift.report.kind.wrong', other: 'studio.gift.report.kind.other',
}

const REASONS: Readonly<Record<string, string>> = {
  not_allowed: 'studio.gift.refused.notAllowed', withdrawn: 'studio.gift.refused.withdrawn', not_approved: 'studio.gift.refused.notApproved', waiting: 'studio.gift.refused.waiting', nothing_new: 'studio.gift.refused.nothingNew',
  personal_space: 'studio.gift.refused.personalSpace', own_work: 'studio.gift.refused.ownWork', taken_back: 'studio.gift.refused.takenBack', answered: 'studio.gift.refused.answered', decided: 'studio.gift.refused.decided',
}
const LIMITS: Readonly<Record<string, string>> = {
  studio_given_projects: 'studio.gift.refused.projects', studio_given_bytes: 'studio.gift.refused.bytes', studio_given_check: 'studio.gift.refused.check', studio_given_reports: 'studio.gift.refused.reports',
}

/** The places for which a project did not go out. Null: it was something else. */
export function givenRefusalOf(error: unknown): StudioGivenRefusal | null {
  if (codeOf(error) !== 'validation_failed') return null
  return StudioGivenRefusal.safeParse(detailsOf(error)).data ?? null
}

/** Why the service refused, by the reason and never by its English sentence. */
export function givenProblem(t: TFunction | null, error: unknown): StoreProblem {
  const code = codeOf(error)
  const refused = (key: string, values?: StoreProblem['values']): StoreProblem => ({ key, ...(values && { values }), isRefusal: true })
  const reason = REASONS[reasonOf(error) ?? '']
  if (code === 'conflict' && reason) return refused(reason, { number: detailNumber(error, 'number') ?? '' })
  const limit = code === 'limit_reached' ? LIMITS[detailString(error, 'limit') ?? ''] : undefined
  if (limit) return refused(limit, { max: formatNumber(detailNumber(error, 'max') ?? 0) })
  const refusal = givenRefusalOf(error)
  if (refusal) return refused('studio.gift.refused.found', { count: refusal.total, number: formatNumber(refusal.total) })
  return storeProblem(t, error)
}

export const sentWords = (t: TFunction, version: Pick<StudioGivingVersion, 'sentBy'>, date: string): string => t('studio.gift.sentBy', { name: written(personWords(t, version.sentBy)), date })
