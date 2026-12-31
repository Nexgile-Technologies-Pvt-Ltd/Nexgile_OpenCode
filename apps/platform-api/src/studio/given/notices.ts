/**
 * Who hears of a project that goes to other organisations (LIB-4), in the app and by email. Each notice is written in the transaction of its step, so a step that fails tells nobody. The maker hears
 * what Nexgile decided, whoever reported something hears the answer, and whoever has a copy hears that the project was taken back. No reason and no words of a report are in a notice: they are read on
 * the page, by whoever may see it there.
 */
import type { OrgTx } from '@nexgile/db'
import { peopleWho } from '../../authz/own-roles.ts'
import type { NotificationPayload } from '../../notifications/catalogue.ts'
import type { GivenEnv } from './env.ts'

type Env = Pick<GivenEnv, 'notifier' | 'now'>

/** What somebody at Nexgile did with it: to whoever sent it, and when it was taken down also to the owners and administrators. */
export async function tellMaker(env: Env, tx: OrgTx, given: { id: string; title: string; number: number; sentBy: string | null }, what: NotificationPayload<'studio.given.decided'>['what']): Promise<void> {
  const people = new Set([given.sentBy, ...(what === 'taken_down' ? await peopleWho(tx, 'studio.store.approve') : [])].filter((id) => id !== null))
  await env.notifier.notify(tx, {
    type: 'studio.given.decided', orgId: tx.orgId, recipients: [...people], actorId: null, dedupeKey: `studio:given:${what}:${given.id}:${given.number}:${env.now()}`,
    payload: { givenId: given.id, name: given.title, number: given.number, what },
  })
}

export async function tellReporter(env: Env, tx: OrgTx, report: { id: string; givenId: string; reportedBy: string | null; title: string }): Promise<void> {
  if (report.reportedBy === null) return
  await env.notifier.notify(tx, {
    type: 'studio.given.answered', orgId: tx.orgId, recipients: [report.reportedBy], actorId: null, dedupeKey: `studio:given:answered:${report.id}`, payload: { givenId: report.givenId, name: report.title },
  })
}

/** The project from which this one was made is gone for everybody. The copy stays. */
export async function tellCopy(env: Env, tx: OrgTx, copy: { projectId: string; name: string; recipients: readonly string[] }, given: { id: string; title: string; endedAt: Date }): Promise<void> {
  await env.notifier.notify(tx, {
    type: 'studio.given.ended', orgId: tx.orgId, recipients: copy.recipients, actorId: null, dedupeKey: `studio:given:ended:${given.id}:${given.endedAt.getTime()}:${copy.projectId}`,
    payload: { projectId: copy.projectId, name: copy.name, from: given.title },
  })
}

/** Something waits for the people at Nexgile who check: a project, or a report about one. An email only, because they need not belong to the organisation. */
export async function tellCheckers(env: Env, tx: OrgTx, checkers: readonly string[], about: { id: string } & NotificationPayload<'studio.given.waits'>): Promise<void> {
  const { id, ...payload } = about
  for (const email of checkers) {
    await env.notifier.notify(tx, { type: 'studio.given.waits', orgId: tx.orgId, recipients: { email }, actorId: null, dedupeKey: `studio:given:waits:${payload.what}:${id}:${email}`, payload })
  }
}
