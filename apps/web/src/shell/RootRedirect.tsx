/**
 * `/` after a sign-in: the first page of the person's organisation, what was shared with a guest, or the first page for somebody who is
 * in no organisation yet (`/welcome`, or `pages/first-run` at once while the terms are still to be accepted). No space is
 * made without being asked for. Explicit return links go to their own routes.
 */
import { useEffect } from 'react'
import { LoadingScreen } from './LoadingScreen'
import { rootPathFor } from './product-area'
import { navigateShell } from './router'
import { sessionStore, useSession } from './session'
import { AcceptScreen, SessionErrorScreen } from './SignedInRoute'
import { useShellTitle } from './titles'

export default function RootRedirect() {
  const { state, session, error, refresh } = useSession()
  useShellTitle(state === 'error' ? 'web.titles.noAnswer' : null)
  useEffect(() => {
    if (state === 'signed-out') {
      navigateShell('/sign-in', { replace: true })
      return
    }
    if (state !== 'signed-in' || !session) return
    let live = true
    // Only a normal sign-in visits this route. Invitations and return links keep their destination.
    void rootPathFor(session).then(path => {
      if (live && window.location.pathname === '/' && sessionStore.snapshot().session?.user.id === session.user.id) navigateShell(path, { replace: true })
    })
    return () => {
      live = false
    }
  }, [state, session])
  if (state === 'error') return <SessionErrorScreen error={error} onRetry={() => void refresh()} />
  if (state === 'legal') return <AcceptScreen />
  return <LoadingScreen />
}
