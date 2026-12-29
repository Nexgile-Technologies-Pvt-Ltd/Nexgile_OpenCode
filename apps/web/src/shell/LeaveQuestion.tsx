/**
 * The question of a page that holds words which are not stored yet (`unsaved.ts`). The code of its dialog comes as soon as there is
 * something to ask about. When it cannot be had, the person stays, and the next press asks for it again.
 */
import { useEffect, useState } from 'react'
import { fetchCode } from '@nexgile/ui/lazy-part'
import type { LeaveDialog } from '../specs/components/LeaveDialog'
import { answerLeaving, useAskedToLeave } from './unsaved'

let there: typeof LeaveDialog | null = null
export async function loadLeaveDialog(): Promise<void> {
  there ??= (await fetchCode(() => import('../specs/components/LeaveDialog'))).LeaveDialog
}

export function LeaveQuestion() {
  const asked = useAskedToLeave()
  const [, setLoaded] = useState(false)
  useEffect(() => {
    if (asked && !there) loadLeaveDialog().then(() => setLoaded(true), () => answerLeaving(false))
  }, [asked])
  const Dialog = there
  if (!asked || !Dialog) return null
  return <Dialog name="leave-page" {...(asked.about ? { about: asked.about } : {})} onStay={() => answerLeaving(false)} onGo={() => answerLeaving(true)} />
}
