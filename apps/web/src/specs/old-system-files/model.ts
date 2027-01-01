/** OLD-7: publishing an old system: what the form asks for, what a publishing says of itself, and whether a file is one of them. Pure. */
import {
  OLD_SYSTEM_FILE_LIMITS,
  OLD_SYSTEM_FORMS,
  type OldSystemFileChanges,
  type OldSystemFileRules,
  type OldSystemFilesView,
  type OldSystemForm,
  type OldSystemHolds,
  type OldSystemNowBody,
  type OldSystemPublication,
  type OldSystemPublicationFailure,
  type OldSystemRuleChange,
  type PublishOldSystemBody,
} from '@nexgile/platform-client'
import { formatNumber, lowerCase } from '../../format'
import { codeOf, reasonOf } from '../../shell/errors'
import { figureWords, isCertain } from '../rule-samples/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { holdsWords } from '../../shell/find-words'

type Translate = (key: string, values?: Record<string, unknown>) => string

// ---- the form ----

export interface PublishForm {
  rules: OldSystemFileRules
  /** Null: all. */
  areas: readonly string[] | null
  forms: readonly OldSystemForm[]
}
export const FIRST_FORM: PublishForm = { rules: 'all', areas: null, forms: OLD_SYSTEM_FORMS }

export const FORM_KEYS = {
  pages: 'specs.oldSystemFiles.forms.pages',
  excel: 'specs.oldSystemFiles.forms.excel',
  pdf: 'specs.oldSystemFiles.forms.pdf',
  json: 'specs.oldSystemFiles.forms.json',
} as const satisfies Record<OldSystemForm, string>
export const FORM_HINT_KEYS = {
  pages: 'specs.oldSystemFiles.forms.pagesHint',
  excel: 'specs.oldSystemFiles.forms.excelHint',
  pdf: 'specs.oldSystemFiles.forms.pdfHint',
  json: 'specs.oldSystemFiles.forms.jsonHint',
} as const satisfies Record<OldSystemForm, string>
export const RULES_KEYS = {
  all: 'specs.oldSystemFiles.rules.all',
  confirmed: 'specs.oldSystemFiles.rules.confirmed',
  differs: 'specs.oldSystemFiles.rules.differs',
} as const satisfies Record<OldSystemFileRules, string>
export const RULES_HINT_KEYS = {
  all: 'specs.oldSystemFiles.rules.allHint',
  confirmed: 'specs.oldSystemFiles.rules.confirmedHint',
  differs: 'specs.oldSystemFiles.rules.differsHint',
} as const satisfies Record<OldSystemFileRules, string>

/** With it, or without it; in the order in which they are offered. */
export const toggled = <T extends string>(all: readonly T[], chosen: readonly T[], one: T): T[] => all.filter((x) => (x === one ? !chosen.includes(one) : chosen.includes(x)))

export type FormFault = 'areas' | 'forms'
export const formFault = ({ areas, forms }: PublishForm): FormFault | null => (areas?.length === 0 ? 'areas' : forms.length === 0 ? 'forms' : null)

/** Areas that were chosen and are gone meanwhile are not asked for. */
const areasThere = (areas: PublishForm['areas'], view: Pick<OldSystemFilesView, 'areas'>) => areas && areas.filter((id) => view.areas.some((a) => a.id === id))
export const formOf = (form: PublishForm, view: Pick<OldSystemFilesView, 'areas'>): PublishForm => ({ ...form, areas: areasThere(form.areas, view) })
export const publishBody = ({ rules, areas, forms }: PublishForm): PublishOldSystemBody => ({ rules, areas: areas && [...areas], forms: [...forms] })
/** What is counted while somebody chooses; null: nothing yet. */
export const nowBody = ({ rules, areas }: PublishForm): OldSystemNowBody | null => (areas?.length === 0 ? null : { rules, areas: areas && [...areas] })

/** How many areas "all" are, as the files count them: one without a rule, such as a product above its features, is in none of them. */
export function areasInAll(areas: ReadonlyArray<{ rules: number }>): number {
  const withRules = areas.filter((a) => a.rules > 0).length
  // "the only area" would be wrong beside the others
  return withRules > 1 ? withRules : areas.length
}

/** The areas whose name has these words. */
export function areasFound<T extends { title: string }>(areas: readonly T[], words: string): readonly T[] {
  return words.trim() === '' ? areas : areas.filter((a) => holdsWords(words, a.title))
}
/** So many areas are found by their names more quickly than by looking. */
export const FIND_FROM = 8

