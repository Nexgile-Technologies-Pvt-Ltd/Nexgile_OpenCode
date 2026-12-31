/**
 * What a button does, from the press until the page knows what became of it. When the answer got lost, the next answer of the Runtime says whether it was done, and the page
 * goes on as after an answer.
 */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { ApiError } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import { type Shown, useConsole } from '../state/console.tsx'
import { failureOf, isHeard, Lost } from '../state/lost.ts'
import { NoAnswer } from './NoAnswer.tsx'

interface Wanted<T> {
  /** Whether the page shows that it was done. */
  isDone(now: T): boolean
  /** For whoever does not see the page. */
  said: string
  /** Such as going to another page. */
  onDone?(): void
}
type State<T> = 'no' | 'sends' | { why: ReturnType<typeof failureOf>; wanted: Wanted<T> } | { done: Wanted<T> }

export interface Act<T> {
  isBusy: boolean
  run(send: () => Promise<unknown>, wanted: Wanted<T>): Promise<void>
  /** Why it was not done, or that nobody knows it yet. It stands below what was pressed. */
  trouble: ReactNode
  /** The no of the Runtime, for a form that says it beside a field. */
  refused: ApiError | null
}
/** `unsure`: that nobody knows yet whether it was done. `Refused`: why the Runtime said no, in the words of these pages. */
export interface ActWords {
  unsure: TextKey
  refused(error: ApiError): ReactNode
}

export function useActWith<T>({ data, at, refresh }: Pick<Shown<T>, 'data' | 'at' | 'refresh'>, words: ActWords): Act<T> {
  const { voice } = useConsole()
  const [state, setState] = useState<State<T>>('no')
  const isBusy = useRef(false)
  const run = async (send: () => Promise<unknown>, wanted: Wanted<T>): Promise<void> => {
    if (isBusy.current) return
    isBusy.current = true
    setState('sends')
    try {
      await send()
      // what it has changed is drawn before the page says it
      await refresh()
      setState({ done: wanted })
    } catch (error) {
      setState({ why: failureOf(error), wanted })
      void refresh()
    } finally {
      isBusy.current = false
    }
  }
  useEffect(() => {
    if (typeof state === 'string') return
    if ('why' in state) {
      if (state.why instanceof Lost && data !== undefined && isHeard(at, state.why.since) && state.wanted.isDone(data)) setState({ done: state.wanted })
      return
    }
    voice.say(state.done.said)
    setState('no')
    state.done.onDone?.()
  }, [state, at])
  const why = typeof state !== 'string' && 'why' in state ? state.why : null
  return {
    isBusy: state === 'sends',
    run,
    trouble: why && <div role="alert">{why instanceof Lost ? <NoAnswer text={words.unsure} at={at} lost={why} /> : words.refused(why)}</div>,
    refused: why instanceof Lost ? null : why,
  }
}
