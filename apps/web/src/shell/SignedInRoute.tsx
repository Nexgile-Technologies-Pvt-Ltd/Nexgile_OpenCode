/**
 * The sign-in guard of every signed-in route (WEB-03 step 1; routes with `signIn: true`): the page
 * shows once `GET /api/v1/me` says who is signed in. Signed out (at load, after a 401, or when
 * another tab signed out), the tab goes to `/sign-in?returnTo=<path and query>`. When the platform
 * does not answer, the error screen offers Retry; it never sends a signed-in person to sign in.
 * The place in a document that the link names (`#2.1`) waits in this tab meanwhile (`kept-hash.ts`).
 * OPS-07: the restore link of a deleted organisation's email carries its id in the fragment, which `returnTo` never
 * keeps; it goes into the query first (`withRestoreInQuery`), so the restore page shows after the sign-in.
 * OPS-14: while the legal documents are to be accepted (state `legal`), the acceptance screen shows instead of the page,
 * which shows once they are.
 */
import { lazy, useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DEV_RUNNER_PATH } from '../../build/dev-proxy'
import { ErrorScreen } from './ErrorScreen'
import { LoadingScreen } from './LoadingScreen'
import { requestIdOf } from './errors'
import { withRestoreInQuery } from '../privacy/restore-target'
import { keepHash } from './kept-hash'
import { currentReturnTo } from './return-to'
import { requireSignedIn, useSession } from './session'
import { useShellTitle } from './titles'

/** OPS-14's acceptance screen (its own chunk: most sessions never see it). */
export const AcceptScreen = lazy(() => import('../legal/AcceptScreen'))

export function SignedInRoute({ children }: { children: ReactNode }) {
  const { state, error, refresh } = useSession()
  useEffect(() => {
    if (state !== 'signed-out') return
    const returnTo = currentReturnTo(withRestoreInQuery(window.location))
    keepHash(returnTo, window.location.hash)
    requireSignedIn(returnTo)
  }, [state])
  if (state === 'signed-in') return <>{children}</>
  if (state === 'legal') return <AcceptScreen />
  if (state === 'error') return <SessionErrorScreen error={error} onRetry={() => void refresh()} />
  return <LoadingScreen />
}

/**
 * `GET /api/v1/me` failed (network, 5xx): `web.shell.connectionFailed` and Retry. A development
 * build adds a link to the development runner, which needs no platform-api. The tab says so too: with the title of the page before, it
 * would name that page's organisation beside the address of this one.
 */
export function SessionErrorScreen({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation()
  useShellTitle('web.titles.noAnswer')
  const requestId = requestIdOf(error)
  return (
    <ErrorScreen
      message={requestId ? t('web.shell.sessionFailedWithId', { requestId }) : t('web.shell.sessionFailed')}
      requestId={requestId}
      onRetry={onRetry}
    >
      {import.meta.env.DEV && (
        <a href={DEV_RUNNER_PATH} className="text-label-sm text-accent underline-offset-4 hover:underline">
          {t('web.shell.openDevRunner')}
        </a>
      )}
    </ErrorScreen>
  )
}
