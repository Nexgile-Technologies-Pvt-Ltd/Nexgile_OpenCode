import { useCallback, useState } from 'react'
import type { TrySaid } from '@nexgile/agent-spec/studio-link'
import type { SaidToTry } from './try-store'

/** What a person says to a running try. `say` answers with its number. */
export type Say = (what: TrySaid) => Promise<number>

export interface Saying {
  /** The last of what was said about this, or null. */
  last: SaidToTry | null
  /** It is on its way, or the Runtime has not heard it yet. */
  isWaiting: boolean
  error: unknown
  say(what: TrySaid): Promise<void>
}

/** `said`: what was said about one question or one step, in the order of its numbers. */
export function useSaying(onSay: Say, said: readonly SaidToTry[]): Saying {
  const [sent, setSent] = useState<'now' | number | null>(null)
  const [error, setError] = useState<unknown>(null)
  const last = said.at(-1) ?? null
  // until the page has read it back, only this component knows of it
  const isOnItsWay = sent === 'now' || (sent !== null && (last === null || last.number < sent))
  const say = useCallback(async (what: TrySaid) => {
    setSent('now')
    setError(null)
    try {
      setSent(await onSay(what))
    } catch (caught) {
      setError(caught)
      setSent(null)
    }
  }, [onSay])
  return { last, isWaiting: isOnItsWay || (last !== null && last.heardAt === null), error, say }
}
