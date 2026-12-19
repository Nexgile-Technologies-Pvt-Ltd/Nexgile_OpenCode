/**
 * AGT-2: the forms of a quoted passage that `suggest_spec_change` and `comment_on_document` look for, in order. A
 * client reads a document as Markdown (`read_spec_document`) and quotes it with its marks (`## Introduction`,
 * `1. WHEN …`, `**User Story:**`), but an anchor is the document's text, which holds none of them: the quote is tried
 * as written, then without each line's leading block marker, then also without bold markers and code ticks
 * (`markdownTextLevels`, as SAG-09's proposals do). The prefix, the suffix and a replacement text are taken to the same
 * level as the quote. A form that is empty, changes nothing or repeats an earlier one is left out.
 */
import { markdownTextLevels } from '@nexgile/shared/specs/agent-chat-prompt'
import { ApiError } from '../../http/errors.ts'

export interface QuotedPassage {
  exact: string
  prefix?: string
  suffix?: string
}

export interface QuoteForm {
  quote: QuotedPassage
  /** The replacement at the quote's level (only when one was given). */
  text?: string
}

/** The forms to try, in order (see the file comment). With `replacement`, a form whose quote equals it is left out. */
export function quoteForms(quote: QuotedPassage, replacement?: string): QuoteForm[] {
  const exact = markdownTextLevels(quote.exact)
  const prefix = quote.prefix !== undefined ? markdownTextLevels(quote.prefix) : null
  const suffix = quote.suffix !== undefined ? markdownTextLevels(quote.suffix) : null
  const text = replacement !== undefined ? markdownTextLevels(replacement) : null
  const forms: QuoteForm[] = []
  const seen = new Set<string>()
  for (const i of [0, 1, 2] as const) {
    const q: QuotedPassage = { exact: exact[i], ...(prefix ? { prefix: prefix[i] } : {}), ...(suffix ? { suffix: suffix[i] } : {}) }
    if (!q.exact.trim() || (text && q.exact === text[i])) continue
    const key = JSON.stringify([q.exact, q.prefix ?? null, q.suffix ?? null])
    if (seen.has(key)) continue
    seen.add(key)
    forms.push({ quote: q, ...(text ? { text: text[i] } : {}) })
  }
  return forms
}

/**
 * Runs `attempt` with each form until one's passage is found: `anchor_not_found` tries the next form, any other answer
 * (made, ambiguous, refused) is the answer. When none is found, the first refusal answers (it names the quote as the
 * client wrote it).
 */
export async function firstFoundForm<T>(forms: readonly QuoteForm[], attempt: (form: QuoteForm) => Promise<T>): Promise<T> {
  let refusal: unknown = null
  for (const form of forms) {
    try {
      return await attempt(form)
    } catch (err) {
      if (!(err instanceof ApiError && err.code === 'anchor_not_found')) throw err
      refusal ??= err
    }
  }
  throw refusal ?? new ApiError('anchor_not_found', undefined, { details: { reason: 'not_found' } })
}
