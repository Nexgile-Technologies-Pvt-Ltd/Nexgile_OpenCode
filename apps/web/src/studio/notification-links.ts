/**
 * Where Studio's notifications lead (#1580): the page of the release that waits, or that was decided; and the agents for which nobody
 * answers (LIB-1). Imported by
 * `notifications/runtime.ts`, so every alert and inbox row has the link before the area ever loaded.
 */
import type { InboxItem } from '../notifications/inbox-store'
import { payloadString, registerNotificationLink } from '../notifications/links'
import { matchStudioRoute, studioAgentsPath, studioPath, studioProjectPath } from './paths'
import { placeOf, queryOf } from './release/place'

/** An id that is none leads to the next page above: the project's releases, or Studio. */
export function studioReleaseLink(item: Pick<InboxItem, 'payload'>, org: { slug: string }): string {
  const route = matchStudioRoute(`projects/${payloadString(item, 'projectId') ?? ''}/releases`)
  if (route.page !== 'project') return studioPath(org.slug)
  return studioProjectPath(org.slug, route.projectId, route.view, queryOf(placeOf(new URLSearchParams({ release: payloadString(item, 'releaseId') ?? '' }).toString())))
}

registerNotificationLink('studio.release.', studioReleaseLink)
registerNotificationLink('studio.agents.nobody', (_, org) => studioAgentsPath(org.slug, { owner: 'nobody' }))
