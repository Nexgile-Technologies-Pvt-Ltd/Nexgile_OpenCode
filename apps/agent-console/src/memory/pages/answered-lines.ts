/**
 * A list in which a person answers each line with one press, and the line is gone then: what waits for a yes, and what the nightly look has found. The list without
 * the line is there first, and then the keyboard goes to what stands in its place and the page says what was done.
 */
import { type RefObject, useEffect, useRef, useState } from 'react'
import type { ApiError } from '../../api/client.ts'
import { useConsole } from '../../state/console.tsx'
import { failureOf, Lost, useLostRemoval } from '../../state/lost.ts'

/** The second press of a double one hits the line that stands there now, which nobody has read yet. */
const TOO_SOON_MS = 700

/** `overtaken`: somebody else was faster. `unknown`: no answer came, and the line is gone. */
type Ended<Done extends string> = Done | 'overtaken' | 'unknown'
interface Line<Done extends string> {
  id: string
  /** Its place in the list, where the keyboard goes on. */
  place: number
  ended: Ended<Done>
}
type State = { is: 'busy' } | { is: 'failed'; id: string; why: ApiError | Lost } | { is: 'overtaken' } | null

export interface AnsweredLines<Done extends string> {
  isBusy: boolean
  /** The last line was gone already when the person answered it. */
  isOvertaken: boolean
  /** Why the answer to this line was not taken. Null: nothing went wrong. */
  failureOf(id: string): ApiError | Lost | null
  /** Around the list, for the keyboard when no line is left. */
  top: RefObject<HTMLDivElement>
  list: RefObject<HTMLUListElement>
  answer(line: { id: string; place: number }, done: Done, send: () => Promise<unknown>): Promise<void>
}

export interface AnsweredLinesProps<Done extends string> {
  /** When the page heard last. */
  at: number | null
  isThere(id: string): boolean
  isOvertaken(why: ApiError | Lost): boolean
  say(ended: Ended<Done>): string
  refresh(): Promise<unknown>
}

export function useAnsweredLines<Done extends string>({ at, isThere, isOvertaken, say, refresh }: AnsweredLinesProps<Done>): AnsweredLines<Done> {
  const { address, voice } = useConsole()
  const [state, setState] = useState<State>(null)
  const list = useRef<HTMLUListElement>(null)
  const top = useRef<HTMLDivElement>(null)
  const goneAt = useRef(-Infinity)
  /** What the page has not said yet. */
  const sent = useRef<Line<Done> | null>(null)
  const [, waitFor] = useLostRemoval<Line<Done>>('', at, ({ id }) => isThere(id), ({ place, ended }) => {
    sent.current = null
    goneAt.current = performance.now()
    setState(ended === 'overtaken' ? { is: 'overtaken' } : null)
    const lines = list.current?.querySelectorAll<HTMLElement>(':scope > li') ?? []
    ;(lines[Math.min(place, lines.length - 1)] ?? top.current)?.focus()
    voice.say(say(ended))
  })
  /** The address of a list that went away. */
  const wentAt = useRef<string | null>(null)
  const onSent = (line: Line<Done>): void => {
    // the line and its list were gone before the answer came
    if (wentAt.current !== null) return void (wentAt.current === address.here() && voice.say(say(line.ended)))
    sent.current = line
    waitFor(line)
  }
  useEffect(() => {
    const here = address.here()
    return () => {
      // with its last line the whole list can go, and with that even the page of somebody who has no role here
      wentAt.current = here
      if (sent.current === null || address.here() !== here) return
      document.querySelector<HTMLElement>('main h1')?.focus()
      voice.say(say(sent.current.ended))
    }
  }, [])
  return {
    isBusy: state?.is === 'busy', isOvertaken: state?.is === 'overtaken', failureOf: (id) => (state?.is === 'failed' && state.id === id ? state.why : null), top, list,
    async answer(line, done, send) {
      if (performance.now() - goneAt.current < TOO_SOON_MS) return
      setState({ is: 'busy' })
      try {
        await send()
        onSent({ ...line, ended: done })
      } catch (error) {
        const why = failureOf(error)
        if (isOvertaken(why)) onSent({ ...line, ended: 'overtaken' })
        else {
          setState({ is: 'failed', id: line.id, why })
          if (why instanceof Lost) onSent({ ...line, ended: 'unknown' })
        }
      }
      await refresh()
      setState((now) => (now?.is === 'busy' ? null : now))
    },
  }
}
