/**
 * The short notice before the tab signs in again (WEB-03 step 4): a call answered 401
 * `reauth_required` (an action that needs a recent sign-in), or 403 `sso_required` (PLT-18: the
 * organisation asks for its own identity provider), so the person knows why the sign-in page comes. The session goes to the answer's sign-in address after `REAUTH_NOTICE_MS`; Continue
 * goes at once.
 */
import { useTranslation } from 'react-i18next'
import { useKnownSession } from './session'

export function ReauthNotice() {
  const { t } = useTranslation()
  const { reauth } = useKnownSession()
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
