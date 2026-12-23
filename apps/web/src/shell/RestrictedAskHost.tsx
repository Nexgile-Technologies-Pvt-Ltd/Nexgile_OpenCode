/**
 * TRC-9: asks the person, over whatever page or dialog is open, before a text that rests on restricted sources goes on
 * (`restricted-ask.ts`). One question at a time. The dialog is loaded with the first question; when that fails, the request fails.
 */
import { useEffect, useRef, useState } from 'react'
import type { RestrictedQuestion } from '@nexgile/platform-client'
import { setRestrictedAsker, type RestrictedAnswer } from './restricted-ask'

type Dialog = typeof import('../specs/restricted/RestrictedDialog').default

interface Asked {
  id: number
  question: RestrictedQuestion
  answer(chosen: RestrictedAnswer): void
}

export function RestrictedAskHost() {
  const [waiting, setWaiting] = useState<readonly Asked[]>([])
  const [loaded, setLoaded] = useState<{ Dialog: Dialog } | null>(null)
  const last = useRef(0)
  useEffect(() => {
    setRestrictedAsker(async (question) => {
      setLoaded({ Dialog: (await import('../specs/restricted/RestrictedDialog')).default })
      return new Promise((resolve) => {
        const id = ++last.current
        const answer = (chosen: RestrictedAnswer) => {
          setWaiting((now) => now.filter((a) => a.id !== id))
          resolve(chosen)
        }
        setWaiting((now) => [...now, { id, question, answer }])
      })
    })
    return () => setRestrictedAsker(null)
  }, [])
  const asked = waiting[0]
  return asked && loaded ? <loaded.Dialog key={asked.id} question={asked.question} onAnswer={asked.answer} /> : null
}
