/**
 * Which sets of rules meet where (CTL-6, docs/cloud/rule-sets.md, "When several meet"): one place for what the platform holds itself (hold.ts), for what a
 * workspace's runner gets (runner.ts) and for **What holds here?** (here.ts), so that the three cannot say different things.
 *
 * - `here`: a set of the workspace itself, or of one of its repositories. It counts for everything in the workspace. The machine of a thread is its workspace's.
 * - `people`: a set of a group counts for the work of whoever is in it, wherever they work.
 * - `tasks`, `automations`, `doors`: for the runs of a scheduled task or an automation, and for what comes in from outside.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { MODEL_WORDS, type ModelWord, PACKAGE_HOSTS, type RulePlace } from '@nexgile/platform-client'
import { type HeldRules, heldRules, joinRules, whoSaysSo } from '@nexgile/shared/rule-sets'
import type { RuleKind } from '@nexgile/platform-client'
import { uuidArray } from '../../notifications/preferences.ts'
import { chosenWords, offerOf, wordsOf } from '../ai-settings/model-words.ts'
import { rulesIn } from './store.ts'

export interface Through {
  kind: RulePlace
  name: string
}
export interface HeldSet {
  id: string
  name: string
  rules: HeldRules
}
/** The places of a kind that has several of them, by whom or what: a person, a task, an automation, a door. */
type By = Map<string, Map<string, Through[]>>

export interface Meeting {
  /** Every set that is named below, by its id. */
  sets: Map<string, HeldSet>
  here: Map<string, Through[]>
  people: By
  tasks: By
  automations: By
  doors: By
}

export interface About {
  /** The workspace, never the machine of one of its threads. */
  workspaceId?: string | null | undefined
  /** Without a workspace, or beside those of one that is being made. */
  repositoryIds?: readonly string[] | undefined
  /** Whose groups count: `there`: whoever may work in the workspace, and for an agent's workspace everybody. */
  people: readonly string[] | 'there'
}

interface Row {
  setId: string
  kind: RulePlace
  name: string
  /** The person, the task, the automation or the door that it is for; null: for everything here. */
  whose: string | null
}

const ids = (tx: OrgTx, list: readonly string[]) => tx.fragment`${uuidArray(list)}::uuid[]`

export async function meeting(tx: OrgTx, { workspaceId = null, repositoryIds = [], people }: About): Promise<Meeting> {
  const mine = (user: SqlFragment) =>
    people === 'there'
      ? tx.fragment`(exists (select 1 from workspace_access a where a.org_id = ${tx.orgId} and a.workspace_id = ${workspaceId}::uuid and a.user_id = ${user}) or exists (select 1 from workspaces w where w.org_id = ${tx.orgId} and w.id = ${workspaceId}::uuid and w.kind <> 'interactive'))`
      : tx.fragment`${user} = any(${ids(tx, people)})`
  const isRunner = people === 'there'
  const rows = await tx.named('rule_sets.meeting')<Row>`
    with p as (select * from org_rule_set_places where org_id = ${tx.orgId})
    select p.set_id::text as "setId", 'repository' as kind, r.full_name as name, null::text as whose from p join repositories r on r.org_id = p.org_id and r.id = p.repository_id
      where p.repository_id = any(${ids(tx, repositoryIds)}) or exists (select 1 from workspace_repositories wr where wr.org_id = p.org_id and wr.workspace_id = ${workspaceId}::uuid and wr.repository_id = p.repository_id)
    union all
    select p.set_id::text, 'workspace', w.name, null from p join workspaces w on w.org_id = p.org_id and w.id = p.workspace_id where p.workspace_id = ${workspaceId}::uuid and p.task is null
    union all
    select p.set_id::text, 'group', g.name::text, m.user_id::text from p join org_groups g on g.org_id = p.org_id and g.id = p.group_id join org_group_members m on m.org_id = p.org_id and m.group_id = p.group_id where ${mine(tx.fragment`m.user_id`)}
    union all
    select p.set_id::text, 'directory', g.display_name::text, b.user_id::text from p join org_directory_groups g on g.org_id = p.org_id and g.id = p.directory_group_id join org_directory_members m on m.org_id = p.org_id and m.group_id = p.directory_group_id
      join org_directory_people d on d.org_id = m.org_id and d.id = m.person_id and d.active join memberships b on b.org_id = d.org_id and b.user_id = d.user_id where ${mine(tx.fragment`b.user_id`)}
    union all
    select p.set_id::text, 'task', coalesce(t.name, p.task), p.task from p left join cowork_tasks t on t.org_id = p.org_id and t.workspace_id = p.workspace_id and t.task_id = p.task where ${isRunner} and p.workspace_id = ${workspaceId}::uuid and p.task is not null
    union all
    select p.set_id::text, 'automation', a.name, p.automation_id::text from p join automations a on a.org_id = p.org_id and a.id = p.automation_id where ${isRunner}
    union all
    select p.set_id::text, 'door', p.door, p.door from p where ${isRunner} and p.door is not null
    order by 2, 3, 1, 4`
  const out: Meeting = { sets: new Map(), here: new Map(), people: new Map(), tasks: new Map(), automations: new Map(), doors: new Map() }
  if (rows.length === 0) return out
  const sorts: Partial<Record<RulePlace, By>> = { group: out.people, directory: out.people, task: out.tasks, automation: out.automations, door: out.doors }
  for (const { setId, kind, name, whose } of rows) {
    let to = out.here
    const by = sorts[kind]
    if (by) {
      to = by.get(whose!) ?? new Map()
      by.set(whose!, to)
    }
    to.set(setId, [...(to.get(setId) ?? []), { kind, name: name.slice(0, 400) }])
  }
  for (const set of await heldSets(tx, [...new Set(rows.map((row) => row.setId))], workspaceId)) out.sets.set(set.id, set)
  return out
}

