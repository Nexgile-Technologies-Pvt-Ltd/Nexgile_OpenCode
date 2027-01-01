/**
 * Where Studio's notifications lead (#1580): the page of the release that waits, or that was decided; the branch that somebody brings into another one (BLD-9); the agents for which nobody
 * answers (LIB-1); the content rules of the organisation (SAF-1); and the members page of a project when somebody let themselves into it (ORG-1), or asks to unlock it (ORG-4); and the note that names
 * somebody (FLW-8); the unit that nobody looks after any more (ORG-3); the new parts of the organisation (RDY-1); the trial that ends soon (HST-1); the page over all Runtimes (OBS-5); the mistake that an agent makes again and again, or the list of all of them (EVA-8); the entry of the business map whose answer was not right (DAT-6); and what the
 * organisation gives to others (LIB-4). Imported by
 * `notifications/runtime.ts`, so every alert and inbox row has the link before the area ever loaded.
 */
import type { InboxItem } from '../notifications/inbox-store'
import { payloadString, registerNotificationLink } from '../notifications/links'
import { settingsPath } from '../settings/registry'
import { isId, matchStudioRoute, studioAgentsPath, studioAllRuntimesPath, studioContentRulesPath, studioFindingPath, studioFindingsPath, studioGivingPath, studioHostedMovePath, studioHostedPath, studioHostedStatePath, studioPath, studioProjectPath, studioSkillPath, studioStoreEntryPath, studioTableLibraryPath, studioTrialPath, studioUnitsPath } from './paths'
import { placeOf, queryOf } from './release/place'
import { placeOf as testsPlace, queryOf as testsQuery } from './tests/place'

/** An id that is none leads to the next page above: the project's releases, or Studio. */
export function studioReleaseLink(item: Pick<InboxItem, 'payload'>, org: { slug: string }): string {
  const route = matchStudioRoute(`projects/${payloadString(item, 'projectId') ?? ''}/releases`)
  if (route.page !== 'project') return studioPath(org.slug)
  return studioProjectPath(org.slug, route.projectId, route.view, queryOf(placeOf(new URLSearchParams({ release: payloadString(item, 'releaseId') ?? '' }).toString())))
}

/** One that is brought from a branch into another one, on the page of the project's branches. An id that is none leads to that page alone. */
export function studioPromotionLink(item: Pick<InboxItem, 'payload'>, org: { slug: string }): string {
  const route = matchStudioRoute(`projects/${payloadString(item, 'projectId') ?? ''}/git`)
  if (route.page !== 'project') return studioPath(org.slug)
  const id = payloadString(item, 'promotionId') ?? ''
  return studioProjectPath(org.slug, route.projectId, route.view, isId(id) ? { bring: id } : {})
}

/** The people of a project, and what is locked in it. */
export function studioAccessLink(item: Pick<InboxItem, 'payload'>, org: { slug: string }): string {
  const route = matchStudioRoute(`projects/${payloadString(item, 'projectId') ?? ''}/members`)
  return route.page === 'project' ? studioProjectPath(org.slug, route.projectId, route.view) : studioPath(org.slug)
}

/** The picture with the note open. The page finds the workflow that it stands on. */
export function studioNoteLink(item: Pick<InboxItem, 'payload'>, org: { slug: string }): string {
  const route = matchStudioRoute(`projects/${payloadString(item, 'projectId') ?? ''}`)
  return route.page === 'project' ? studioProjectPath(org.slug, route.projectId, 'picture', { note: payloadString(item, 'noteId') }) : studioPath(org.slug)
}

/** The number or the table in the business map, where the answers stand that were not right. */
export function studioAnswerLink(item: Pick<InboxItem, 'payload'>, org: { slug: string }): string {
  const route = matchStudioRoute(`projects/${payloadString(item, 'projectId') ?? ''}/map`)
  const [kind, id] = [payloadString(item, 'kind'), payloadString(item, 'entryId')]
  return route.page === 'project' ? studioProjectPath(org.slug, route.projectId, route.view, { entry: kind && id ? `${kind}/${id}` : null }) : studioPath(org.slug)
}

/** The finding. An id that is none leads to the project, and from there to Studio. */
export function studioFindingLink(item: Pick<InboxItem, 'payload'>, org: { slug: string }): string {
  const route = matchStudioRoute(`findings/${payloadString(item, 'projectId') ?? ''}/${payloadString(item, 'findingId') ?? ''}`)
  if (route.page === 'finding') return studioFindingPath(org.slug, route.projectId, route.findingId)
  return studioProjectLink(item, org)
}

