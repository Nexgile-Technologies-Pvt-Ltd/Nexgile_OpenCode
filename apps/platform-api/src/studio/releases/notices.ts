/**
 * Who hears of a release (#1580, docs/agents/studio-releases.md#who-is-told), in the app and by email. Each notice is written in the
 * transaction of its step, so a step that is refused or fails tells nobody, and once for each release and step.
 *
 * A notice names the project, the version and who did it. What somebody wrote, what the tests found and the files are on the page of the
 * release, which also shows how it stands by now.
 */
import type { OrgTx } from '@nexgile/db'
import type { NotificationPayload } from '../../notifications/catalogue.ts'
import type { ProjectRow } from '../projects/store.ts'
import type { StudioActor } from '../projects/service.ts'
import type { ReleaseEnv } from './env.ts'
import { namesOf, type ReleaseRow } from './store.ts'

type Env = Pick<ReleaseEnv, 'notifier'>
type Actor = StudioActor & { userId: string }

/** The number of a draft can have 275 characters. */
const VERSION_LETTERS = 60

async function about(tx: OrgTx, actor: Actor, project: Pick<ProjectRow, 'id' | 'title'>, release: Pick<ReleaseRow, 'id' | 'version'>): Promise<NotificationPayload<'studio.release.waits'>> {
  return {
    projectId: project.id, releaseId: release.id, name: project.title, version: release.version.slice(0, VERSION_LETTERS),
    actorName: (await namesOf(tx, [actor.userId])).get(actor.userId) ?? null,
  }
}

/** Somebody asked for a release: `others` are the people who may approve exactly this one. */
export async function tellOthers(env: Env, tx: OrgTx, actor: Actor, project: ProjectRow, release: Pick<ReleaseRow, 'id' | 'version'>, others: readonly string[]): Promise<void> {
  await env.notifier.notify(tx, {
    type: 'studio.release.waits', orgId: tx.orgId, recipients: others, actorId: actor.userId, dedupeKey: `studio:release:waits:${release.id}`,
    payload: await about(tx, actor, project, release),
  })
}

/** What became of a release. `release` is the row from before the step: whoever approved or signed it hears that somebody else ended it. */
export async function tellDecided(env: Env, tx: OrgTx, actor: Actor, project: ProjectRow, release: ReleaseRow, what: NotificationPayload<'studio.release.decided'>['what']): Promise<void> {
  const people = what === 'approved' || what === 'signed' ? [release.askedBy] : [release.askedBy, release.reviewedBy, release.publishedBy]
  await env.notifier.notify(tx, {
    type: 'studio.release.decided', orgId: tx.orgId, recipients: people.filter((id) => id !== null), actorId: actor.userId, dedupeKey: `studio:release:${what}:${release.id}`,
    payload: { ...(await about(tx, actor, project, release)), what },
  })
}
