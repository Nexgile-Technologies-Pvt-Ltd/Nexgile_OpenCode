/**
 * Asks the person, over whatever page or dialog is open, before a request goes on: a text that rests on restricted sources (TRC-9, `restricted-ask.ts`), a
 * setting that is kept in code (CLI-10, `settings/kept-in-code/ask.ts`). One question at a time. A dialog is loaded with its first question; when that fails,
 * the asking fails.
 */
import { useEffect, useRef, useState, type ComponentType } from 'react'
import { fetchCode } from '@nexgile/ui/lazy-part'
import { setBeforeCall } from './before-call'
import { useSetFlag } from './flags'
import { setRestrictedAsker } from './restricted-ask'

interface QuestionProps<Question, Answer> {
  question: Question
  onAnswer(chosen: Answer): void
}

interface Asked extends QuestionProps<unknown, unknown> {
  Dialog: ComponentType<QuestionProps<unknown, unknown>>
}

let show: ((asked: Asked) => void) | null = null

/** Shows a dialog with a question and gives the answer. */
export async function askOver<Question, Answer>(load: () => Promise<{ default: ComponentType<QuestionProps<Question, Answer>> }>, question: Question): Promise<Answer> {
  const { default: Dialog } = await load()
  return new Promise((resolve, reject) => {
    if (show) show({ Dialog, question, onAnswer: resolve } as unknown as Asked)
    else reject(new Error('Nobody can be asked: the app has no host for questions'))
  })
}

/** The questions that still wait: each of them holds a request back until somebody answers it. */
export const withoutAnswered = <T extends { id: number }>(waiting: readonly T[], id: number): readonly T[] => waiting.filter((asked) => asked.id !== id)

export function AskHost() {
  const [waiting, setWaiting] = useState<readonly (Asked & { id: number })[]>([])
  const last = useRef(0)
  useEffect(() => {
    show = (asked) => {
      const id = ++last.current
      const onAnswer = (chosen: unknown) => {
        setWaiting((now) => withoutAnswered(now, id))
        asked.onAnswer(chosen)
      }
      setWaiting((now) => [...now, { ...asked, id, onAnswer }])
    }
    setRestrictedAsker((question) => askOver(() => import('../specs/restricted/RestrictedDialog'), question))
    return () => {
      show = null
      setRestrictedAsker(null)
    }
  }, [])
  const asked = waiting[0]
  return asked ? <asked.Dialog key={asked.id} question={asked.question} onAnswer={asked.onAnswer} /> : null
}

/** Where settings may be kept in code, what asks before one of them is changed by hand is fetched beside the first page. Without it nothing is asked. */
export function AsksFirst({ orgId }: { orgId: string }) {
  const isOn = useSetFlag('cloud.settings_api', orgId)
  useEffect(() => {
    if (isOn) fetchCode(() => import('../settings/kept-in-code/ask')).then(({ askFirst }) => setBeforeCall(askFirst), () => {})
  }, [isOn])
  return null
}
