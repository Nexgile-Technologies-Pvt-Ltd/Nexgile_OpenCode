/**
 * `/answer/:orgSlug/:setId` (SCP-6): the questions a member of the organisation was asked, from the email or the
 * notification. It needs no right in the project: whoever is asked may be no member of it. Somebody who does not
 * belong to the organisation (any more) goes to the page of its guests, which says what is there for them.
 */
import { useEffect, useMemo, useState } from 'react'
import { navigateShell } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import NotFoundPage from '../../shell/NotFoundPage'
import { platform } from '../../shell/platform'
import { LoadingScreen } from '../../shell/LoadingScreen'
import { useSession } from '../../shell/session'
import { bySlug, useSlugOfToday } from '../../shell/slug-of-today'
import { guestQuestionsPath, isGuestDocumentId } from '../../guest/paths'
import { useOrgPeople } from '../hooks/useOrgPeople'
import { AnswerSheet, type AnswerSource } from './AnswerSheet'

function Member({ orgId, orgName, setId, me }: { orgId: string; orgName: string; setId: string; me: string }) {
  const [needsPeople, setNeedsPeople] = useState(false)
  const people = useOrgPeople(platform, orgId, needsPeople)
  const source = useMemo<AnswerSource>(
    () => ({
      load: () => platform.call('specs.questionSets.mine', { params: { orgId, setId } }),
      answer: (askId, body) => platform.call('specs.questionSets.answer', { params: { orgId, askId }, body }),
    }),
    [orgId, setId],
  )
  return <AnswerSheet source={source} orgName={orgName} people={people} onNeedPeople={() => setNeedsPeople(true)} me={me} />
}

export default function MemberAnswerPage({ params }: ShellPageProps) {
  const { session } = useSession()
  const slug = params.orgSlug ?? ''
  const setId = params.setId ?? ''
  const isId = isGuestDocumentId(setId)
  const org = bySlug(session?.memberships, slug)
  useSlugOfToday(slug, org)
  const isOutside = session !== null && !org && isId
  useEffect(() => {
    if (isOutside) navigateShell(guestQuestionsPath(slug, setId.toLowerCase()), { replace: true })
  }, [isOutside, slug, setId])
  if (!isId) return <NotFoundPage />
  if (!session || !org) return <LoadingScreen />
  return <Member key={`${org.orgId}:${setId}`} orgId={org.orgId} orgName={org.name} setId={setId.toLowerCase()} me={session.user.id} />
}
