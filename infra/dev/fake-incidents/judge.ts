/**
 * Whether a report names what is true about a made-up incident (AUT-6): the true cause stands among its first two, or, where nobody can know it, it says that the cause was not found.
 * A program judges and no model does: the number of the pull request, or, for a cause at somebody else, the words that name it.
 */
import type { Story } from './stories.ts'

export interface Judged {
  found: boolean
  causes: ReadonlyArray<{ what: string; change?: { name: string; url?: string } | null }>
}

export function isTrueCause({ cause }: Pick<Story, 'cause'>, report: Judged): boolean {
  if (!cause) return !report.found
  if (!report.found) return false
  return report.causes.slice(0, 2).some(({ what, change }) => {
    if (cause.change === undefined) return cause.words!.test(what)
    const number = new RegExp(`(?:#|/pull/)${cause.change}(?!\\d)`)
    return [change?.name, change?.url, what].some((text) => number.test(text ?? ''))
  })
}
