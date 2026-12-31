/** Several knowledge bases of an area that are searched as one, as one word: in the place of an account, and in a table. Pure. */
import type { BasesAsOne } from '@nexgile/agent-spec/schema'

/** The order in which a package names them says nothing, so the same bases are the same group. */
export const placeText = (group: BasesAsOne): string => ('label' in group ? `#${group.label}` : `+${[...new Set(group.bases)].sort().join('+')}`)
/** Null: this names no group. */
export function placeFrom(text: string): BasesAsOne | null {
  if (text.startsWith('#') && text.length > 1) return { label: text.slice(1) }
  return text.startsWith('+') && text.length > 1 ? { bases: text.slice(1).split('+') } : null
}
export const isInGroup = (group: BasesAsOne, { id, labels }: { id: string; labels: readonly string[] }): boolean => ('label' in group ? labels.includes(group.label) : group.bases.includes(id))
