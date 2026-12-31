/**
 * The sets of rules as a workspace's runner gets them (CTL-6; `@nexgile/platform-client` internal/rules.ts): every set that can hold for some work there, and
 * for which work, signed with the platform's own key. The version is a digest of what is in it, so two copies of the platform say the same one, and a heartbeat
 * costs an organisation without any given set one short question.
 *
 * The rules for messages (CTL-13) travel with them: some belong to a set, and hold where it does. Each of the two has its own switch.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { RULES_ANSWER_SECONDS, RULES_ANSWER_TYPE, rulesAudience, type RulesAnswer, type RunnerRulesHeld } from '@nexgile/platform-client/internal'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import type { KeyServices } from '../keys/index.ts'
import { messagesForRunner } from '../message-rules/runner.ts'
import { messageRulesOn } from '../message-rules/switch.ts'
import { meeting, type Through } from './collect.ts'
import { ruleSetsOn } from './switch.ts'

type Content = Omit<RulesAnswer, 'org' | 'ws' | 'version' | 'iat' | 'exp'>

const sorted = <T>(list: readonly T[], key: (one: T) => string): T[] => [...list].sort((a, b) => (key(a) < key(b) ? -1 : 1))

async function contentFor(tx: OrgTx, homeWorkspaceId: string): Promise<Content> {
  const sets = await setsFor(tx, homeWorkspaceId)
  return messageRulesOn(tx.orgId) ? { ...sets, messages: await messagesForRunner(tx, new Map(sets.sets.map(({ id }, at) => [id, at]))) } : sets
}

async function setsFor(tx: OrgTx, homeWorkspaceId: string): Promise<Content> {
  const [about] = await tx.named('rule_sets.any')<{ owner: string; any: boolean }>`
    select owner_user_id::text as owner, exists (select 1 from org_rule_set_places p where p.org_id = w.org_id) as any from workspaces w where w.org_id = ${tx.orgId} and w.id = ${homeWorkspaceId}`
  if (!about) throw new ApiError('not_found')
  const { owner } = about
  if (!about.any || !ruleSetsOn(tx.orgId)) return { owner, sets: [], here: [], people: [], tasks: [], automations: [], doors: [] }
  const m = await meeting(tx, { workspaceId: homeWorkspaceId, people: 'there' })
  const sets = sorted([...m.sets.values()], (set) => set.id)
  const at = new Map(sets.map((set, index) => [set.id, index]))
  const which = (of: ReadonlyMap<string, readonly Through[]>) => [...of.keys()].flatMap((id) => at.get(id) ?? []).sort((a, b) => a - b)
  const by = (all: ReadonlyMap<string, ReadonlyMap<string, readonly Through[]>>) => sorted([...all].map(([id, of]) => ({ id, sets: which(of) })), (one) => one.id)
  return {
    owner,
    sets: sets.map(({ id, name, rules }) => ({ id, name, rules: { ...rules } })),
    here: which(m.here).map((set) => ({ set, through: m.here.get(sets[set]!.id)!.slice(0, 100) })),
    people: by(m.people),
    tasks: by(m.tasks),
    automations: by(m.automations),
    doors: by(m.doors),
  }
}

const versionOf = (content: Content): string => createHash('sha256').update(JSON.stringify(content)).digest('base64url').slice(0, 32)

/** Whether a runner of the organisation gets any rules. */
export const runnersGetRules = (orgId: string): boolean => ruleSetsOn(orgId) || messageRulesOn(orgId)

/** For the heartbeat and the start of a runner: undefined while both switches are off. */
export async function rulesVersion(tx: OrgTx, homeWorkspaceId: string): Promise<string | undefined> {
  return runnersGetRules(tx.orgId) ? versionOf(await contentFor(tx, homeWorkspaceId)) : undefined
}

/** The signed answer for one machine: the workspace's own, or that of one of its threads. */
export async function answerFor(deps: Pick<AppDeps, 'db' | 'now' | 'config'> & { keys: Pick<KeyServices, 'signWithPlatformKey'> }, { orgId, workspaceId, homeWorkspaceId }: { orgId: string; workspaceId: string; homeWorkspaceId: string }): Promise<string> {
  const content = await deps.db.withOrg(orgId, (tx) => contentFor(tx, homeWorkspaceId), { name: 'rule_sets.runner' })
  const iat = Math.floor(deps.now() / 1000)
  const answer: RulesAnswer = { org: orgId, ws: workspaceId, version: versionOf(content), iat, exp: iat + RULES_ANSWER_SECONDS, ...content }
  return deps.keys.signWithPlatformKey({ iss: deps.config.publicUrl, aud: rulesAudience(workspaceId), ...answer }, { typ: RULES_ANSWER_TYPE, maxLifetimeSeconds: RULES_ANSWER_SECONDS })
}

/** The runner took a version over, or could not: the page says since when a workspace holds its rules, and an operator hears of an answer that was refused. */
export async function noteHeld(tx: OrgTx, workspaceId: string, { version, refused, unknown = [], messages }: RunnerRulesHeld, at: Date, log: Pick<Logger, 'warn'>): Promise<void> {
  if (refused) {
    log.warn('A runner refused the rules that it got', { event: 'runner_rules_refused', org_id: tx.orgId, workspace_id: workspaceId, reason: refused })
    return
  }
  if (unknown.length) log.warn('A runner does not know a kind of rule', { event: 'runner_rules_unknown', org_id: tx.orgId, workspace_id: workspaceId, kinds: unknown.join(',') })
  await tx.named('rule_sets.held')`
    insert into workspace_rules_held (org_id, workspace_id, version, unknown, messages, held_at) values (${tx.orgId}, ${workspaceId}, ${version}, ${[...new Set(unknown)].sort()}::jsonb, ${messages ?? false}, ${at})
    on conflict (org_id, workspace_id) do update set version = excluded.version, unknown = excluded.unknown, messages = excluded.messages, held_at = excluded.held_at
    where (workspace_rules_held.version, workspace_rules_held.unknown, workspace_rules_held.messages) is distinct from (excluded.version, excluded.unknown, excluded.messages)`
}

/** Since when the machine of a workspace holds what is said now, and the kinds of rules that it does not know; null: it does not yet. */
export async function heldSince(tx: OrgTx, workspaceId: string): Promise<{ at: Date; unknown: string[] } | null> {
  const [row] = await tx.named('rule_sets.held_since')<{ version: string; at: Date; unknown: string[] }>`
    select h.version, h.held_at as at, h.unknown from workspace_rules_held h join workspaces w on w.id = h.workspace_id and w.state = 'running' where h.org_id = ${tx.orgId} and h.workspace_id = ${workspaceId}`
  return row && row.version === versionOf(await contentFor(tx, workspaceId)) ? { at: row.at, unknown: row.unknown } : null
}
