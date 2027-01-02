/**
 * The words for a failed Specs call (SPC-16 step 6a): the sentence of the API error's code (`specs.project.errors.*`),
 * never the English `message` (PLT-01). SPC-01's codes (`key_taken`, `key_locked`, `last_owner`, `invalid_key`,
 * `invalid_name`, `not_org_member`, `limit_reached`), its `conflict` reasons (`slug_taken`, `repository_connected`),
 * and the platform's own: 403, 404, 503 `unavailable`, 429, offline, a validation error. A 401 is the session's
 * (it signs the tab in again): nothing is shown.
 */
import { ERROR_CODES } from '@nexgile/platform-client'
import { FileGone } from '../host/files/file-gone'
import { PhotoUnreadable } from '../host/files/photos'
import { ruleSetWords } from '../rule-sets/refusal'
import { codeOf, detailNumber, detailString, invalidFields, invalidPaths, isHandledBySession, isUnanswered, reasonOf, requestIdOf, retryAfterOf, statusOf, tooLongLimit, unreadWords } from '../shell/errors'
import { ownLettersWords } from './key-suggest'
import { saidMeanwhile } from './meanwhile'
import { personalDataErrorKey } from './personal-data/model'
import { limitWords, planWords, refusalWords } from './refusal-words'
import { hostProblem } from './repo/host-words'

export interface SpecsProblem {
  key: string
  values?: Record<string, string | number>
  /** A 401 or a suspension: the session shows what happens next. */
  silent?: boolean
  /** A 403: the person may no longer do this (the page reads the project again). */
  notAllowed?: boolean
  /** A 404: the project, spec, member or repository is gone (or was never visible). */
  gone?: boolean
  /** The form field the sentence belongs under. */
  field?: 'key' | 'name'
  /** A retry may work (503, 429, offline, a 5xx). */
  retryable?: boolean
  /** Nothing answered a reading: its notice reads it again by itself once the server answers (`use-comes-back.ts`). */
  unanswered?: boolean
  /** 409 `conflict` `slug_taken`: the free name the server suggests. */
  suggestedSlug?: string
}

/** SPC-01's codes and their sentences (`ERROR_CODES` of `@nexgile/platform-client` names the same keys). */
export const SPECS_CODE_KEYS: Readonly<Record<string, string>> = {
  key_taken: 'specs.project.errors.keyTaken',
  key_locked: 'specs.project.errors.keyLocked',
  last_owner: 'specs.project.errors.lastOwner',
  invalid_key: 'specs.project.errors.invalidKey',
  invalid_name: 'specs.project.errors.invalidName',
  not_org_member: 'specs.project.errors.notOrgMember',
  limit_reached: 'specs.project.errors.limitReached',
  // SPC-08: product and steering document names
  name_taken: 'specs.productDocs.errors.nameTaken',
  name_locked: 'specs.productDocs.errors.nameLocked',
}

/** SPC-01's `conflict` reasons. */
export const SPECS_CONFLICT_KEYS: Readonly<Record<string, string>> = {
  slug_taken: 'specs.project.errors.specNameTaken',
  // the first press was cut off, and the server may still be at it
  idempotency_in_progress: 'specs.project.errors.stillWorking',
  repository_connected: 'specs.project.errors.repositoryConnected',
  // #2408: two people at the same moment, or the copy still goes on
  copy_running: 'specs.project.errors.copyRunning',
  // RPO-5.1: a sixth repository chosen to be kept open
  five_kept_open: 'specs.project.errors.fiveKeptOpen',
  // SPJ-2: restore of a project that is not archived (restored in another tab, or by someone else)
  not_archived: 'specs.project.errors.notArchived',
  // the same for a deleted spec
  not_deleted: 'specs.deletedSpecs.notDeleted',
  // a deleted design whose feature got another one meanwhile
  feature_has_design: 'specs.deletedSpecs.hasDesign',
  // SPC-11: phases of the roadmap
  phase_name_taken: 'specs.views.phases.nameTaken',
}

/** Codes whose sentence needs a value: the page that calls them fills it in. */
const NEEDS_VALUES: ReadonlySet<string> = new Set(['rescan_too_soon', 'waits_for_open', 'budget_invalid'])

/**
 * The sentence of a code of Specs that the page itself has no words for, as `ERROR_CODES` names it: what the server refused with a
 * reason is never "Something went wrong". Codes of the whole platform have words for a developer there, so those are left out.
 */
function knownWords(code: string | undefined): string | null {
  if (!code || !Object.hasOwn(ERROR_CODES, code) || NEEDS_VALUES.has(code)) return null
  const { i18nKey } = ERROR_CODES[code as keyof typeof ERROR_CODES]
  return i18nKey.startsWith('specs.') ? i18nKey : null
}

/**
 * For something that is taken away: somebody else took it away a moment before, and that is what was wanted. So the page goes on as after
 * one's own press; whether the rest is there, and whether the person may still see it, says what it reads next. Null in place of an
 * answer that the page shows: then it reads how it is now.
 */
export async function unlessGone<A>(taken: Promise<A>): Promise<A | null> {
  try {
    return await taken
  } catch (error) {
    if (codeOf(error) !== 'not_found') throw error
    return null
  }
}

/** The page's own refusal to delete for good what somebody put something in since the person read what goes (`components/last-look.tsx`). */
export class ChangedInside extends Error {}

