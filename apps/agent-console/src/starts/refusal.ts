/** Why the Runtime did not start a run, in the words of the page, and the name of a request that can be sent again. */
import type { ApiError } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'

export type Refusal = Pick<ApiError, 'code' | 'reason' | 'message' | 'fields' | 'requestId' | 'say' | 'budget'>

const WORDS: Readonly<Record<string, TextKey>> = {
  content_refused: 'starts.refused.content',
  case_key_hidden: 'starts.refused.keyHidden',
  no_such_workflow: 'starts.refused.gone',
  not_started_this_way: 'starts.refused.gone',
  not_open: 'starts.refused.notOpen',
  case_taken: 'starts.refused.taken',
  budget_over: 'starts.refused.budget',
  release_revoked: 'starts.refused.release',
  release_unusable: 'starts.refused.release',
}

/** `hasPlace`: something is said at a field. Null: the page has no words of its own for it. */
export function refusalText({ code, reason }: Pick<Refusal, 'code' | 'reason'>, hasPlace: boolean): TextKey | null {
  if (code === 'too_large') return 'starts.refused.tooLarge'
  // the form is that of the release before, or the workflow makes the key of something that no field holds
  if (reason === 'input_wrong') return hasPlace ? 'starts.refused.fields' : 'starts.refused.changed'
  if (reason === 'no_case_key') return hasPlace ? 'starts.refused.key' : 'starts.refused.noKey'
  return reason !== null && Object.hasOwn(WORDS, reason) ? WORDS[reason]! : null
}

/**
 * Names the requests of one page. The same request has the same name, so whoever sends it again after an answer that got lost starts
 * nothing twice. Other values are another request.
 */
export function namesOfRequests(): (body: unknown) => string {
  const names = new Map<string, string>()
  return (body) => {
    const text = JSON.stringify(body)
    // `crypto.randomUUID` is missing in a page that came without encryption
    const name = names.get(text) ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
    names.set(text, name)
    return name
  }
}
