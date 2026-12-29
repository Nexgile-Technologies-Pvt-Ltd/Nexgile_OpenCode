/**
 * What is shared with a guest in the order of the project (QAL-2): a feature with the specs that change it and the features under it, a
 * spec once with its documents beside each other. A part of a project is dozens of documents, and somebody who comes from outside knows
 * none of their names. The server sorts them and says what stands under what (`GuestDocument.underId`).
 */
import type { GuestDocument, GuestRole } from '@nexgile/platform-client'
import { mayDo } from './model'

export interface GuestGroup {
  /** The document's id, or the spec's. */
  id: string
  title: string
  kind: 'feature' | 'spec' | 'document'
  /** Of a spec all that are shared, in the order they are read; of the rest the one. */
  documents: GuestDocument[]
  below: GuestGroup[]
}

export function guestTree(items: readonly GuestDocument[]): GuestGroup[] {
  const groups = new Map<string, GuestGroup>()
  const roots: GuestGroup[] = []
  for (const item of items) {
    const id = item.specId ?? item.documentId
    const known = groups.get(id)
    if (known) {
      known.documents.push(item)
      continue
    }
    const group: GuestGroup = { id, title: (item.specId ? item.specTitle : null) ?? item.title, kind: item.specId ? 'spec' : item.kind === 'feature' ? 'feature' : 'document', documents: [item], below: [] }
    groups.set(id, group)
    const above = item.underId === null ? undefined : groups.get(item.underId)
    ;(above?.below ?? roots).push(group)
  }
  return roots
}

const folded = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

/** The groups with these words in a name, each with what is above it. A feature whose own name has them keeps all that is under it. */
export function withWords(groups: readonly GuestGroup[], words: string): GuestGroup[] {
  const wanted = folded(words).split(/\s+/).filter(Boolean)
  if (wanted.length === 0) return [...groups]
  const has = (text: string) => wanted.every((word) => folded(text).includes(word))
  return groups.flatMap((group) => {
    if (has([group.title, ...group.documents.map((d) => d.title)].join(' '))) return [group]
    const below = withWords(group.below, words)
    return below.length > 0 ? [{ ...group, below }] : []
  })
}

/**
 * What the guest may do with all of these and until when; null when that is not the same for each. An Approver is somebody who
 * finds one among them that is approved: with a spec come pages that nobody approves.
 */
export function sameAccess(documents: readonly GuestDocument[]): { role: GuestRole; endsOn: string } | null {
  const [first] = documents
  if (!first || !documents.every((d) => d.role === first.role && d.endsOn === first.endsOn)) return null
  return { role: mayDo(documents.find((d) => mayDo(d) === 'approver') ?? first), endsOn: first.endsOn }
}

export const documentsIn = (group: GuestGroup): GuestDocument[] => [...group.documents, ...group.below.flatMap(documentsIn)]
