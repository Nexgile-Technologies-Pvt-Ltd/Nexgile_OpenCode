/**
 * A button that asks once more before it does something large: what will happen, a reason, and one confirmation. When it fails, the dialog
 * stays with everything that was written, and says so loudly.
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { ApiError } from '../api/client.ts'
import { useConsole } from '../state/console.tsx'
import { isHeard } from '../state/lost.ts'
import { Button, type Look } from './Button.tsx'
import { FIELD } from './field.ts'
import { beginAt, letKeysScroll, openDialog } from './open-dialog.ts'

/** On a slow line nobody waits longer than that for what the page shows behind a dialog that has done its work, or for the next dialog. */
const KNOWS_MS = 3_000

/** `error` is null when no answer came: nobody knows whether it was done, until the page has heard what holds (`isHeard`). `since`: when that was. */
export interface Failure {
  error: ApiError | null
  reason: string
  since: number
  isHeard: boolean
}

export interface ReasonDialogProps {
  /** On the button that opens it. */
  label: string
  /** Its name for whoever hears the page, where several such buttons stand below each other. It begins with what stands on it. */
  named?: string
  /** Instead of that, where the line beside it tells it apart: the id of this line, or of several. */
  of?: string
  look?: Look
  /** The button does nothing for now: the id of the text that says why. It stays, and so do the focus on it and a dialog that is open. */
  offBecause?: string | null
  title: string
  /** On the button that does it. */
  confirm: string
  /** Of that button, when it is another one than that of the first. */
  confirmLook?: Look
  /** On the button that does nothing, where "Go back" would read like what the other one does. */
  leave?: string
  /** Null: nobody has to say why. What the person writes then stands in `children`. */
  reasonLabel: string | null
  /** So many characters the Runtime takes as the reason. */
  longest?: number
  /** There is something to fill in above the reason, so the keyboard begins there. */
  isForm?: boolean
  /** Asked before it is sent: false when something is missing in `children`, which says so itself. */
  isReady?(): boolean
  /** What will happen, and what else has to be chosen. */
  children?: ReactNode
  /** False: the page says what is missing first, and the dialog stays closed. */
  mayOpen?(): boolean
  /** The address leads into it: it is open when the page is drawn, without `onOpen`. */
  isAsked?: boolean
  /** The person opens it: for a dialog about something that can change while they write. */
  onOpen?(): void
  /** It is closed again, whether it was done or not. */
  onClose?(): void
  /** Rejects when it was not done. */
  send(reason: string): Promise<unknown>
  /** What to say after it failed. */
  failed(failure: Failure): ReactNode
  /** Asks for what holds. It runs after each failure: somebody else may have been faster, or only the answer got lost. */
  refresh(): void
  /** When the page heard last what holds. */
  at: number | null
  /** After no answer came: whether what the page knows now says that it was done after all. A button that goes away then needs none. */
  hasArrived?(failure: Failure): boolean
  /** What a person hears then who does not see the page. Null: the page says something else itself. */
  said(): string | null
  onDone(): void
  /**
   * It saves a form that stays open behind it. The dialog goes only when the page knows what holds since then: until that moment the form would show what was there
   * before, and what somebody wrote into it would be lost.
   */
  stays?: boolean
  /** The button is not there any more when it is done. Then the heading of the page gets the focus, or that of the part in which it stood. */
  goesAway?: boolean | (() => HTMLElement | null)
}

