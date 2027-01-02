/**
 * Who hears of a plugin (CTL-14, docs/cloud/plugin-rules.md): whoever may change the rules, in the app and by email. Each is written in the transaction of its step,
 * and names the plugin, its version and the workspace, never what stands in a file of it.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { OrgPluginProblem, PluginTrouble } from '@nexgile/platform-client'
import { peopleWho } from '../../authz/own-roles.ts'
import type { Notifier } from '../../notifications/notify.ts'

export interface VersionThere {
  id: string
  name: string
  number: number
  version: string | null
}

/** A host that is away for some hours is no news. That something is gone is asked twice, and what the platform cannot take stays so. */
const TOLD_AT: Readonly<Record<OrgPluginProblem['code'], number>> = { not_read: 4, gone: 2, refused: 1 }

export class PluginNotices {
  constructor(private readonly notifier: Notifier, private readonly now: () => number) {}

  /** New versions wait. Of a marketplace all that one look found are one message. */
  async versions(tx: OrgTx, found: readonly VersionThere[], marketplace: string | null): Promise<void> {
    const [first] = found
    if (!first) return
    await this.notifier.notify(tx, {
      type: 'plugins.version.waits',
      orgId: tx.orgId,
      recipients: await peopleWho(tx, 'rules.manage'),
      dedupeKey: `plugins:waits:${createHash('sha256').update(found.map(({ id, number }) => `${id}:${number}`).join(' ')).digest('hex').slice(0, 32)}`,
      payload: { pluginId: first.id, name: first.name, version: first.version, more: found.length - 1, marketplace },
    })
  }

  /** The place of a plugin or a marketplace cannot be read, for the `tries`-th time one after the other. What is used stays. */
  async place(tx: OrgTx, of: { id: string; name: string; isMarketplace: boolean }, problem: OrgPluginProblem, tries: number): Promise<void> {
    if (tries !== TOLD_AT[problem.code]) return
    await this.notifier.notify(tx, {
      type: 'plugins.place.problem',
      orgId: tx.orgId,
      recipients: await peopleWho(tx, 'rules.manage'),
      dedupeKey: `plugins:place:${of.id}:${problem.code}:${problem.at}`,
      payload: { name: of.name, isMarketplace: of.isMarketplace, problem: problem.code },
    })
  }

  /** A workspace cannot use a plugin as it was taken over. A hundred workspaces with the same trouble are one message a day. */
  async trouble(tx: OrgTx, plugin: { id: string; name: string; what: PluginTrouble }, workspaceId: string): Promise<void> {
    const [workspace] = await tx.named('org_plugins.trouble_at')<{ name: string }>`select name from workspaces where org_id = ${tx.orgId} and id = ${workspaceId}`
    if (!workspace) return
    await this.notifier.notify(tx, {
      type: 'plugins.trouble',
      orgId: tx.orgId,
      recipients: await peopleWho(tx, 'rules.manage'),
      dedupeKey: `plugins:trouble:${plugin.id}:${plugin.what}:${new Date(this.now()).toISOString().slice(0, 10)}`,
      payload: { pluginId: plugin.id, name: plugin.name, what: plugin.what, workspaceId, workspace: workspace.name.slice(0, 200) },
    })
  }
}
