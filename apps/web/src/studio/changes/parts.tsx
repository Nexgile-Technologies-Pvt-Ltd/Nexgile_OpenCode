/** Pieces of the pages about versions (STU-7). */
import { useRef, type ButtonHTMLAttributes } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { StudioMadeBy, StudioVersion } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { focusLater, useShown, type TakeFocus } from '../meanwhile'
import { studioProblem } from '../studio-errors'

export const LINK = 'text-label-sm font-medium text-accent underline-offset-2 hover:underline'
export const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-accent'
/** For the lines of a list that scrolls: it cuts off a ring that lies outside them. */
export const FOCUS_INSIDE = `${FOCUS} focus-visible:ring-inset`
/** What scrolls in the window of a project. On a phone the whole page does. */
export const SCROLLS = 'min-w-0 flex-1 bg-navigator p-3 sm:p-4 min-[50rem]:min-h-0 min-[50rem]:overflow-y-auto'

const MADE_BY: Readonly<Record<StudioMadeBy, string>> = {
  person: 'studio.changes.maker.person', assistant: 'studio.changes.maker.assistant', git: 'studio.changes.maker.git', review: 'studio.changes.maker.review',
}
/** "Olivia Owner, by hand" */
export const makerWords = (t: TFunction, { madeBy, author }: StudioVersion): string => t(MADE_BY[madeBy], { name: author?.name ?? t('studio.changes.maker.nobody') })
/** "Olivia Owner, by hand, in version 7 on 25 December 2026, 14:05" */
export const makerLine = (t: TFunction, version: StudioVersion): string => t('studio.changes.maker.line', { who: makerWords(t, version), version: version.version, time: formatDateTime(version.at) })

/** What could not be read. Why stands here until it can be read: a notice that goes away would leave a button without a word. */
export function Problem({ error, onRetry, reading = false }: { error: unknown; onRetry(): void; reading?: boolean }) {
  const { t } = useTranslation()
  const problem = studioProblem(error)
  if (problem.silent) return null
  return (
    <div className="flex flex-col items-start gap-2" data-studio-problem={problem.key}>
      <Notice>{t(problem.key, problem.values)}</Notice>
      <SecondaryButton onClick={onRetry} disabled={reading}>{t('common.retry')}</SecondaryButton>
    </div>
  )
}

export const Reading = ({ text }: { text: string }) => <p role="status" className="text-label text-secondary">{text}</p>

/**
 * The way to the next part of a list, right after the list. It keeps the focus while the part is read. After the last part there is no button any
 * more: whoever pressed it with the keyboard goes on at the first new line.
 */
export function MoreButton({ reading, onMore, className = '', ...props }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled' | 'onClick'> & { reading: boolean; onMore(): void }) {
  const button = useRef<HTMLButtonElement>(null)
  const pressed = useRef<{ last: Element; focus: TakeFocus } | null>(null)
  useShown(() => () => {
    if (!pressed.current) return
    const { last, focus } = pressed.current
    // The new lines come with the same change that takes the button away
    requestAnimationFrame(() => {
      const line = last.nextElementSibling
      if (!(line instanceof HTMLElement) || !line.isConnected) return
      const inside = line.querySelector<HTMLElement>('a, button, input, [tabindex]')
      if (!inside) line.tabIndex = -1
      focus(inside ?? line)
    })
  }, [])
  return (
    <SecondaryButton
      {...props} ref={button} aria-disabled={reading} className={`aria-disabled:opacity-60 ${className}`}
      onClick={() => {
        if (reading) return
        const last = button.current?.previousElementSibling?.lastElementChild
        pressed.current = last ? { last, focus: focusLater() } : null
        onMore()
      }}
    />
  )
}