// ---- what the files hold ----

/** The figure of the experts, never without its range. */
export function figureLine(figure: OldSystemHolds['figure'], t: Translate): string | null {
  if (!figure) return null
  const words = figureWords(figure)
  return isCertain(figure) ? t('specs.oldSystemFiles.now.figureAll', { share: words.share }) : t('specs.oldSystemFiles.now.figure', { ...words })
}

// ---- what was published ----

export const isWorking = ({ state }: Pick<OldSystemPublication, 'state'>): boolean => state === 'waiting' || state === 'working'

const CHANGE_KEYS = {
  new: 'specs.oldSystemFiles.changes.new',
  words: 'specs.oldSystemFiles.changes.words',
  state: 'specs.oldSystemFiles.changes.state',
  gone: 'specs.oldSystemFiles.changes.gone',
} as const satisfies Record<OldSystemRuleChange, string>
export const ONE_CHANGE_KEYS = {
  new: 'specs.oldSystemFiles.change.new',
  words: 'specs.oldSystemFiles.change.words',
  state: 'specs.oldSystemFiles.change.state',
  gone: 'specs.oldSystemFiles.change.gone',
} as const satisfies Record<OldSystemRuleChange, string>
const CHANGES = ['new', 'words', 'state', 'gone'] as const satisfies readonly OldSystemRuleChange[]
export const changesIn = (changes: OldSystemFileChanges): number => CHANGES.reduce((n, c) => n + changes[c], 0)
/** "14 new, 3 with other words": only the kinds that there are. */
export const changesWords = (changes: OldSystemFileChanges, t: Translate): string[] => CHANGES.flatMap((c) => (changes[c] > 0 ? [t(CHANGE_KEYS[c], { number: formatNumber(changes[c]) })] : []))

export const FAILURE_KEYS = {
  empty: 'specs.oldSystemFiles.failed.empty',
  gone: 'specs.oldSystemFiles.failed.gone',
  secret: 'specs.oldSystemFiles.failed.secret',
  too_large: 'specs.oldSystemFiles.failed.too_large',
  no_font: 'specs.oldSystemFiles.failed.no_font',
  failed: 'specs.oldSystemFiles.failed.failed',
} as const satisfies Record<OldSystemPublicationFailure, string>

/** The address of a file (`specs.oldSystemFiles.download`), read with the person's session. */
export const filePath = (at: { orgId: string; projectId: string }, systemId: string, publicationId: string, form: OldSystemForm): string =>
  `/api/v1/orgs/${encodeURIComponent(at.orgId)}/spec-projects/${encodeURIComponent(at.projectId)}/old-systems/${encodeURIComponent(systemId)}/publications/${encodeURIComponent(publicationId)}/files/${form}`

/** With this one as it is now: a new one is the first. */
export const withPublication = (all: readonly OldSystemPublication[], one: OldSystemPublication): OldSystemPublication[] => (all.some((p) => p.id === one.id) ? all.map((p) => (p.id === one.id ? one : p)) : [one, ...all])

/** The publishing that a file is from, the newest one of the same content; null: it is none of them, or it was changed. */
export function fileOf(publications: readonly OldSystemPublication[], sha256: string): { publication: OldSystemPublication; form: OldSystemForm } | null {
  for (const publication of publications) for (const { form, sha256: known } of publication.files) if (known === sha256) return { publication, form }
  return null
}

// ---- what the API refuses ----

/** `stale`: what the page shows is not what is there any more. */
export type PublishProblem = SpecsProblem & { stale?: boolean }

export function publishProblem(error: unknown): PublishProblem {
  if (reasonOf(error) === 'no_rules') return { key: 'specs.oldSystemFiles.error.none', stale: true }
  const code = codeOf(error)
  if (code === 'limit_reached') return { key: 'specs.oldSystemFiles.error.tooMany', values: { max: formatNumber(OLD_SYSTEM_FILE_LIMITS.rules) } }
  if (code === 'validation_failed') return { key: 'specs.oldSystemFiles.error.areas', stale: true }
  if (code === 'feature_disabled') return { key: 'specs.oldSystemFiles.error.off', stale: true }
  if (code === 'not_found') return { key: 'specs.oldSystem.error.gone', stale: true }
  return specsProblem(error)
}
