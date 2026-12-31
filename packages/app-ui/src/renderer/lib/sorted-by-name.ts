import { shownCollator } from '@nexgile/shared/i18n/shown-locale'

/**
 * The skills and the sources of a workspace come in the order in which their folders were read, which differs from one
 * computer to the next and changes when a folder is written again. A list a person looks something up in stands in the
 * order of the names it shows: capitals and small letters together, and 2 before 10.
 */
export function sortedByName<T>(items: readonly T[], nameOf: (item: T) => string): T[] {
  const byName = shownCollator({ numeric: true, sensitivity: 'base' })
  return [...items].sort((a, b) => byName.compare(nameOf(a), nameOf(b)))
}
