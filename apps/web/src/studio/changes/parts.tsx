/** Pieces of the pages about versions (STU-7). */
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { StudioMadeBy, StudioVersion } from '@nexgile/platform-client'
import { LoadingStatus } from '../../shell/LoadingState'
import { OtherAccount } from '../../shell/OtherAccount'
import { useShellPath } from '../../shell/router'
import { formatDateTime } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { focusLater, useShown, type TakeFocus } from '../meanwhile'
import { studioProblem } from '../studio-errors'
import { useKeptAnswer, type Answer } from './use-read'

export const LINK = 'text-label-sm font-medium text-accent rounded-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent'
export const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-accent'
/** For the lines of a list that scrolls: it cuts off a ring that lies outside them. */
export const FOCUS_INSIDE = `${FOCUS} focus-visible:ring-inset`
/** What scrolls in the window of a project. On a phone the whole page does. */
export const SCROLLS = 'min-w-0 flex-1 bg-background px-4 py-3 sm:px-8 sm:py-6 min-[50rem]:min-h-0 min-[50rem]:overflow-y-auto'

const MADE_BY: Readonly<Record<StudioMadeBy, string>> = {
  person: 'studio.changes.maker.person', assistant: 'studio.changes.maker.assistant', git: 'studio.changes.maker.git', review: 'studio.changes.maker.review',
}
/** "Olivia Owner, by hand", or "Olivia Owner, with the token “build-server”" */
export const makerWords = (t: TFunction, { madeBy, author }: StudioVersion): string => {
  const name = author?.name ?? t('studio.changes.maker.nobody')
  return madeBy === 'person' && author?.token !== undefined ? t('studio.changes.maker.token', { name, token: author.token }) : t(MADE_BY[madeBy], { name })
}
/** "Olivia Owner, by hand, in version 7 on 25 December 2026, 14:05" */
export const makerLine = (t: TFunction, version: StudioVersion): string => t('studio.changes.maker.line', { who: makerWords(t, version), version: version.version, time: formatDateTime(version.at) })

/**
 * What could not be read. Why stands here until it can be read: a notice that goes away would leave a button without a word.
 * `isPage`: it is all that the address of this page is about. When it is not there for this person, a colleague may have sent the link, so the page says whom to
 * ask and as whom they are signed in. `beside`: what stands beside the button.
 */
export function Problem({ error, onRetry, reading = false, isPage = false, beside }: { error: unknown; onRetry(): void; reading?: boolean; isPage?: boolean; beside?: ReactNode }) {
  const { t } = useTranslation()
  const path = useShellPath()
  const problem = studioProblem(error)
  if (problem.silent) return null
  const isNotTheirs = isPage && problem.key === 'studio.errors.gone'
  return (
    <div className="flex flex-col items-start gap-2" data-studio-problem={problem.key}>
      <Notice>{isNotTheirs ? t('web.shell.notFound.description') : t(problem.key, problem.values)}</Notice>
      <div className="flex flex-wrap items-center gap-3">
        <SecondaryButton onClick={onRetry} disabled={reading}>{t('common.retry')}</SecondaryButton>
        {beside}
      </div>
      {isNotTheirs && <OtherAccount path={path} isInPage />}
    </div>
  )
}

/**
 * In the place of a field whose choices could not be read. Without it nobody knows that there is something to choose, and the form sends what the person
 * never saw. Nothing while it is read and when it was read.
 */
export function FieldMissing({ label, answer }: { label: string; answer: Pick<Answer<unknown>, 'error' | 'reading' | 'again'> }) {
  // While it is read again, why it is missing stays
  const { error } = useKeptAnswer({ value: null, error: answer.error, reading: answer.reading })
  if (error === null || studioProblem(error).silent) return null
  return <div className="flex min-w-0 flex-col gap-1" data-field-missing=""><p className="text-label-sm font-medium">{label}</p><Problem error={error} reading={answer.reading} onRetry={answer.again} /></div>
}

/**
 * The place of a message that comes later: what is saved, what an answer brought. It is on the page before its first message, and while it is
 * empty it is only out of sight (`sr-only`), not away (`hidden`). Many screen readers pass over a place that comes together with its words.
 *
 * `isResult`: it says what came of a press, so it is also brought into the window (`@nexgile/ui/answer-in-sight`). Not for what changes by itself
 * or while somebody types, such as how many a search finds.
 */
export const SaidHere = ({ isResult, children }: { isResult?: boolean; children: ReactNode }) => (
  <div role="status" data-press-result={isResult ? '' : undefined} className="min-w-0 empty:sr-only">{children}</div>
)

export const Reading = ({ text }: { text: string }) => <LoadingStatus>{text}</LoadingStatus>

/**
 * The way to the next part of a list, right after the list. It keeps the focus while the part is read. Then whoever pressed it goes on at the
 * first new entry: a person who only hears the page would not hear that something came, and after the last part there is no button any more.
 */
export function MoreButton({ reading, onMore, className = '', ...props }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled' | 'onClick'> & { reading: boolean; onMore(): void }) {
  const button = useRef<HTMLButtonElement>(null)
  const pressed = useRef<{ last: Element; focus: TakeFocus } | null>(null)
  const toFirstNew = () => {
    const entry = pressed.current?.last.nextElementSibling
    if (!pressed.current || !(entry instanceof HTMLElement) || !entry.isConnected) return
    const { focus } = pressed.current
    pressed.current = null
    const inside = entry.querySelector<HTMLElement>('a, button, input, select, [tabindex]')
    if (!inside) entry.tabIndex = -1
    focus(inside ?? entry)
  }
  // After every drawing: the entries come with an answer
  useEffect(toFirstNew)
  // The last ones come with the same change that takes the button away
  useShown(() => () => void requestAnimationFrame(toFirstNew), [])
  return (
    <SecondaryButton
      {...props} ref={button} aria-disabled={reading} className={`aria-disabled:opacity-60 ${className}`}
      onClick={() => {
        if (reading) return
        const list = button.current?.previousElementSibling
        const last = (list instanceof HTMLTableElement ? list.tBodies[0] : list)?.lastElementChild
        pressed.current = last ? { last, focus: focusLater() } : null
        onMore()
      }}
    />
  )
}
