/**
 * What is read out to a person who does not see the page. `VoiceBox` stands once in the Console, and is the only box for it: `role="status"` and `aria-live` stand nowhere
 * else, because a box that is hidden while it is empty, or that comes with its sentence, is not read out in every browser (docs/agents/console.md). What went wrong stands in
 * a box with `role="alert"`, which is read out at once.
 */
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { useConsole } from '../state/console.tsx'
import { wordsOf } from './words-of.ts'

/** It outlives every page: a sentence about the last page is read out on the next one. */
export function VoiceBox() {
  const { voice } = useConsole()
  const said = useSyncExternalStore(voice.subscribe, voice.get, voice.get)
  useEffect(() => {
    document.addEventListener('focusin', voice.moved)
    return () => document.removeEventListener('focusin', voice.moved)
  }, [voice])
  return (
    <div role="status" className="sr-only">
      {said && (
        <p key={said.id}>
          {said.sentences.map((text, index) => (
            // Orca leaves out words that are the same as the last ones, such as after the same search. So every second time has a space more, at which no line breaks
            <span key={index}>{`${text} ${said.id % 2 === 0 ? '\u00A0' : ''}`}</span>
          ))}
        </p>
      )}
    </div>
  )
}

export interface HeardOptions {
  /** What it is about. It is read out anew when this changes, and not when only the words do, such as a time in them. Without it, the words count. */
  when?: unknown
  /** The page changes it by itself (`SayOptions`). */
  isAside?: boolean
  /** It is read out also when it comes together with its place, because the person has just asked for it. */
  isAnswer?: boolean
}

interface SaidProps extends HeardOptions {
  className?: string
  /** What came out of a press. It is brought into the window too, for whoever sees the page (`@nexgile/ui/answer-in-sight`). */
  isResult?: boolean
  children?: ReactNode
}

/** A sentence that stands on the page and is read out when it comes or changes. What stood there when the page came is not: the person reads the page. */
export function Said({ className, children, isResult, ...options }: SaidProps) {
  const box = useRef<HTMLDivElement>(null)
  useHeard(() => wordsOf(box.current!), options)
  return (
    <div ref={box} data-said data-press-result={isResult ? '' : undefined} className={className}>
      {children}
    </div>
  )
}

/** The same for a sentence that stands on the page in other words, or that nobody needs who sees the page. `words` gives null as long as nobody knows what holds. */
export function useHeard(words: () => string | null, { when, isAside = false, isAnswer = false }: HeardOptions = {}): void {
  const { voice, texts: { language } } = useConsole()
  const last = useRef<{ key: unknown; language: string } | null>(null)
  const from = useRef({})
  useEffect(() => {
    const text = words()
    if (text === null) {
      // what comes next is new, also when the person has changed the language meanwhile
      if (last.current) last.current.language = language
      return
    }
    const key = text === '' ? null : (when ?? text)
    const before = last.current
    last.current = { key, language }
    // the same in another language is nothing new
    if (before === null ? !isAnswer || key === null : before.key === key || before.language !== language) return
    if (text !== '' || isAside) voice.say(text, { from: from.current, isAside })
  })
}

/**
 * As long as this holds, something is on its way that the page draws anew when it is there, with its heading, and the keyboard goes to that. So a sentence about the press
 * that led here waits for it: a screen reader breaks off when the keyboard goes elsewhere.
 */
export function useHeldVoice(isComing: boolean): void {
  const { voice } = useConsole()
  const letGo = useRef<(() => void) | null>(null)
  // together with the drawing: on a busy computer the time that a sentence waits would run out between the drawing and an effect after it
  useLayoutEffect(() => {
    if (isComing) letGo.current ??= voice.hold()
  }, [isComing, voice])
  // together with the heading that takes the keyboard, and when the next part is on its way already, after that has begun to hold
  useEffect(() => {
    if (!isComing) return
    return () => {
      letGo.current?.()
      letGo.current = null
    }
  }, [isComing, voice])
}