/** The page over all agents, as the button of the email opens it: all of them, or what this person looks after. */
export function studioFindingsLink(item: Pick<InboxItem, 'payload'>, org: { slug: string }): string {
  const ofAll = (item.payload as Record<string, unknown> | null)?.ofAll === true
  return studioFindingsPath(org.slug, { only: ofAll ? null : 'mine' })
}

/** The unit. An id that is none leads to the page with all of them. */
export function studioUnitLink(item: Pick<InboxItem, 'payload'>, org: { slug: string }): string {
  const route = matchStudioRoute(`units/${payloadString(item, 'unitId') ?? ''}`)
  return studioUnitsPath(org.slug, route.page === 'units' ? route.unitId : null)
}

/** The project here that was made from one that is gone (LIB-4). */
export function studioProjectLink(item: Pick<InboxItem, 'payload'>, org: { slug: string }): string {
  const route = matchStudioRoute(`projects/${payloadString(item, 'projectId') ?? ''}`)
  return route.page === 'project' ? studioProjectPath(org.slug, route.projectId) : studioPath(org.slug)
}

/** The skill, the decision table or the project in the app store that waits for a second person, or that one decided about (#2215). Skills that came in together are looked at together. */
export function studioLibraryLink({ type, payload }: Pick<InboxItem, 'type' | 'payload'>, org: { slug: string }): string {
  const [what, id] = [payloadString({ payload }, 'what'), payloadString({ payload }, 'id') ?? '']
  if (!isId(id)) return studioPath(org.slug)
  if (what === 'table') return studioTableLibraryPath(org.slug, id)
  if (what === 'app') return studioStoreEntryPath(org.slug, id)
  const more = (payload as Record<string, unknown> | null)?.more
  return studioSkillPath(org.slug, id, {}, type === 'studio.library.waits' && typeof more === 'number' && more > 0 ? '/together' : '')
}

/** On the page of the project's tests: the set with the cases, or the judge. */
export function studioProposalLink(item: Pick<InboxItem, 'payload'>, org: { slug: string }): string {
  const route = matchStudioRoute(`projects/${payloadString(item, 'projectId') ?? ''}/tests`)
  if (route.page !== 'project') return studioPath(org.slug)
  const at = payloadString(item, 'at') ?? ''
  return studioProjectPath(org.slug, route.projectId, route.view, testsQuery(testsPlace(new URLSearchParams(payloadString(item, 'what') === 'set' ? { set: at } : { page: 'judges', judge: at }).toString())))
}

registerNotificationLink('studio.release.', studioReleaseLink)
registerNotificationLink('studio.library.', studioLibraryLink)
registerNotificationLink('studio.proposal.', studioProposalLink)
registerNotificationLink('studio.promotion.', studioPromotionLink)
registerNotificationLink('studio.agents.nobody', (_, org) => studioAgentsPath(org.slug, { owner: 'nobody' }))
registerNotificationLink('studio.rules.', (_, org) => studioContentRulesPath(org.slug))
registerNotificationLink('studio.access.', studioAccessLink)
registerNotificationLink('studio.lock.', studioAccessLink)
registerNotificationLink('studio.note.', studioNoteLink)
registerNotificationLink('studio.unit.', studioUnitLink)
registerNotificationLink('studio.part.', (_, org) => settingsPath(org.slug, 'new-parts'))
registerNotificationLink('studio.answer.', studioAnswerLink)
registerNotificationLink('studio.given.decided', (_, org) => studioGivingPath(org.slug))
registerNotificationLink('studio.given.answered', (_, org) => studioGivingPath(org.slug, { part: 'reported' }))
registerNotificationLink('studio.given.ended', studioProjectLink)
registerNotificationLink('studio.trial.', (_, org) => studioTrialPath(org.slug))
registerNotificationLink('studio.hosted.', (_, org) => studioHostedPath(org.slug))
registerNotificationLink('studio.hosted.break', (_, org) => studioHostedStatePath(org.slug))
registerNotificationLink('studio.hosted.planned', (_, org) => studioHostedStatePath(org.slug))
registerNotificationLink('studio.hosted.takeaway', (_, org) => studioHostedMovePath(org.slug))
registerNotificationLink('studio.finding.', studioFindingLink)
registerNotificationLink('studio.findings.', studioFindingsLink)
registerNotificationLink('studio.all_runtimes.', (_, org) => studioAllRuntimesPath(org.slug))
