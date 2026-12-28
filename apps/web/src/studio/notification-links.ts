/**
 * Where Studio's notifications lead (#1580): the page of the release that waits, or that was decided; the agents for which nobody
 * answers (LIB-1); and the members page of a project when somebody let themselves into it (ORG-1), or asks to unlock it (ORG-4). Imported by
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

/** The people of a project, and what is locked in it. */
export function studioAccessLink(item: Pick<InboxItem, 'payload'>, org: { slug: string }): string {
  const route = matchStudioRoute(`projects/${payloadString(item, 'projectId') ?? ''}/members`)
  return route.page === 'project' ? studioProjectPath(org.slug, route.projectId, route.view) : studioPath(org.slug)
}

registerNotificationLink('studio.release.', studioReleaseLink)
registerNotificationLink('studio.agents.nobody', (_, org) => studioAgentsPath(org.slug, { owner: 'nobody' }))
registerNotificationLink('studio.access.', studioAccessLink)
registerNotificationLink('studio.lock.', studioAccessLink)
