/** What is said over every page: the Runtime does not answer, there is a new version, or the session is over. */
import { useEffect, useRef, type ReactNode } from 'react'
import { useConnection, useConsole, useTexts } from '../state/console.tsx'
import { Button, ButtonLink } from '../ui/Button.tsx'
import { Notice } from '../ui/Notice.tsx'
import { clockIn } from '../ui/time.ts'

/** `children`: what the frame itself has to say. */
export function Notices({ children }: { children?: ReactNode }) {
  const { t, language } = useTexts()
  const { awaySince, isOldPage } = useConnection()
  // The box for it is always there: a screen reader reads out what comes into a box, and nothing of a box that is new itself
  return (
    <div role="status" className="space-y-2 px-4 not-empty:pt-3">
      {awaySince !== null && (
        <Notice kind="bad" title={t('shell.away', { time: clockIn(language, awaySince) })}>
          <p>{t('shell.away.more')}</p>
        </Notice>
      )}
      {isOldPage && (
        <Notice title={t('shell.newVersion')}>
          <p className="mb-2">{t('shell.newVersion.more')}</p>
          <Button onClick={() => location.reload()}>{t('shell.reload')}</Button>
        </Notice>
      )}
      {children}
    </div>
  )
}

/** The session ended while a page is open. The page stays behind it with what somebody wrote, and goes on after the sign-in in another tab. */
export function SignedOutDialog() {
  const { t } = useTexts()
  const { address } = useConsole()
  const { signedOut } = useConnection()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (signedOut) dialog.current?.showModal()
    else dialog.current?.close()
  }, [signedOut])
  return (
    // Escape would leave a page on which nothing works any more
    <dialog ref={dialog} aria-labelledby="signed-out" onCancel={(event) => event.preventDefault()} className="m-auto max-w-md rounded-xl bg-floating p-6 text-foreground shadow-elev-3">
      <h2 id="signed-out" className="mb-2 text-title">
        {t('shell.signedOut')}
      </h2>
      <p className="mb-4">{t('shell.signedOut.more')}</p>
      <ButtonLink look="main" href={`${address.base}sign-in?to=/signed-in`} target="_blank" rel="noopener">
        {t('shell.signInAgain')}
      </ButtonLink>
    </dialog>
  )
}
