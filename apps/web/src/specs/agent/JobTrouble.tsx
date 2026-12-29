/**
 * QAL: below the words that say that the agent stopped with an error, what the provider of its AI connection said about that time, for the
 * owner or admin who can do something about it, with the way to the settings. The sentence above tells everybody to ask an owner or admin;
 * these are they, and "Try again" does not help while the account has no credit. Nothing for everybody else, for an end with a reason of its
 * own (a cost limit, a time limit), and when the provider reported nothing.
 */
import { useState } from 'react'
import { serverNow } from '../../server-clock'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ConnectionTrouble } from './chat/ConnectionTrouble'
import { mayConnect } from './missing-ai'
import type { ReadinessClient } from './readiness'

export interface JobTroubleProps {
  projectId: string
  /** How the agent's work ended: `turn_failed` is the one that says nothing about why. */
  errorCode: string | null
  /** When the work began; null where nobody says it: it ended just now. */
  at: string | null
  /** The setup card of a connection that does not work stands near by, and says the same. */
  hasCard?: boolean
  client?: ReadinessClient
}

/** Whether the work ended on an error nobody has a reason for: what the provider said may be it. */
export const isUnexplained = (errorCode: string | null): boolean => errorCode === null || errorCode === 'turn_failed'

export function JobTrouble({ projectId, errorCode, at, hasCard = false, client = platform }: JobTroubleProps) {
  const org = useOptionalCurrentOrg()
  const [shownAt] = useState(() => new Date(serverNow()).toISOString())
  if (!org || !mayConnect(org) || !isUnexplained(errorCode)) return null
  return <ConnectionTrouble client={client} orgId={org.orgId} orgSlug={org.slug} projectId={projectId} message={{ status: 'failed', errorCode: null, createdAt: at ?? shownAt }} isAlone={!hasCard} />
}
