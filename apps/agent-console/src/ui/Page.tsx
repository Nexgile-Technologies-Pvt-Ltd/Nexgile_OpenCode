/** The frame of a page: its heading, the age of what it shows, and what stands there while there is nothing, or no answer. */
import { useEffect, useRef, type ReactNode } from 'react'
import type { Known } from '../state/answers.ts'
import { EVERY_MS, useConnection, useConsole, useNow, useTexts } from '../state/console.tsx'
import { ErrorNotice } from './ErrorNotice.tsx'
import { PRODUCT } from './product.ts'
import { agoIn, clockIn } from './time.ts'

export interface PageProps {
  title: string
  /** What the page shows, as `useAnswer` gives it. With several, the one that the others belong to. */
  known?: Pick<Known<unknown>, 'data' | 'at' | 'error'>
  /** Beside the heading. */
  actions?: ReactNode
  children?: ReactNode
}

export function Page({ title, known, actions, children }: PageProps) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const { awaySince } = useConnection()
  const now = useNow()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    document.title = title === PRODUCT ? title : `${title} · ${PRODUCT}`
  }, [title])
  useEffect(() => {
    // Whoever goes through a list with the keyboard, such as that of the areas, stays in it
    if (address.hasMoved && !document.activeElement?.matches('select, input, textarea')) heading.current?.focus()
  }, [address])
  const at = known?.at ?? null
  const isOld = at !== null && (awaySince !== null || now - at > 3 * EVERY_MS)
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 ref={heading} tabIndex={-1} className="min-w-0 text-title break-words">
          {title}
        </h1>
        {actions}
      </div>
      {isOld && <p className="mb-4 text-label text-secondary">{t('shell.asOf', { time: clockIn(language, at), ago: agoIn(language, now - at) })}</p>}
      {known?.error ? <ErrorNotice error={known.error} /> : known && known.data === undefined ? <Waiting /> : children}
    </>
  )
}

/** Nothing for the first moment, so that a quick answer does not flash. */
function Waiting() {
  const { t } = useTexts()
  const { awaySince } = useConnection()
  return <p className={awaySince === null ? 'animate-[appear_1ms_400ms_both] text-secondary' : 'text-secondary'}>{t(awaySince === null ? 'shell.loading' : 'shell.nothingYet')}</p>
}
