/** What is said over every page: the Runtime does not answer, there is a new version, or the session is over. */
import { useEffect, useRef, type ReactNode } from 'react'
import { useConnection, useConsole, useTexts } from '../state/console.tsx'
import { Button, ButtonLink } from '../ui/Button.tsx'
import { Notice } from '../ui/Notice.tsx'
import { openDialog } from '../ui/open-dialog.ts'
import { clockIn } from '../ui/time.ts'
import { Said, useHeard } from '../ui/Voice.tsx'

/** `children`: what went wrong in the frame itself. */
export function Notices({ children }: { children?: ReactNode }) {
  const { t, language } = useTexts()
  const { awaySince, isOldPage } = useConnection()
  /** Whoever sees the page sees that the first sentence is gone. */
  const wasAway = useRef(false)
  wasAway.current ||= awaySince !== null
  useHeard(() => (awaySince === null && wasAway.current ? t('shell.back') : ''), { isAside: true })
  return (
    <div className="flex flex-col gap-2 px-4 has-[>*>*]:pt-3">
      <Said when="away" isAside className="empty:hidden">
        {awaySince !== null && (
          <Notice kind="bad" title={t('shell.away', { time: clockIn(language, awaySince) })}>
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
    </div>
  )
}

/** The session ended while a page is open. The page stays behind it with what somebody wrote, and goes on after the sign-in in another tab. */
export function SignedOutDialog() {
  const { t } = useTexts()
  const { address, voice } = useConsole()
  const { signedOut } = useConnection()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (signedOut) openDialog(dialog.current, voice)
    else dialog.current?.close()
  }, [signedOut])
  return (
    // Escape would leave a page on which nothing works any more
    <dialog ref={dialog} aria-labelledby="signed-out" onCancel={(event) => event.preventDefault()} className="m-auto w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-xl border border-subtle bg-floating p-0 text-foreground shadow-elev-3">
      <div className="flex max-h-[calc(100dvh-3rem-2px)] flex-col">
        <h2 id="signed-out" className="shrink-0 border-b border-subtle px-4 py-4 text-title sm:px-6">
          {t('shell.signedOut')}
        </h2>
        <p className="min-h-0 overflow-y-auto overscroll-contain p-4 sm:px-6 sm:py-5">{t('shell.signedOut.more')}</p>
        <div className="flex shrink-0 justify-end border-t border-subtle bg-paper px-4 py-3 sm:px-6">
          <ButtonLink look="main" href={`${address.base}sign-in?to=/signed-in`} target="_blank" rel="noopener">
            {t('shell.signInAgain')}
          </ButtonLink>
        </div>
      </div>
    </dialog>
  )
}
