/**
 * Who can be mentioned in the comments of a document, and whether guests read them (docs/specs/comments.md#only-for-members):
 * a project's members with the guests of the document, or the organisation's members (KB-3). Read once a minute at most.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import { peopleOf } from '../areas/model'
import type { MentionPeopleFrom } from '../editor/registries'
import { loadOrgPeople } from '../org-people'
import { NOBODY, type CommentPeople, type MentionCandidate } from './model'
import { refreshCommentStores } from './store'

type Client = Pick<PlatformClient, 'call'>

const kept = new Map<string, { at: number; read: Promise<CommentPeople> }>()
/** What is asked for later than this after the last read is read again: a guest may have come in since (SGN-2). */
const KEPT_FOR_MS = 60_000

let given = 0
const watchers = new Set<() => void>()
const watch = (listener: () => void) => {
  watchers.add(listener)
  return () => void watchers.delete(listener)
}

/** This person gave a guest something to read: who writes a comment on the page is told so now, and what was kept for members shows it. */
export function guestsChanged(): void {
  kept.clear()
  given++
  for (const listener of [...watchers]) listener()
  refreshCommentStores()
}

export async function projectCommentPeople(client: Client, orgId: string, projectId: string, documentId: string | null): Promise<CommentPeople> {
  const mention: MentionCandidate[] = []
  const guests = new Set<string>()
  let guestsRead = false
  let cursor: string | undefined
  do {
    const page = await client.call('specs.members.list', { params: { orgId, projectId }, query: { limit: 100, ...(documentId ? { documentId } : {}), ...(cursor ? { cursor } : {}) } })
    for (const m of peopleOf(page)) if (m.displayName) mention.push({ userId: m.userId, name: m.displayName, ...(m.accountDeleted ? { gone: true as const } : {}) })
    for (const guest of [...(page.guests ?? []), ...(page.documentGuests ?? [])]) guests.add(guest.userId)
    if (page.guestsReadDocument) guestsRead = true
    cursor = page.nextCursor ?? undefined
  } while (cursor && mention.length < 2000)
  return { mention, guestsRead, guests }
}

async function orgCommentPeople(client: Client, orgId: string): Promise<CommentPeople> {
  const { people } = await loadOrgPeople(client, orgId)
  return { ...NOBODY, mention: people.flatMap((m) => (m.displayName ? [{ userId: m.userId, name: m.displayName, ...(m.accountDeleted ? { gone: true as const } : {}) }] : [])) }
}

/**
 * The people of the comments of `from`; none for null. `writing` names what the person writes now: when that changes, a list
 * older than a minute is read again, so that a comment begins with who reads it.
 */
export function useCommentPeople(client: Client, orgId: string, from: MentionPeopleFrom | null, writing: string | null): CommentPeople {
  const [people, setPeople] = useState<CommentPeople>(NOBODY)
  const change = useSyncExternalStore(watch, () => given, () => given)
  const projectId = from && 'projectId' in from ? from.projectId : null
  const documentId = from && 'projectId' in from ? (from.documentId ?? null) : null
  const wholeOrg = from !== null && 'org' in from
  useEffect(() => {
    if (projectId === null && !wholeOrg) {
      setPeople(NOBODY)
      return
    }
    let alive = true
    const key = projectId === null ? `${orgId}:org` : `${orgId}:${projectId}:${documentId ?? ''}`
    const last = kept.get(key)
    let read = last && Date.now() - last.at < KEPT_FOR_MS ? last.read : null
    if (!read) {
      read = projectId === null ? orgCommentPeople(client, orgId) : projectCommentPeople(client, orgId, projectId, documentId)
      kept.set(key, { at: Date.now(), read })
      // a failed read is tried again next time
      read.catch(() => kept.delete(key))
    }
    read.then(
      (value) => alive && setPeople(value),
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [change, client, documentId, orgId, projectId, wholeOrg, writing])
  return people
}