export function ReasonDialog({ label, named, of, look, offBecause = null, confirmLook = look, isAsked = false, mayOpen, onOpen, onClose, ...rest }: ReasonDialogProps) {
  const { answers } = useConsole()
  /** Which one is open, counted from 1. 0: none. */
  const [opened, setOpened] = useState(isAsked ? 1 : 0)
  /** A dialog is gone from the screen before the browser tells the page so. Whoever presses the button in between, such as with Escape and Enter at once, gets the next one. */
  const isNext = useRef(false)
  const left = useRef<Left | null>(null)
  const id = useId()
  // nobody has pressed the button of one that a link opens, and where the focus was before, it goes when the dialog closes
  useLayoutEffect(() => {
    if (isAsked) document.getElementById(id)?.focus()
  }, [])
  const show = (number: number): void => {
    onOpen?.()
    setOpened(number)
  }
  /** Where the focus was when somebody pressed the button too early, until the page knows what holds. Whoever has gone on to another place by then gets no dialog. */
  const pressedAt = useRef<Element | null>(null)
  const [early, setEarly] = useState<'waits' | 'over' | null>(null)
  const openLater = (): void => {
    pressedAt.current = document.activeElement
    setEarly('waits')
    void answers.whatHolds(KNOWS_MS).then(() => setEarly('over'))
  }
  /**
   * What begins with what the page knows now, such as a field or the number of the change that it replaces, waits for it. A dialog that only asks why has nothing of before in
   * it: its text goes with the page, and whoever writes the reason right after the press, without a look, writes it into the dialog.
   */
  const waits = (): boolean => (onOpen !== undefined || rest.isForm === true || rest.reasonLabel === null) && answers.isCatchingUp()
  const close = (): void => {
    onClose?.()
    const hasNext = isNext.current
    isNext.current = false
    if (hasNext && !waits()) return show(opened + 1)
    setOpened(0)
    if (hasNext) openLater()
  }
  const open = (): void => {
    if (mayOpen?.() === false) return
    if (opened === 0) show(1)
    else isNext.current = true
  }
  const press = (): void => {
    if (early !== null) return
    if (opened === 0 && waits()) openLater()
    else open()
  }
  useEffect(() => {
    if (early !== 'over') return
    setEarly(null)
    if (offBecause === null && document.activeElement === pressedAt.current) open()
  }, [early])
  return (
    <>
      <Button id={id} look={look} aria-label={named} aria-describedby={of} aria-haspopup="dialog" onClick={offBecause === null ? press : undefined} {...(early !== null && { 'aria-busy': true, className: 'cursor-progress' })} {...(offBecause !== null && { 'aria-disabled': true, 'aria-describedby': offBecause, className: 'cursor-default opacity-50' })}>
        {label}
      </Button>
      {opened > 0 && <Asking key={opened} look={confirmLook} close={close} left={left} {...rest} />}
    </>
  )
}

/** What somebody wrote into a dialog that closed before it was sent, and its question. */
interface Left { title: string; reason: string }

