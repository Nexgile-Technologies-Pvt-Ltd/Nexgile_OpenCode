/**
 * RUL-3: who hears of rules to check, through PLT-12's notifier in the transaction of the change:
 *
 * - `specs.rule_checks.sent`: rules wait for the recipient, who did not send them to themselves: one notification for a send,
 *   whatever the number of rules;
 * - `specs.rule_checks.reminder`: rules still wait after 5 and after 10 working days (reminders.ts).
 *
 * Payloads carry the project's id and key, a number and who sent them; never a rule's words. Nobody is told of a project
 * they can no longer open (the catalogue's `resource`).
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecsNotifier } from '../../notifications/producers.ts'

interface NotifyEnv {
  notifier: SpecsNotifier
}

/** Tells everybody in `byPerson` how many rules wait for them since now. */
export async function notifySent(tx: OrgTx, env: NotifyEnv, projectId: string, actorId: string, byPerson: ReadonlyMap<string, number>, now: Date): Promise<void> {
  const others = [...byPerson].filter(([id, n]) => id !== actorId && n > 0)
  if (others.length === 0) return
  const [about] = await tx.named('specs.rule_checks.notify')<{ key: string; actorName: string | null }>`
    select p.key, (select u.display_name from users u where u.id = ${actorId}::uuid) as "actorName" from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  if (!about) return
  for (const [id, count] of others) {
    await env.notifier.notify(tx, {
      type: 'specs.rule_checks.sent',
      orgId: tx.orgId,
      recipients: [id],
      payload: { projectId, projectKey: about.key, count, actorName: about.actorName?.slice(0, 200) ?? null },
      actorId,
      dedupeKey: `rule-checks:${projectId}:${id}:sent:${now.getTime()}`,
    })
  }
}
