/**
 * The sentence of a failed suggestion call (SPC-04): `specs.suggestions.errors.*` by the API error's code, never the
 * English `message`. Anything not listed (a 5xx, 503 `unavailable`, no answer) is `notApplied`, "This change could
 * not be applied. Try again.", which comes with Retry.
 */
import { codeOf, statusOf } from '../../shell/errors'

export const SUGGESTION_ERROR_KEYS: Readonly<Record<string, string>> = {
  anchor_not_found: 'specs.suggestions.errors.anchorNotFound',
  anchor_ambiguous: 'specs.suggestions.errors.anchorAmbiguous',
  already_decided: 'specs.suggestions.errors.alreadyDecided',
  suggestion_outdated: 'specs.suggestions.errors.outdated',
  suggestion_id_taken: 'specs.suggestions.errors.idTaken',
  document_locked: 'specs.suggestions.errors.documentLocked',
  // SCP-3: `WriteRequestLink` leads to the form
  change_request_required: 'specs.changes.errors.suggestionRequired',
  suggestions_paused: 'specs.suggestions.errors.paused',
  limit_reached: 'specs.suggestions.errors.limitReached',
  validation_failed: 'specs.suggestions.errors.invalid',
  forbidden: 'specs.suggestions.errors.forbidden',
  not_found: 'specs.suggestions.errors.gone',
  rate_limited: 'specs.suggestions.errors.rateLimited',
}

export function suggestionErrorKey(error: unknown): string {
  const code = codeOf(error)
  if (code && Object.hasOwn(SUGGESTION_ERROR_KEYS, code)) return SUGGESTION_ERROR_KEYS[code]!
  if (statusOf(error) === 429) return SUGGESTION_ERROR_KEYS.rate_limited!
  return 'specs.suggestions.errors.notApplied'
}

/** The sentence of a failed accept or reject: a lost right is the right to decide here, not the one to suggest. */
export function decisionErrorKey(error: unknown): string {
  return codeOf(error) === 'forbidden' ? 'specs.suggestions.errors.decideForbidden' : suggestionErrorKey(error)
}

/** The errors Retry can help with: no answer, a 5xx, too many requests, Next document not read. */
export const RETRYABLE_ERRORS: ReadonlySet<string> = new Set([
  'specs.suggestions.errors.notApplied',
  'specs.suggestions.errors.rateLimited',
  'specs.suggestions.review.nextDocumentFailed',
])