/** The sets that were given to these repositories themselves, for each list of sets the repositories that have it. */
export async function setsOfRepositories(tx: OrgTx, repositoryIds: readonly string[]): Promise<Array<{ sets: HeldSet[]; ids: string[] }>> {
  const rows = await tx.named('rule_sets.of_repositories')<{ setIds: string[]; ids: string[] }>`
    select s."setIds", array_agg(s.id order by s.id) as ids
    from (select repository_id::text as id, array_agg(distinct set_id::text order by set_id::text) as "setIds" from org_rule_set_places
      where org_id = ${tx.orgId} and repository_id = any(${ids(tx, repositoryIds)}) group by repository_id) s
    group by s."setIds"`
  if (rows.length === 0) return []
  const sets = new Map((await heldSets(tx, [...new Set(rows.flatMap((row) => row.setIds))], null)).map((set) => [set.id, set]))
  return rows.map((row) => ({ ids: row.ids, sets: row.setIds.flatMap((id) => sets.get(id) ?? []) }))
}

async function heldSets(tx: OrgTx, setIds: readonly string[], workspaceId: string | null): Promise<HeldSet[]> {
  const rows = await tx.named('rule_sets.rules')<{ id: string; name: string; rules: unknown }>`
    select id::text as id, name::text as name, rules from org_rule_sets where org_id = ${tx.orgId} and id = any(${ids(tx, setIds)}) order by lower(name::text), id`
  const sets = rows.map((row) => ({ ...row, rules: rulesIn(row.rules) }))
  const words = sets.some((set) => set.rules.models?.words.length) ? await modelsOfWords(tx, workspaceId) : () => []
  return sets.map(({ id, name, rules }) => ({ id, name, rules: heldRules(rules, { modelsOf: words, packages: PACKAGE_HOSTS }) }))
}

/** The names of the models that stand behind words of the organisation now. A word without a model gives none, so a set of words alone may allow nothing. */
export async function modelsOfWords(tx: OrgTx, workspaceId: string | null): Promise<(words: readonly ModelWord[]) => string[]> {
  const { words: chosen } = await chosenWords(tx)
  const now = wordsOf(await offerOf(tx, workspaceId ?? undefined), chosen, { suggests: true }).words
  return (words) => [...new Set(MODEL_WORDS.flatMap((word) => (words.includes(word) && now?.[word] ? [now[word].model] : [])))]
}

export interface Joined {
  rules: HeldRules
  /** For each kind, the sets that make it so. */
  saidBy: Partial<Record<RuleKind, HeldSet[]>>
}

/** What a list of sets comes to. */
export function joined(sets: readonly HeldSet[]): Joined {
  const all = sets.map((set) => set.rules)
  const rules = joinRules(all)
  return { rules, saidBy: Object.fromEntries((Object.keys(rules) as RuleKind[]).map((kind) => [kind, whoSaysSo(kind, all).map((at) => sets[at]!)])) }
}

/** The sets that count for one piece of work: everything here, and those of these people, and of the task, automation or door that it came from. */
export function setsFor(m: Meeting, work: { people?: readonly string[]; task?: string; automation?: string; door?: string }): Map<string, Through[]> {
  const out = new Map<string, Through[]>()
  const add = (from: ReadonlyMap<string, readonly Through[]> | undefined) => from?.forEach((through, id) => out.set(id, [...(out.get(id) ?? []), ...through]))
  add(m.here)
  for (const person of work.people ?? []) add(m.people.get(person))
  if (work.task) add(m.tasks.get(work.task))
  if (work.automation) add(m.automations.get(work.automation))
  if (work.door) add(m.doors.get(work.door))
  return out
}
