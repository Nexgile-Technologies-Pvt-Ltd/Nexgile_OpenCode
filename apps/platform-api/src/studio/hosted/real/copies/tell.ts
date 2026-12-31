/** Who hears of the copies and the versions of a hosted Runtime (RDY-7): its Owners and Admins, and, of what goes wrong on our side, the operators of Nexgile whom the settings name (`STUDIO_HOSTED_OPERATORS`). */
import type { OrgTx } from '@nexgile/db'
import type { NotificationPayload } from '../../../../notifications/catalogue.ts'
import type { HostedEnv } from '../steps.ts'
import type { HostedRow } from '../store.ts'
import { whoHears } from '../who.ts'

type Told = { [T in 'studio.hosted.update' | 'studio.hosted.restore' | 'studio.hosted.takeaway']: { type: T; payload: NotificationPayload<T> } }['studio.hosted.update' | 'studio.hosted.restore' | 'studio.hosted.takeaway']

/** Once for each `key`. `also`: somebody who hears of it because they asked for it. */
export async function tellPeople(tx: OrgTx, { notifier }: Pick<HostedEnv, 'notifier'>, also: string | null, { type, payload }: Told, key: string): Promise<void> {
  const recipients = await whoHears(tx, also)
  if (recipients.length > 0) await notifier.notify(tx, { type, payload, orgId: tx.orgId, recipients, actorId: null, dedupeKey: `${type}:${key}` } as Parameters<typeof notifier.notify>[1])
}

export type ForOperators = Omit<NotificationPayload<'studio.hosted.operators'>, 'organization' | 'region' | 'problem' | 'version'> & Partial<Pick<NotificationPayload<'studio.hosted.operators'>, 'problem' | 'version'>>

export async function tellOperators(tx: OrgTx, { config, notifier }: Pick<HostedEnv, 'config' | 'notifier'>, { region }: Pick<HostedRow, 'region'>, said: ForOperators, key: string): Promise<void> {
  const [organization] = await tx.named('studio.hosted.organization_name')<{ name: string }>`select name from organizations where id = ${tx.orgId}`
  for (const email of config.watch.operators)
    await notifier.notify(tx, {
      type: 'studio.hosted.operators', orgId: tx.orgId, recipients: { email }, actorId: null, dedupeKey: `studio:hosted:operators:${key}:${email}`,
      payload: { problem: null, version: null, ...said, organization: organization?.name ?? '', region },
    })
}
