/**
 * `/` (WEB-03 step 3): signed out, the sign-in page; signed in with no organisation, `/welcome`;
 * else the Agents home of the session's current organisation, or of the first one by name; signed in with the legal
 * documents still to accept (OPS-14), the acceptance screen, then the same. When
 * the platform does not answer, the error screen (a development build adds a link to the
 * development runner, `/__dev/runner`).
 */
import { useEffect } from 'react'
import { LoadingScreen } from './LoadingScreen'
import { navigateShell } from './router'
import { homePathFor, useSession } from './session'
import { AcceptScreen, SessionErrorScreen } from './SignedInRoute'

export default function RootRedirect() {
  const { state, session, error, refresh } = useSession()
  useEffect(() => {
    if (state === 'signed-out') navigateShell('/sign-in', { replace: true })
    else if (state === 'signed-in' && session) navigateShell(homePathFor(session), { replace: true })
  }, [state, session])
  if (state === 'error') return <SessionErrorScreen error={error} onRetry={() => void refresh()} />
  if (state === 'legal') return <AcceptScreen />
  return <LoadingScreen />
}
