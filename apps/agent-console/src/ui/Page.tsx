/** The frame of a page: its heading, the age of what it shows, and what stands there while there is nothing, or no answer. */
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Known } from '../state/answers.ts'
import { EVERY_MS, useConnection, useConsole, useNow, useTexts, type Shown } from '../state/console.tsx'
import { Button } from './Button.tsx'
import { ErrorNotice } from './ErrorNotice.tsx'
import { useInTests } from './ForTests.tsx'
import { linksTo } from './links-to.ts'
import { Notice } from './Notice.tsx'
import { PRODUCT } from './product.ts'
import { agoIn, clockIn } from './time.ts'
import { useHeldVoice } from './Voice.tsx'

/** Whose pages stand below it, in the title of the window: what they belong to, and for somebody with several areas the one that is open. */
const Whose = createContext<{ of: string; area?: string | undefined }>({ of: PRODUCT })
export const WhosePages = Whose.Provider

export interface PageProps {
  title: string
  /** Whose page it is, when it is not that of those around it. */
  of?: string | undefined
  /** What is open on this page, such as one thing of its list: the title of the window names it first. */
  open?: string | null
  /** Which one of several pages stands below this heading, when they have one together, such as the parts of a knowledge base. */
  part?: string
  /** What the page shows, as `useAnswer` gives it. With several, the one that the others belong to. */
  known?: Pick<Known<unknown>, 'data' | 'at' | 'error'> & Partial<Pick<Shown<unknown>, 'refresh' | 'isLost'>>
  /** Above the heading, such as the way back to the list that this page belongs to. */
  above?: ReactNode
  /** Beside the heading. */
  actions?: ReactNode
  children?: ReactNode
}

export function Page({ title, of: own, open = null, part, known, above, actions, children }: PageProps) {
  const { of, area } = useContext(Whose)
  const isForTests = useInTests()
  const { address } = useConsole()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    // first, so that a narrow tab, the history and the head of a printed page show it
    const names = new Set((open === null ? [title, own, area, own === undefined ? of : null] : [open, title, area]).filter((name) => name !== null && name !== undefined))
    document.title = `${isForTests ? 'Test: ' : ''}${[...names].join(' · ')}`
  }, [title, own, of, area, open, isForTests])
  useEffect(() => {
    // Whoever goes through a list with the keyboard, such as that of the areas, stays in it
    if (!address.hasMoved || document.activeElement?.matches('select, input, textarea')) return
    // After "back", the browser shows the place where the person was. The keyboard goes on there too, and not at the start of a long list
    const links = address.cameBackFrom === null ? [] : linksTo(address.cameBackFrom)
    const link = links[address.cameBackBy] ?? links[0]
    if (link) link.focus({ preventScroll: true })
    else heading.current?.focus()
  }, [])
  const wasPart = useRef(part)
  useEffect(() => {
    if (wasPart.current === part) return
    wasPart.current = part
    // A tab that was pressed is still there, and the person goes on beside it. A button or a link of the part before is gone: the next one begins at its beginning.
    // After "back", the browser shows the place where the person was
    if (![null, document.body, heading.current].includes(document.activeElement as HTMLElement | null)) return
    heading.current?.focus({ preventScroll: true })
    if (address.cameBackFrom === null) window.scrollTo(0, 0)
  }, [part])
  return (
    <>
      {above}
      <div className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-3 sm:mb-7">
        <h1 ref={heading} tabIndex={-1} className="min-w-0 text-3xl font-semibold tracking-tight wrap-anywhere">
          {title}
        </h1>
        {actions}
      </div>
      <Unsaid />
      {known ? <KnownPart known={known}>{children}</KnownPart> : children}
    </>
  )
}

/** A part of the page did not come, and nothing on the page speaks about it: a card that is away would look as if there was none. */
function Unsaid() {
  const { t } = useTexts()
  const { answers } = useConsole()
  const error = useSyncExternalStore(answers.watch, answers.unsaid, answers.unsaid)
  return (
    error && (
      <div role="alert" className="mb-4">
        <Notice kind="bad">{t('shell.error.part')}</Notice>
        <TryAgain error={error} />
      </div>
    )
  )
}

