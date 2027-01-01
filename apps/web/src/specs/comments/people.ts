/**
 * Who can be mentioned in the comments of a document, and whether guests read them (docs/specs/comments.md#only-for-members):
 * a project's members with the guests of the document, or the organisation's members (KB-3). Read once a minute at most.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import { peopleAsKnown } from '../areas/model'
import type { MentionPeopleFrom } from '../editor/registries'
import { useAnsweredAgain } from '../hooks/use-comes-back'
import { isNotTheirs, notRead } from '../not-read'
import { loadOrgPeople } from '../org-people'
import { toldApart } from '../people-order'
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

/** The name goes into the text of the comment, which is saved: without the marks that `apart` sets around a name from right to left. */
const mentionable = (people: ReadonlyArray<{ userId: string; displayName: string | null; accountDeleted?: true | undefined }>): MentionCandidate[] =>
  people.flatMap((m) => (m.displayName ? [{ userId: m.userId, name: m.displayName.replace(/[\u2068\u2069]/g, ''), ...(m.accountDeleted ? { gone: true as const } : {}) }] : []))

export async function projectCommentPeople(client: Client, orgId: string, projectId: string, documentId: string | null): Promise<CommentPeople> {
  const people: ReturnType<typeof peopleAsKnown> = []
  const guests = new Set<string>()
  let guestsRead = false
  let cursor: string | undefined
  do {
    const page = await client.call('specs.members.list', { params: { orgId, projectId }, query: { limit: 100, ...(documentId ? { documentId } : {}), ...(cursor ? { cursor } : {}) } })
    people.push(...peopleAsKnown(page))
    for (const guest of [...(page.guests ?? []), ...(page.documentGuests ?? [])]) guests.add(guest.userId)
    if (page.guestsReadDocument) guestsRead = true
    cursor = page.nextCursor ?? undefined
  } while (cursor && people.length < 2000)
  return { mention: mentionable(toldApart(people)), guestsRead, guests }
}

async function orgCommentPeople(client: Client, orgId: string): Promise<CommentPeople> {
  const { people } = await loadOrgPeople(client, orgId)
  return { ...NOBODY, mention: mentionable(people) }
}

/**
 * The people of the comments of `from`; none for null. `writing` names what the person writes now: when that changes, a list
 * older than a minute is read again, so that a comment begins with who reads it. Where they could not be read it says so (`unread`).
 */
export function useCommentPeople(client: Client, orgId: string, from: MentionPeopleFrom | null, writing: string | null): CommentPeople {
  const [people, setPeople] = useState<CommentPeople>(NOBODY)
  const [failed, setFailed] = useState<{ error: unknown } | null>(null)
  const [round, setRound] = useState(0)
  /** Whose people are shown: a later reading of the same that fails leaves them. */
  const shown = useRef<string | null>(null)
  const change = useSyncExternalStore(watch, () => given, () => given)
  const projectId = from && 'projectId' in from ? from.projectId : null
  const documentId = from && 'projectId' in from ? (from.documentId ?? null) : null
  const wholeOrg = from !== null && 'org' in from
  useEffect(() => {
    if (projectId === null && !wholeOrg) {
      setPeople(NOBODY)
      setFailed(null)
      shown.current = null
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
      (value) => {
        if (!alive) return
        shown.current = key
        setPeople(value)
        setFailed(null)
      },
      (error: unknown) => {
        if (!alive || shown.current === key) return
        shown.current = null
        setPeople(NOBODY)
        setFailed({ error })
      },
    )
    return () => {
      alive = false
    }
  }, [change, client, documentId, orgId, projectId, round, wholeOrg, writing])
  const problem = useMemo(() => {
    const found = failed && notRead('audience', failed.error)
    return found && !isNotTheirs(found) ? found : null
  }, [failed])
  const again = useCallback(() => setRound((now) => now + 1), [])
  useAnsweredAgain(problem, again)
  return useMemo(() => (problem ? { ...people, unread: { error: failed?.error, problem, again } } : people), [again, failed, people, problem])
}
