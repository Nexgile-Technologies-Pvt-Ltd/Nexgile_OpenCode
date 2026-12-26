/**
 * Ordinary sign-ins pass required legal acceptance, then reopen the last
 * product, a guest share or a new personal Cowork space. Explicit return
 * links go to their own routes. Welcome remains available for manual setup.
 */
import { useEffect, useState } from 'react'
import { guestOrgs } from '../guest/orgs'
import { needsPersonalSpace, PersonalSpaceStarter, spaceHomePath } from '../pages/personal-space'
import { platform } from './platform'
import { LoadingScreen } from './LoadingScreen'
import { rootPathFor } from './product-area'
import { navigateShell } from './router'
import { sessionStore, useSession } from './session'
import { AcceptScreen, SessionErrorScreen } from './SignedInRoute'

export default function RootRedirect() {
  const { state, session, error, refresh } = useSession()
  const [starter] = useState(() => new PersonalSpaceStarter({ client: platform, setCurrentOrg: id => sessionStore.setCurrentOrg(id) }))
  useEffect(() => {
    if (state === 'signed-out') {
      navigateShell('/sign-in', { replace: true })
      return
    }
    if (state !== 'signed-in' || !session) return
    let live = true
    // Only a normal sign-in visits this route. Invitations and return links
    // keep their destination. A failed setup falls back to the manual choices.
    const atRoot = () => live && window.location.pathname === '/' && sessionStore.snapshot().session?.user.id === session.user.id
    void rootPathFor(session).then(async path => {
      if (!atRoot()) return
      if (path === '/welcome' && needsPersonalSpace(session.memberships, guestOrgs.snapshot())) {
        const result = await starter.start()
        if (!atRoot() || result.kind === 'busy' || result.kind === 'handled') return
        if (result.kind === 'opened') path = spaceHomePath(result.slug)
      }
      if (atRoot()) navigateShell(path, { replace: true })
    })
    return () => {
      live = false
    }
  }, [state, session, starter])
  if (state === 'error') return <SessionErrorScreen error={error} onRetry={() => void refresh()} />
  if (state === 'legal') return <AcceptScreen />
  return <LoadingScreen />
}
