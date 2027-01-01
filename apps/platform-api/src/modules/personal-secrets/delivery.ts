/**
 * CTL-8 (#2388): what the commands of one person get in a workspace.
 *
 * A runner names the person whose chat, thread or terminal it is (never for work that nobody asked for themselves: an event, a schedule, a door), and here it is
 * looked at whether that can be: they work in the workspace now, or did in the last 24 hours (`worksHere`), are still a member who may work there, and can sign
 * in. Then what counts is what the person says (everywhere, or this workspace or one of its repositories; not ended), what the organisation says (allowed at
 * all, the name, whose value counts), and the names that a set of rules leaves to the workspace (CTL-6; the runner looks once more, with the sets of the chat).
 *
 * `personalSecretsVersion` is in each heartbeat: another one when any of this is different for anybody in the workspace, so that a runner asks again within
 * seconds. Without it (the switch is off, or the organisation allows none) a runner gives nobody anything and takes back what it gave.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { worksThere } from '@nexgile/platform-client'
import type { RunnerPersonalSecrets } from '@nexgile/platform-client/internal'
import { matchesGlob } from '@nexgile/shared/managed-settings/match'
import { worksHere } from '../../cowork/access.ts'
import { ApiError } from '../../http/errors.ts'
import { unpackEncrypted } from '../../notifications/email-data.ts'
import { secretsOf } from '../rule-sets/hold.ts'
import { placeFor } from '../runners/access.ts'
import { isNameAllowed, PERSONAL_SECRET_LABEL, type PersonalSecretsEnv } from './service.ts'
import { type HereRow, namesOfWorkspace, rulesOf, sealedValues, secretsHere } from './store.ts'
import { personalSecretsOn } from './switch.ts'

/** Those that count in the workspace now; null: there are none for anybody here. */
async function counting(tx: OrgTx, workspaceId: string, now: Date, userId: string | null): Promise<HereRow[] | null> {
  if (!personalSecretsOn(tx.orgId)) return null
  const rules = await rulesOf(tx)
  if (!rules.allowed) return null
  const rows = (await secretsHere(tx, workspaceId, now, userId)).filter((row) => isNameAllowed(rules, row.name))
  if (rows.length === 0) return rows
  const only = await secretsOf(tx, workspaceId)
  const taken = rules.wins === 'organization' ? await namesOfWorkspace(tx, workspaceId, now) : null
  return rows.filter((row) => !taken?.has(row.name) && (only === null || only.some((entry) => matchesGlob(entry, row.name))))
}

const versionOf = (rows: readonly HereRow[]): string => {
  const hash = createHash('sha256').update('nexgile-personal-secrets-v1\n')
  for (const row of rows) hash.update(`${row.userId}:${row.id}:${row.version}\n`)
  return `ps_${hash.digest('base64url').slice(0, 22)}`
}

/** For the heartbeat and the start of a runner. */
export async function personalSecretsVersion(tx: OrgTx, workspaceId: string, now: number): Promise<string | undefined> {
  const rows = await counting(tx, workspaceId, new Date(now), null)
  return rows ? versionOf(rows) : undefined
}

export interface AskingRunner {
  orgId: string
  /** The workspace whose people count: of the machine of a thread, the one that the thread belongs to. */
  homeWorkspaceId: string
  workspaceId: string
  runnerInstanceId: string
}

/** What the commands of this person get now: nothing for somebody who does not work here. A value that cannot be opened fails the whole answer. */
export async function secretsForPerson(env: PersonalSecretsEnv, tx: OrgTx, runner: AskingRunner, userId: string, requestId: string): Promise<RunnerPersonalSecrets> {
  const now = new Date(env.now())
  const rows = await counting(tx, runner.homeWorkspaceId, now, userId)
  // the switch is off, or the organisation allows none: the runner takes everything back, as the heartbeat says to it
  if (!rows) throw new ApiError('not_found')
  const mine = rows.length > 0 && (await worksHere(tx, runner.homeWorkspaceId, userId, now)) ? rows : []
  const isHere = mine.length > 0 || worksThere(await placeFor(tx, runner.homeWorkspaceId, userId))
  const version = versionOf(mine)
  const values: Record<string, string> = {}
  for (const row of await sealedValues(tx, mine.map((one) => one.id), now)) {
    const plain = await env.decryptForOrg(tx, { label: PERSONAL_SECRET_LABEL, id: row.id }, unpackEncrypted(new Uint8Array(row.sealed)))
    values[row.name] = new TextDecoder().decode(plain)
    plain.fill(0)
  }
  if (mine.length > 0) {
    const [first] = await tx.named('personal_secrets.delivered')<{ version: string }>`
      insert into runner_deliveries (org_id, runner_instance_id, kind, version, delivered_at) values (${tx.orgId}, ${runner.runnerInstanceId}, 'secrets', ${version}, ${now})
      on conflict (runner_instance_id, kind, version) do nothing returning version`
    if (first) {
      await env.audit.record({
        action: 'personal_secret.delivered', orgId: tx.orgId, actor: { type: 'runner', id: runner.runnerInstanceId }, target: { type: 'workspace', id: runner.workspaceId }, outcome: 'success', requestId,
        details: { user_id: userId, count: mine.length, names: mine.map((row) => row.name) },
      }, tx)
    }
  }
  const ends = mine.flatMap((row) => (row.endsAt ? [row.endsAt.getTime()] : []))
  return { version, env: values, nextEnd: ends.length > 0 ? new Date(Math.min(...ends)).toISOString() : null, isHere }
}
