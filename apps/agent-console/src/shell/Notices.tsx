/** What is said over every page: the Runtime does not answer, or there is a new version. That the session is over says `SignedOutDialog.tsx`. */
import { useRef, type ReactNode } from 'react'
import { useConnection, useConsole, useTexts } from '../state/console.tsx'
import { Button, ButtonLink } from '../ui/Button.tsx'
import { Notice } from '../ui/Notice.tsx'
import { clockIn } from '../ui/time.ts'
import { Said, useHeard } from '../ui/Voice.tsx'
import { HeldAnswers } from './HeldAnswers.tsx'
import { LeftBehind } from './LeftBehind.tsx'

/** `children`: what went wrong in the frame itself. */
export function Notices({ children }: { children?: ReactNode }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const { saidSince, isBetween, isOldPage } = useConnection()
  /** Whoever sees the page sees that the first sentence is gone. */
  const wasAway = useRef(false)
  wasAway.current ||= saidSince !== null
  useHeard(() => (saidSince === null && wasAway.current ? t('shell.back') : ''), { isAside: true })
  return (
    <>
      <div className="flex flex-col gap-2 px-4 has-[>*>*]:pt-3">
        <Said when="away" isAside className="empty:hidden">
          {saidSince !== null && isBetween && (
            <Notice kind="bad" title={t('shell.between', { time: clockIn(language, saidSince) })}>
              <p className="mb-2">{t('shell.between.more')}</p>
              <ButtonLink href={`${address.base}${address.here().slice(1)}`} target="_blank" rel="noopener">
                {t('shell.between.open')}
              </ButtonLink>
            </Notice>
          )}
          {saidSince !== null && !isBetween && (
            <Notice kind="bad" title={t('shell.away', { time: clockIn(language, saidSince) })}>
              <p>{t('shell.away.more')}</p>
            </Notice>
          )}
        </Said>
        <Said isAside className="empty:hidden">
          {isOldPage && (
            <Notice title={t('shell.newVersion')}>
              <p className="mb-2">{t('shell.newVersion.more')}</p>
              <Button onClick={() => location.reload()}>{t('shell.reload')}</Button>
            </Notice>
          )}
        </Said>
        <div role="alert" className="empty:hidden">
          {children}
        </div>
        <LeftBehind />
      </div>
      <HeldAnswers />
    </>
  )
}
