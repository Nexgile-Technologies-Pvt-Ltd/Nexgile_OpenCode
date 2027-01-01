/**
 * What the platform holds itself of the sets of rules (CTL-6, docs/cloud/rule-sets.md): the size of a machine, the secrets that it hands out, how far
 * something is shared, and the models that it asks without a workspace. Everything else a workspace's runner holds (`apps/cloud-runner/src/rules`).
 *
 * Each function asks nothing of the database while the switch is off, and one short question where no set is given.
 */
import type { OrgTx } from '@nexgile/db'
import type { PreviewReach, ResourceClassName, RuleKind } from '@nexgile/platform-client'
import { isModelAllowed } from '@nexgile/shared/managed-settings/match'
import { bothLists, type HeldRules, SHARING_ORDER, SIZE_ORDER } from '@nexgile/shared/rule-sets'
import { AuthzRefusal } from '../../authz/authorize.ts'
import { type About, type HeldSet, joined, meeting, setsFor, setsOfRepositories } from './collect.ts'
import { ruleSetsOn } from './switch.ts'

export interface RulesOf {
  rules: HeldRules
  /** The sets that make a rule so. */
  setsOf(kind: RuleKind): readonly HeldSet[]
}

type WorkOf = Omit<About, 'people'> & { people?: ReadonlyArray<string | null | undefined> }

/** The sets that hold for work of these people there. */
export async function setsThere(tx: OrgTx, about: WorkOf): Promise<HeldSet[]> {
  if (!ruleSetsOn(tx.orgId)) return []
  const people = [...new Set((about.people ?? []).filter((id) => typeof id === 'string'))]
  const m = await meeting(tx, { ...about, people })
  return [...setsFor(m, { people }).keys()].flatMap((id) => m.sets.get(id) ?? [])
}

/** What the sets say for work of these people there; null: they say nothing. */
export async function rulesFor(tx: OrgTx, about: WorkOf): Promise<RulesOf | null> {
  const sets = await setsThere(tx, about)
  if (sets.length === 0) return null
  const { rules, saidBy } = joined(sets)
  return { rules, setsOf: (kind) => saidBy[kind] ?? [] }
}

/** For the end of a sentence: ` (set of rules: Strict)`. */
export const saidBy = (names: readonly string[]): string => (names.length === 0 ? '' : ` (set${names.length > 1 ? 's' : ''} of rules: ${names.join(', ')})`)

/** A refusal that names the sets. Its `reason` is one word for all kinds, `rule` says which. Administrators read it as `authz.denied` with the same two. */
export const refusedByRules = (kind: RuleKind, sentence: string, held: RulesOf, details: Record<string, unknown> = {}, target?: Record<string, string>): AuthzRefusal => {
  const sets = held.setsOf(kind).map((set) => set.name)
  return new AuthzRefusal(`rule_set.${kind}`, 'rule_set', 'forbidden', { target, message: `${sentence}${saidBy(sets)}.`, details: { reason: 'rule_set', rule: kind, sets, ...details } })
}

// ── the size of a machine ────────────────────────────────────────────────────

const isLarger = (size: ResourceClassName, than: ResourceClassName) => SIZE_ORDER.indexOf(size) > SIZE_ORDER.indexOf(than)

/** Somebody names a size, for a workspace, for a new one with these repositories, or for a thread of theirs. */
export async function mayHaveSize(tx: OrgTx, size: ResourceClassName, about: { workspaceId?: string; repositoryIds?: readonly string[]; people: ReadonlyArray<string | null> }): Promise<void> {
  const held = await rulesFor(tx, about)
  const most = held?.rules.size
  if (held && most && isLarger(size, most)) throw refusedByRules('size', `The machine may be of the size "${most}" at most`, held, { most }, about.workspaceId ? { workspace_id: about.workspaceId } : undefined)
}

/**
 * The size with which a machine starts, when it is a smaller one than it has: a set was given after somebody chose it. The machine of a thread follows its
 * workspace, and whoever started the thread.
 */
export async function smallerAtStart(tx: OrgTx, ws: { id: string; ownerUserId: string; threadOf: string | null; resourceClass: ResourceClassName }): Promise<{ size: ResourceClassName; setIds: string[] } | null> {
  if (ws.resourceClass === SIZE_ORDER[0] || !ruleSetsOn(tx.orgId)) return null
  const [by] = ws.threadOf ? await tx.named('rule_sets.thread_by')<{ id: string | null }>`select started_by::text as id from thread_machines where org_id = ${tx.orgId} and workspace_id = ${ws.id}` : []
  const held = await rulesFor(tx, { workspaceId: ws.threadOf ?? ws.id, people: [ws.ownerUserId, by?.id] })
  const most = held?.rules.size
  return held && most && isLarger(ws.resourceClass, most) ? { size: most, setIds: held.setsOf('size').map((set) => set.id) } : null
}

// ── secrets ──────────────────────────────────────────────────────────────────

/** Which of its secrets a workspace gets, by name; null: all. What the group of a person says counts in each of their chats, where the runner holds it. */
export const secretsOf = async (tx: OrgTx, workspaceId: string): Promise<readonly string[] | null> => (await rulesFor(tx, { workspaceId }))?.rules.secrets ?? null

// ── sharing ──────────────────────────────────────────────────────────────────

/** How far somebody may share, when their place there says `reach`. */
export function within(reach: PreviewReach, held: RulesOf | null): PreviewReach {
  const most = held?.rules.sharing
  return most !== undefined && SHARING_ORDER.indexOf(most) < SHARING_ORDER.indexOf(reach) ? most : reach
}

/** Somebody gives a chat of Specs to the people of its project: as far as a workspace's. */
export async function mayShareChat(tx: OrgTx, userId: string): Promise<void> {
  const held = await rulesFor(tx, { people: [userId] })
  if (held && within('workspace', held) !== 'workspace') throw refusedByRules('sharing', 'The rules do not let you share this chat', held)
}

// ── models that the platform asks itself ─────────────────────────────────────

/** For whom the platform asks a model without a workspace: a person, for a repository. */
export interface AskedFor {
  userId?: string | null
  repositoryIds?: readonly string[]
}
/** Those of the repositories whose own sets keep this model from them. */
export async function closedToModel(tx: OrgTx, model: string, repositoryIds: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>()
  if (!ruleSetsOn(tx.orgId) || repositoryIds.length === 0) return out
  for (const { sets, ids } of await setsOfRepositories(tx, repositoryIds)) {
    const { models } = joined(sets).rules
    if (models && !isModelAllowed({ allowedModels: models }, model)) for (const id of ids) out.add(id)
  }
  return out
}

/** The models that the organisation allows, as far as the sets for this work allow them too; null: all. */
export async function modelsAllowedFor(tx: OrgTx, allowed: readonly string[] | null, { userId, repositoryIds }: AskedFor): Promise<string[] | null> {
  const models = (await rulesFor(tx, { repositoryIds, people: [userId] }))?.rules.models
  return models && allowed ? bothLists(allowed, models) : (models ?? (allowed && [...allowed]))
}
