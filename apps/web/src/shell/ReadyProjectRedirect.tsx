/**
 * `/ready-projects/<id>`: a ready project of the app store, asked for by the Console of a Runtime. It knows no organisation, so the tab goes on to the
 * one that the person is in, as `/` does. Whoever is in none makes one first.
 */
import { useEffect } from 'react'
import { LoadingScreen } from './LoadingScreen'
import { navigateShell } from './router'
import type { ShellPageProps } from './routes'
import { homeOrgFor, useSession } from './session'

export const readyProjectPath = (orgSlug: string, readyId: string): string => `/o/${encodeURIComponent(orgSlug)}/studio/store/ready/${encodeURIComponent(readyId)}`

export default function ReadyProjectRedirect({ params }: ShellPageProps) {
  const { session } = useSession()
  const [slug, id] = [session && homeOrgFor(session)?.slug, params['readyId']!]
  useEffect(() => {
    if (slug !== null) navigateShell(slug === undefined ? '/' : readyProjectPath(slug, id), { replace: true })
  }, [slug, id])
  return <LoadingScreen />
}
