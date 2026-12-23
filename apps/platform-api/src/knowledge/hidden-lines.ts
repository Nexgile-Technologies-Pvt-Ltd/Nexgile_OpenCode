/** The lines of a file that were hidden because they look like a secret (DRD-9, hide-secrets.ts), and what the file's notes say of them. */
import type { KnowledgeReadingNote } from '@nexgile/platform-client'
import { secretLabel } from '@nexgile/shared/artifacts/secret-patterns'

/** Lines that were hidden: `line` (and up to `to`) of the file's text, or of its page `page`. */
export interface HiddenLines {
  rules: string[]
  line: number
  to?: number
  page?: number
}

/** The same lines in a text that has `by` lines more before them. */
export const shifted = (hidden: HiddenLines, by: number): HiddenLines => ({ ...hidden, line: hidden.line + by, ...(hidden.to === undefined ? {} : { to: hidden.to + by }) })

const place = ({ rules, line, to, page }: HiddenLines): string =>
  `${page === undefined ? '' : `page ${page}, `}${to === undefined ? `line ${line}` : `lines ${line} to ${to}`}: ${rules.map(secretLabel).join(' and ')}`

/** The note that names the hidden lines and what each looks like, never what it says. */
export const hiddenNote = (hidden: readonly HiddenLines[]): KnowledgeReadingNote => ({ code: 'hidden_lines', count: hidden.length, places: hidden.map(place) })

/** A page's hidden lines from the database. */
export function parseHiddenLines(value: unknown): HiddenLines[] {
  if (!Array.isArray(value)) return []
  return (value as Array<Partial<HiddenLines> | null>).flatMap((item) => {
    const { rules, line, to } = item ?? {}
    if (!Array.isArray(rules) || rules.length === 0 || !rules.every((r) => typeof r === 'string') || typeof line !== 'number') return []
    return [{ rules, line, ...(typeof to === 'number' ? { to } : {}) }]
  })
}
