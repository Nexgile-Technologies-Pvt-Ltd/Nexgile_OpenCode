/** Whom a text can name while somebody writes it (FLW-8): who sees the project, asked for the letters behind the "@". */
import { startOf } from '@nexgile/agent-spec/cut'
import { useCallback, useEffect, useRef, useState } from 'react'
import { STUDIO_NOTE_LIMITS, type PlatformClient } from '@nexgile/platform-client'
import type { MentionCandidate } from '../../specs/comments/model'

/** A person types faster than this between two letters. */
const TYPING_MS = 150

export interface NotePeople {
  /** Everybody whom the server has named so far: the box picks from them by the letters. */
  people: readonly MentionCandidate[]
  /** The letters behind the "@" are these now. */
  onMention(query: string): void
}

export function useNotePeople(client: Pick<PlatformClient, 'call'>, orgId: string, projectId: string): NotePeople {
  const [people, setPeople] = useState<readonly MentionCandidate[]>([])
  const asked = useRef(new Set<string>())
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const onMention = useCallback((query: string) => {
    clearTimeout(timer.current)
    const q = startOf(query.trim().toLowerCase(), STUDIO_NOTE_LIMITS.query)
    if (asked.current.has(q)) return
    timer.current = setTimeout(() => {
      asked.current.add(q)
      client.call('studio.notes.people', { params: { orgId, projectId }, query: { q } }).then(
        ({ people: found }) => setPeople((known) => {
          const ids = new Set(known.map(({ userId }) => userId))
          const more = found.filter(({ id }) => !ids.has(id)).map(({ id, name }) => ({ userId: id, name }))
          return more.length > 0 ? [...known, ...more] : known
        }),
        // Asked again with the next letter, or the same one typed again
        () => void asked.current.delete(q),
      )
    }, q === '' ? 0 : TYPING_MS)
  }, [client, orgId, projectId])
  return { people, onMention }
}