export interface KnownPartProps {
  known: NonNullable<PageProps['known']>
  /** The page has another part above, which says already that the Runtime does not answer and how old everything is. */
  isSecond?: boolean
  children?: ReactNode
}

/** A part of a page that shows what the Runtime answered: with its age when it is old, and what stands there without an answer. */
export function KnownPart({ known, isSecond = false, children }: KnownPartProps) {
  const { t, language } = useTexts()
  const { saidSince } = useConnection()
  const now = useNow()
  const { at, error, data, refresh, isLost } = known
  const isSaid = isSecond && saidSince !== null
  const isOld = !isSaid && at !== null && (saidSince !== null || now - at > 3 * EVERY_MS)
  return (
    <>
      {isOld && <p className="mb-4 text-label text-secondary">{t('shell.asOf', { time: clockIn(language, at), ago: agoIn(language, now - at) })}</p>}
      <Failed error={error} refresh={refresh} isPage />
      {error ? null : data !== undefined ? children : isSaid ? <span hidden data-not-yet="" /> : <Waiting isLost={isLost} />}
    </>
  )
}

/** In the place of a part of which nobody knows yet whether there is one. What stands below it waits for the answer too, and does not move away under a finger. */
export function MayCome({ known }: { known: Pick<Known<unknown>, 'data' | 'error'> }) {
  return known.data === undefined && !known.error && <div data-answer-waits="" />
}

/** Why the Runtime said no, with a way to ask once more after a mistake of its own. Nothing while there is no error. */
export function Failed({ error, refresh, isPage = false }: Pick<Known<unknown>, 'error'> & { refresh?: Shown<unknown>['refresh'] | undefined; isPage?: boolean }) {
  return (
    error && (
      <>
        <ErrorNotice error={error} isPage={isPage} />
        {error.status >= 500 && <TryAgain error={error} refresh={refresh} />}
      </>
    )
  )
}

/** After a mistake of the Runtime. The page asks again by itself, but nobody has to wait for that. */
export function TryAgain({ error, refresh }: { error: NonNullable<Known<unknown>['error']>; refresh?: Shown<unknown>['refresh'] | undefined }) {
  const { t } = useTexts()
  const { answers, voice } = useConsole()
  const [asks, setAsks] = useState(false)
  const now = useRef(error)
  now.current = error
  const isThere = useRef(false)
  useEffect(() => {
    isThere.current = true
    return () => void (isThere.current = false)
  }, [])
  const ask = async (): Promise<void> => {
    setAsks(true)
    await answers.askFailed(refresh)
    if (!isThere.current) return
    setAsks(false)
    // the sentence above stays as it is, so nothing would be read out
    if (now.current === error) voice.say(t('shell.again.same'))
  }
  return (
    <Button className="mt-3" disabled={asks} onClick={() => void ask()}>
      {t('shell.again')}
    </Button>
  )
}

/** Nothing for the first moment, so that a quick answer does not flash. `isLost`: this answer alone does not come, as `useAnswer` says. */
export function Waiting({ label, isLost = false }: { label?: string; isLost?: boolean | undefined }) {
  const { t } = useTexts()
  const { awaySince } = useConnection()
  const isOnTheWay = awaySince === null && !isLost
  // with words of its own it is an answer that somebody has asked for on this page, such as a search. That takes long, and leaves the keyboard where it is
  useHeldVoice(isOnTheWay && label === undefined)
  return (
    <p data-not-yet="" data-answer-waits={isOnTheWay ? '' : undefined} className={`flex min-h-12 items-center gap-2 rounded-lg border border-subtle bg-paper px-4 py-3 text-label-sm text-secondary ${isOnTheWay ? 'animate-[appear_1ms_400ms_both]' : ''}`}>
      {isOnTheWay && <span aria-hidden="true" className="size-4 shrink-0 rounded-full border-2 border-accent border-t-transparent motion-safe:animate-spin" />}
      {isOnTheWay ? label ?? t('shell.loading') : t('shell.nothingYet')}
    </p>
  )
}
