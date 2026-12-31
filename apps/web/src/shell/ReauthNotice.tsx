/**
 * The short notice before the tab signs in again (WEB-03 step 4): a call answered 401
 * `reauth_required` (an action that needs a recent sign-in), or 403 `sso_required` (PLT-18: the
 * organisation asks for its own identity provider), so the person knows why the sign-in page comes. The session goes to the answer's sign-in address after `REAUTH_NOTICE_MS`; Continue
 * goes at once. Back on the page after `reauth_required`, it says that the action is still to do (`reauth-back.ts`),
 * until the action is done, the notice is closed or the person goes to another page.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cameBackFromReauth } from './reauth-back'
import { onDoneAfterReauth } from './refused-request'
import { useShellPath } from './router'
import { useKnownSession } from './session'

/** Whether the person came to this page with the Back button, so perhaps without signing in. */
function cameWithBack(): boolean {
  const [entry] = performance.getEntriesByType?.('navigation') ?? []
  return (entry as PerformanceNavigationTiming | undefined)?.type === 'back_forward'
}

export function ReauthNotice() {
  const { t } = useTranslation()
  const { reauth, state } = useKnownSession()
  const path = useShellPath()
  const [backOn, setBackOn] = useState<string | null>(null)
  const signedIn = state === 'signed-in'
  useEffect(() => {
    if (signedIn && !reauth && cameBackFromReauth(path) && !cameWithBack()) setBackOn(path)
  }, [path, reauth, signedIn])
  useEffect(() => onDoneAfterReauth(() => setBackOn(null)), [])
  if (!reauth && backOn === path)
    return (
      // it asks for the same press again, so only the notice itself takes presses: the button may stand beside it
      <div className="pointer-events-none fixed inset-x-0 top-14 z-50 flex justify-center px-4" data-reauth-back="">
        <div role="status" className="pointer-events-auto flex max-w-md flex-col items-center gap-2 rounded-lg border border-border bg-background px-4 py-3 text-center shadow-elev-2">
          <p className="text-label text-foreground">{t('web.signIn.reauthBack')}</p>
          <button type="button" onClick={() => setBackOn(null)} className="rounded-md border border-border px-3 py-1 text-label font-medium text-foreground">
            {t('common.close')}
          </button>
        </div>
      </div>
    )
  if (!reauth) return null
  return (
    <div className="fixed inset-x-0 top-14 z-50 flex justify-center px-4" data-reauth-notice="">
      <div role="alert" className="flex max-w-md flex-col items-center gap-2 rounded-lg border border-border bg-background px-4 py-3 text-center shadow-elev-2">
        <p className="text-label text-foreground">{t(reauth.sso ? 'web.signIn.ssoRequired' : 'web.signIn.reauthRequired')}</p>
        <a href={reauth.signInUrl} className="rounded-md bg-accent-solid px-3 py-1 text-label font-medium text-on-accent no-underline">
          {t('web.signIn.reauthContinue')}
        </a>
      </div>
    </div>
  )
}
