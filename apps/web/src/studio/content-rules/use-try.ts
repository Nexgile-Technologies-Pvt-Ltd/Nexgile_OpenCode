/** One text and what the rules make of it (SAF-2). The answer stays until the next one, and says when it is about something else than the page shows now. */
import { useCallback, useRef, useState } from 'react'
import type { StudioRuleTried, StudioRuleTry } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'
import type { Talk } from './fit-words'

export interface Asked extends Omit<StudioRuleTry, 'read' | 'before'> {
  /** What the agent has read (SAF-5). Empty: the page asks about the rules alone. */
  read: string
  /** What was said before (GRD-5). Empty: the text is the first message. */
  before: Talk
  /** Another one when somebody changed this version meanwhile. */
  revision: string
}
export interface InRuntime { runtimeId: string; area: string; name: string }
export interface Answered { asked: Asked; answer: StudioRuleTried; /** Null: Studio itself looked. */ in: InRuntime | null }

const isSameTalk = (a: Talk, b: Talk): boolean => a === b || (a.length === b.length && a.every(({ by, text }, at) => by === b[at]!.by && text === b[at]!.text))
export const isSameQuestion = (a: Asked, b: Asked): boolean => a.rules === b.rules && a.place === b.place && a.projectId === b.projectId && a.revision === b.revision && a.text === b.text && a.read === b.read && isSameTalk(a.before, b.before)

export interface Trying {
  answered: Answered | null
  /** `here`: Studio looks. `there`: a Runtime does. */
  busy: 'here' | 'there' | null
  error: unknown
  /** Null: it was stopped, or refused, and the page says why. */
  ask(asked: Asked, inRuntime?: InRuntime): Promise<Answered | null>
  /** Nobody waits any more. */
  stop(): void
}

export function useTry(client: StudioClient, orgId: string): Trying {
  const [answered, setAnswered] = useState<Answered | null>(null)
  const [busy, setBusy] = useState<Trying['busy']>(null)
  const [error, setError] = useState<unknown>(null)
  const running = useRef<AbortController | null>(null)
  const ask = useCallback(async (asked: Asked, inRuntime: InRuntime | null = null) => {
    // a second press while the first one is on its way asks nothing new
    if (running.current) return null
    const stop = (running.current = new AbortController())
    setBusy(inRuntime ? 'there' : 'here')
    setError(null)
    const { rules, place, projectId, text, read, before } = asked
    const body = { rules, place, projectId, text, ...(read.trim() !== '' && { read }), ...(before.length > 0 && { before }) }
    try {
      const answer = inRuntime && projectId !== null
        ? await client.call('studio.contentRules.tryInRuntime', { params: { orgId }, body: { ...body, projectId, runtimeId: inRuntime.runtimeId, area: inRuntime.area } }, { signal: stop.signal })
        : await client.call('studio.contentRules.try', { params: { orgId }, body }, { signal: stop.signal })
      if (stop.signal.aborted) return null
      const next: Answered = { asked, answer, in: inRuntime }
      setAnswered(next)
      return next
    } catch (caught) {
      if (!stop.signal.aborted) setError(caught)
      return null
    } finally {
      if (running.current === stop) {
        running.current = null
        setBusy(null)
      }
    }
  }, [client, orgId])
  const stop = useCallback(() => {
    running.current?.abort()
    running.current = null
    setBusy(null)
  }, [])
  return { answered, busy, error, ask, stop }
}