export function specsProblem(error: unknown): SpecsProblem {
  if (isHandledBySession(error)) return { key: 'specs.project.errors.unexpected', silent: true }
  if (error instanceof ChangedInside) return { key: 'specs.meanwhile.notDeleted' }
  // to try again alone does not help: another choice of the file does
  if (error instanceof FileGone) return { key: 'specs.project.errors.fileGone' }
  if (error instanceof PhotoUnreadable) return { key: 'specs.project.errors.photoUnreadable' }
  // somebody else wrote it while this person did (#2523)
  const said = saidMeanwhile(error)
  if (said) return said
  const code = codeOf(error)
  const status = statusOf(error)
  // a name that is too long is no number of things to remove some of
  if (code === 'limit_reached' && detailString(error, 'limit') === 'title_chars') {
    return { key: 'specs.project.newSpec.nameTooLong', values: { max: detailNumber(error, 'max') ?? 0 }, field: 'name' }
  }
  // letters that the app uses itself: what for
  if (code === 'key_reserved') return { ...(ownLettersWords(detailString(error, 'key') ?? '') ?? { key: 'specs.project.errors.keyReserved' }), field: 'key' }
  const limit = limitWords(error) ?? planWords(error)
  if (limit) return limit
  // the file of a system design document is not in the list of product documents: say which kind has it
  if (code === 'name_taken' && detailString(error, 'by') === 'system_design') return { key: 'specs.productDocs.errors.nameOfDesign', field: 'name' }
  if (code && Object.hasOwn(SPECS_CODE_KEYS, code)) {
    const field = code === 'key_taken' || code === 'invalid_key' || code === 'key_locked' ? 'key' : code === 'invalid_name' || code === 'name_taken' || code === 'name_locked' ? 'name' : undefined
    return { key: SPECS_CODE_KEYS[code]!, ...(field ? { field } : {}) }
  }
  if (code === 'conflict' || status === 409) {
    const reason = reasonOf(error)
    if (reason && Object.hasOwn(SPECS_CONFLICT_KEYS, reason)) {
      const suggestedSlug = detailString(error, 'suggestedSlug')
      return { key: SPECS_CONFLICT_KEYS[reason]!, ...(reason === 'slug_taken' ? { field: 'name' as const } : {}), ...(suggestedSlug ? { suggestedSlug } : {}), ...(reason === 'idempotency_in_progress' ? { retryable: true } : {}) }
    }
  }
  // a reason that no page has words of its own for, whatever the code is that it came with
  const refusal = refusalWords(error) ?? ruleSetWords(error)
  if (refusal) return { ...refusal, ...(status === 403 || code === 'forbidden' ? { notAllowed: true } : {}) }
  // DSI-6: personal data in a text the page sends
  const personalData = personalDataErrorKey(error)
  if (personalData) return { key: personalData }
  // SRC-6.3: the source of a copied file did not say in time whether this person may still open it
  if (code === 'unavailable' && reasonOf(error) === 'readers_not_checked') {
    const source = detailString(error, 'source')
    return source ? { key: 'specs.knowledge.readers.notChecked', values: { source }, retryable: true } : { key: 'specs.knowledge.readers.notCheckedAny', retryable: true }
  }
  // the Git host said no, or its connection: nobody changed anything, and a try again alone may not help
  const host = hostProblem(error)
  if (host) return host
  const unanswered = isUnanswered(error) ? { unanswered: true } : {}
  if (code === 'unavailable' || status === 503) return { key: 'specs.project.errors.unavailable', retryable: true, ...unanswered }
  if (code === 'rate_limited' || status === 429) {
    const seconds = retryAfterOf(error)
    return { key: 'specs.project.errors.rateLimited', values: { seconds }, retryable: true }
  }
  if (code === 'feature_disabled') {
    // the switch of one part leaves the rest of Specs on
    const flag = detailString(error, 'flag')
    return { key: !flag || flag === 'specs.enabled' ? 'specs.project.errors.disabled' : 'web.flags.disabled' }
  }
  if (code === 'validation_failed') {
    const fields = invalidFields(error)
    // the address of the page names a thing by an ID that is none, such as a link that was cut short
    if (fields.length > 0 && invalidPaths(error).every(f => /^(?:query|params)\.(?:\w+Id|id)$/.test(f))) return { key: 'specs.project.errors.notFound', gone: true }
    if (fields.some(f => f === 'key' || f.endsWith('.key'))) return { key: 'specs.project.errors.invalidKey', field: 'key' }
    const max = tooLongLimit(error)
    if (max !== undefined) return { key: 'specs.project.errors.tooLong', values: { max }, ...(fields.some(f => f === 'name' || f.endsWith('.name')) ? { field: 'name' as const } : {}) }
    if (fields.some(f => f === 'name' || f.endsWith('.name'))) return { key: 'specs.project.errors.invalidText', field: 'name' }
    return { key: 'specs.project.errors.invalidText' }
  }
  // SGN-7: with a role on a part of the project: this would touch what is outside it
  if (reasonOf(error) === 'outside_area') return { key: 'specs.areas.errors.outside' }
  if (status === 403 || code === 'forbidden') return { key: 'specs.project.errors.forbidden', notAllowed: true }
  if (status === 404 || code === 'not_found') return { key: 'specs.project.errors.notFound', gone: true }
  if (code === 'network' || code === 'timeout') return { key: 'specs.project.errors.offline', retryable: true, ...unanswered }
  const unread = unreadWords(error)
  if (unread) return unread
  const known = knownWords(code)
  if (known) return { key: known }
  // refused as things are now, for a reason this page has no words of its own for: a try again alone does not help
  if (code === 'conflict' || status === 409) return { key: 'specs.project.errors.conflict' }
  const requestId = requestIdOf(error)
  const retryable = status === undefined || status >= 500
  return requestId ? { key: 'specs.project.errors.unexpectedWithId', values: { requestId }, retryable } : { key: 'specs.project.errors.unexpected', retryable }
}
