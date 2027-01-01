/**
 * BIG-3: `specs.pages.sent`, in the transaction of the change: pages that an agent wrote are with the recipient now. One notification for a
 * send, whatever the number of pages. It carries the project's key, a number and who sent them; never a title or a word of a page.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecsNotifier } from '../../notifications/producers.ts'

export async function notifyPagesSent(tx: OrgTx, notifier: SpecsNotifier, projectId: string, actorId: string, to: string, count: number, now: Date): Promise<void> {
  const [about] = await tx.named('specs.page_sends.notify')<{ key: string; actorName: string | null }>`
    select p.key, (select u.display_name from users u where u.id = ${actorId}::uuid) as "actorName" from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  if (!about) return
  await notifier.notify(tx, {
    type: 'specs.pages.sent',
    orgId: tx.orgId,
    recipients: [to],
    payload: { projectId, projectKey: about.key, count, actorName: about.actorName?.slice(0, 200) ?? null },
    actorId,
    dedupeKey: `pages-sent:${projectId}:${to}:${now.getTime()}`,
  })
}
