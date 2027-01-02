/**
 * How long a notice stays (WCAG 2.2.1). The notices' library takes each of them away after the same few seconds: the short "Saved", the sentence that says what
 * went wrong and what to do now, and the one with "Undo". Whoever reads slowly, or looked at something else just then, never learned it.
 *
 * Here each stays as long as its words take to read. One that says what went wrong stays until the person has had that time and has gone on, which they do with a
 * press or a key somewhere else: whoever comes back to the computer finds it still there. Nothing goes while somebody reads it, with the pointer or the keyboard on
 * it, while the page is not seen, or while a menu lies over the notices. In a pile only the one in front can be read, so a notice behind it that matters waits for
 * its turn.
 *
 * A notice with a `duration` of its own keeps that, and the library looks after it.
 */
import { useEffect, useRef } from 'react'
import { toast, useSonner } from 'sonner'
import { TOASTS_WAIT } from './toast-place'

/** `Toaster` gets it as its `duration`: what is counted here, the library does not count too. */
export const COUNTED_HERE = Number.POSITIVE_INFINITY

const LIST = '[data-sonner-toaster]'
const STEP_MS = 250
/** A computer that slept, or a page that was busy, has shown nothing meanwhile. */
const LONGEST_STEP_MS = 1_000
/** To see that there is something, to read it, and to come to its button. */
const WITH_A_BUTTON_MS = 5_000
const MATTERS_MS = 10_000
/** What a notice says that is drawn and not written. */
const DRAWN = 'x'.repeat(100)

export type Notice = ReturnType<typeof useSonner>['toasts'][number]

/** How long these words take somebody who reads slowly: git, for one, names files and reasons over several lines. */
export function readingTime(text: string): number {
  return Math.min(30_000, Math.max(5_000, text.length * 70))
}

const isTrouble = ({ type }: Notice): boolean => type === 'error' || type === 'warning'
const hasButton = ({ action, cancel }: Notice): boolean => Boolean(action || cancel)
/** Something is lost when nobody reads it. */
const matters = (notice: Notice): boolean => isTrouble(notice) || hasButton(notice)
const wordsOf = ({ title, description }: Notice): string =>
  [title, description].map((part) => (typeof part === 'string' || typeof part === 'number' ? String(part) : part ? DRAWN : '')).filter(Boolean).join(' ')

export function timeOf(notice: Notice): number {
  const time = readingTime(wordsOf(notice)) + (hasButton(notice) ? WITH_A_BUTTON_MS : 0)
  return matters(notice) ? Math.max(MATTERS_MS, time) : time
}

const isCounted = ({ duration, type }: Notice): boolean => duration === undefined && type !== 'loading'

/** What is left of the time of each notice. */
export class ToastTimes {
  private readonly left = new Map<Notice['id'], { says: string; ms: number }>()

  /** `notices`: the newest first, as they lie on each other. `hasGoneOn`: the person did something beside the notices since the last time. Gives those whose time is over. */
  after(ms: number, notices: readonly Notice[], hasGoneOn: boolean): Notice['id'][] {
    for (const id of [...this.left.keys()]) if (!notices.some((one) => one.id === id)) this.left.delete(id)
    const over: Notice['id'][] = []
    notices.forEach((notice, at) => {
      if (!isCounted(notice)) return
      const says = `${notice.type} ${wordsOf(notice)}`
      let one = this.left.get(notice.id)
      // "Saving…" has become "Saved": that is another notice in the same place
      if (one?.says !== says) this.left.set(notice.id, (one = { says, ms: timeOf(notice) }))
      if (at > 0 && matters(notice)) return
      one.ms -= ms
      if (one.ms <= 0 && (!isTrouble(notice) || hasGoneOn)) over.push(notice.id)
    })
    return over
  }
}

const inList = (target: EventTarget | null): boolean => target instanceof Element && target.closest(LIST) !== null
/** With the pointer on it or after Alt+T the pile is open; whoever came with Tab has the focus in it. */
const isRead = (): boolean => inList(document.activeElement) || document.querySelector(`${LIST} [data-expanded="true"], ${LIST} [data-swiping="true"]`) !== null

const isUnderMenu = (): boolean => document.querySelector(`${LIST}.${TOASTS_WAIT}`) !== null

/** For the one place of an application that shows the notices. */
export function useToastTimes(): void {
  const { toasts } = useSonner()
  const latest = useRef(toasts)
  latest.current = toasts
  const isAny = toasts.some(isCounted)
  useEffect(() => {
    if (!isAny) return
    const times = new ToastTimes()
    let hasGoneOn = false
    let before = performance.now()
    const act = ({ target }: Event) => {
      hasGoneOn ||= !inList(target)
    }
    const timer = setInterval(() => {
      const now = performance.now()
      const ms = Math.min(LONGEST_STEP_MS, now - before)
      before = now
      if (document.visibilityState === 'hidden' || isRead() || isUnderMenu()) return
      for (const id of times.after(ms, latest.current, hasGoneOn)) toast.dismiss(id)
      hasGoneOn = false
    }, STEP_MS)
    for (const event of ['pointerdown', 'keydown']) document.addEventListener(event, act, true)
    return () => {
      clearInterval(timer)
      for (const event of ['pointerdown', 'keydown']) document.removeEventListener(event, act, true)
    }
  }, [isAny])
}
