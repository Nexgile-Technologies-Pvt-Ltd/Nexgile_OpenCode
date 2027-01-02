/**
 * Gives back what somebody typed and did not send before their sign-in ended by itself (`kept-typing.ts`), and before a form closed without them (`closed-typing.ts`). The card with the words is loaded when there are some:
 * hardly any visit has them, and this stands on every page.
 */
import { lazy, Suspense, useEffect, useState } from 'react'
import { readKeptTyping, taken, watchTyping, writeKeptTyping, type KeptField, type KeptTyping as Kept } from './kept-typing'
import { useLeftTyping } from './left-typing'
import { useKnownSession } from './session'

const KeptTypingCard = lazy(() => import('./KeptTypingCard'))

export function KeptTyping() {
  const { session, state } = useKnownSession()
  const userId = state === 'signed-in' ? session?.user.id : undefined
  const [kept, setKept] = useState<Kept | null>(null)
  useEffect(() => watchTyping(), [])
  useLeftTyping(userId ?? null)
  useEffect(() => setKept(userId ? readKeptTyping(userId) : null), [userId])
  useEffect(() => {
    if (!userId) return
    let stop: (() => void) | null = null
    let isOver = false
    // Not with the first page; without it a form closes as it did before
    void import('./closed-typing').then(({ keepClosed, watchClosed }) => {
      if (!isOver) stop = watchClosed((page, fields) => setKept(keepClosed(userId, page, fields)), userId)
    }, () => {})
    return () => {
      isOver = true
      stop?.()
    }
  }, [userId])
  if (!kept || !userId) return null
  const keep = (next: Kept | null) => {
    writeKeptTyping(userId, next)
    setKept(next)
  }
  // Read again: two fields of one dialog are taken in the same moment
  const take = (field: KeptField) => {
    const now = readKeptTyping(userId)
    keep(now && taken(now, field))
  }
  return <Suspense fallback={null}><KeptTypingCard kept={kept} onTaken={take} onClose={() => keep(null)} /></Suspense>
}
