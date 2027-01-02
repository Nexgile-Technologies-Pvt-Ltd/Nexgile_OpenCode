import { useEffect, useRef } from 'react'
import { useConnection, useConsole, useTexts } from '../state/console.tsx'
import { ButtonLink } from '../ui/Button.tsx'
import { openDialog } from '../ui/open-dialog.ts'

/**
 * The session ended while a page is open. The page stays behind it with what somebody wrote, and goes on after the sign-in in another tab. Nothing of it is to be seen until then: a
 * session ends because nobody was there for a while, too, and then somebody else may stand before it.
 */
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
    <dialog ref={dialog} aria-labelledby="signed-out" onCancel={(event) => event.preventDefault()} className="backdrop:bg-(--background) m-auto w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-xl border border-subtle bg-floating p-0 text-foreground shadow-elev-3">
      <div className="flex max-h-[calc(var(--seen,100dvh)-3rem-2px)] flex-col">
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