/** The dialog alone, for what opens it in another way than with a button that has a name on it. */
export function Asking({ look, title, confirm, leave, reasonLabel, longest = 2_000, isForm = false, isReady, children, send, failed, refresh, at, hasArrived, said, onDone, stays = false, goesAway, close, left }: Omit<ReasonDialogProps, 'label' | 'named' | 'offBecause' | 'confirmLook' | 'mayOpen' | 'onOpen' | 'onClose'> & { close(): void; left?: { current: Left | null } }) {
  const { answers, voice, address, texts: { t } } = useConsole()
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const scrolls = useRef<HTMLDivElement>(null)
  const problem = useRef<HTMLDivElement>(null)
  // Escape, or a thumb that came to the edge of a telephone: whoever opens it again for the same thing goes on with their sentence
  const [reason, setReason] = useState(() => (left?.current?.title === title ? left.current.reason : ''))
  const [isMissing, setMissing] = useState(false)
  const [isSending, setSending] = useState(false)
  const [last, setLast] = useState<Omit<Failure, 'isHeard'> | null>(null)
  const failure: Failure | null = last && { ...last, isHeard: isHeard(at, last.since) }
  const isBusy = useRef(false)
  const isClosed = useRef(false)
  /** For the end of the dialog: what is true then, and not what was when it opened. */
  const ending = useRef(said)
  ending.current = said
  /** It may be done: it was sent, and nobody has refused it. This does not wait for the drawing, with which a slow computer takes the whole dialog away at once. */
  const wasSent = useRef(false)

  const toHeading = (): void => (typeof goesAway === 'function' ? goesAway() : document.querySelector<HTMLElement>('main h1'))?.focus()
  useEffect(() => {
    openDialog(dialog.current, voice)
    // where there is nothing to write, the browser begins at the first button. Of a deletion that is the one that deletes
    const first = (isForm ? null : field.current) ?? dialog.current?.querySelector<HTMLElement>('input, select, textarea') ?? (look === 'danger' ? dialog.current?.querySelector<HTMLElement>('[data-leaves]') : null)
    beginAt(first, scrolls.current!)
    const here = address.here()
    return () => {
      // the page took the button away while the dialog was open, because what it does was done already
      if (!goesAway || isClosed.current) return
      toHeading()
      if (address.here() === here) voice.say(wasSent.current ? (ending.current() ?? '') : t('reason.gone'))
    }
  }, [])
  useEffect(() => letKeysScroll(scrolls.current!))
  /** What went wrong stands below everything that was filled in, so in a long form nobody would see it. */
  useEffect(() => {
    if (last !== null && !isSending) problem.current?.scrollIntoView({ block: 'nearest' })
  }, [last, isSending])
  const done = (): void => {
    if (left) left.current = null
    // Without a dialog, the page was faster than the answer, and has said it. It can still be there for a moment
    if (dialog.current && !isClosed.current) {
      isClosed.current = true
      dialog.current.close()
      if (goesAway) toHeading()
      voice.say(said() ?? '')
    }
    onDone()
  }
  const closed = (): void => {
    // the focus is on the button again, and Firefox does not say it
    if (!isClosed.current && !wasSent.current) voice.say(t('reason.closed'))
    isClosed.current = true
    close()
  }
  const isThere = failure !== null && failure.error === null && failure.isHeard && (hasArrived?.(failure) ?? false)
  useEffect(() => {
    if (isThere) done()
  }, [isThere])

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (isBusy.current) return
    const why = reason.trim()
    const lacks = reasonLabel !== null && why === ''
    setMissing(lacks)
    // everything that is missing is said at once, and the keyboard goes to the first of it: what is in `children` stands above the reason
    if (isReady?.() === false) return
    if (lacks) return field.current?.focus()
    isBusy.current = true
    setSending(true)
    wasSent.current = true
    try {
      await send(why)
      if (stays) {
        refresh()
        await answers.whatHolds(KNOWS_MS)
      }
      done()
    } catch (error) {
      wasSent.current = !(error instanceof ApiError)
      setLast({ error: error instanceof ApiError ? error : null, reason: why, since: serverNow() })
      refresh()
    } finally {
      isBusy.current = false
      setSending(false)
    }
  }
  return (
    <dialog ref={dialog} aria-labelledby={`${id}-title`} onClose={closed} onKeyDown={letGoFirst} className="m-auto w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-xl border border-subtle bg-floating p-0 text-foreground shadow-elev-3">
      <form onSubmit={(event) => void submit(event)} className="flex max-h-[calc(var(--seen,100dvh)-3rem-2px)] flex-col">
        <h2 id={`${id}-title`} className="shrink-0 border-b border-subtle px-4 py-4 text-title break-words sm:px-6">
          {title}
        </h2>
        <div ref={scrolls} className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-4 sm:px-6 sm:py-5">
          {children}
          {reasonLabel !== null && (
            <div>
              <label htmlFor={`${id}-reason`} className="mb-1 block text-label font-medium">
                {reasonLabel}
              </label>
              <textarea
                ref={field}
                id={`${id}-reason`}
                rows={2}
                maxLength={longest}
                value={reason}
                aria-invalid={isMissing}
                // what is about to be done: Orca leaves the name of the dialog out in Firefox
                aria-describedby={isMissing ? `${id}-missing ${id}-title` : `${id}-title`}
                onChange={(event) => {
                  setReason(event.target.value)
                  if (left) left.current = { title, reason: event.target.value }
                }}
                className={FIELD}
              />
              {isMissing && (
                <p id={`${id}-missing`} role="alert" className="text-label font-medium text-destructive">
                  {t('reason.missing')}
                </p>
              )}
            </div>
          )}
          <div ref={problem} role="alert" className="empty:hidden">
            {failure && !isThere && !isSending && failed(failure)}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-subtle bg-paper px-4 py-3 sm:px-6">
          <Button type="submit" look={look} disabled={isSending}>
            {confirm}
          </Button>
          <Button data-leaves onClick={() => dialog.current?.close()}>{leave ?? t('reason.back')}</Button>
          {/* Away from the buttons: beside them it would push them along, and the second click of a person who clicks twice would hit "Go back" */}
          {isSending && <span className="order-first me-auto max-sm:basis-full text-label text-secondary">{t('reason.sends')}</span>}
        </div>
      </form>
    </dialog>
  )
}

/** Whoever holds Enter down on "Delete" for half a second has read nothing of the question yet: a key that repeats itself presses no button here. */
function letGoFirst(event: KeyboardEvent): void {
  if (event.repeat && event.target instanceof HTMLButtonElement && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
}
