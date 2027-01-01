/** What stood in the fields of a form when somebody opened it, so that the words of somebody else are not overwritten in silence (#2215). */
import { useState } from 'react'
import { detailsOf, reasonOf } from '../shell/errors'

/** What somebody else has written meanwhile, as the service says it with its refusal. */
export const writtenMeanwhile = (error: unknown): Record<string, unknown> | null => (reasonOf(error) === 'changed_meanwhile' ? ((detailsOf(error) as { now?: Record<string, unknown> } | undefined)?.now ?? {}) : null)

/**
 * `opened` is what the person saw. Once they have heard of something else, it is that: when they send again, they know what they replace.
 * `heard` says whether the refusal was about such words: then the page behind the form is old too.
 */
export function useOpened<Fields extends object>(first: Fields): { opened: Fields; heard(error: unknown): boolean } {
  const [opened, setOpened] = useState(first)
  return {
    opened,
    heard(error) {
      const now = writtenMeanwhile(error)
      if (now) setOpened((before) => ({ ...before, ...now }))
      return now !== null
    },
  }
}
