/**
 * LRN-4: the proposals of **Improve our skills** (table `skill_proposals`, docs/specs/skills.md#proposals).
 *
 * `propose` keeps one for a person to decide, and changes nothing else. The server decides whether it is one: the places are of the
 * run's own list and were given to the agent; they are enough (`isEnough`); it fits the skill as it is at this moment; it holds no
 * credential and no address; nothing like it waits, and nothing like it was decided before on more than half as many places; and
 * the project got fewer than `perNight` in this night. The project's row is locked meanwhile, so that two runs count each other's.
 *
 * Readers: everybody who sees the project's skills. A place opens only for who may open it, asked at that moment; the others are a
 * number. Whoever may change a skill's text decides (`document.edit`).
 */
import type { OrgTx } from '@nexgile/db'
import {
  CreateAutomationBody,
  LEARNING_PLACE_KINDS,
  SKILL_LEARNING_LIMITS,
  type LearningPlace,
  type LearningPlaceTarget,
  type SkillEdit,
  type SkillProposal,
  type SkillProposalChange,
  type SkillProposalKind,
  type SkillProposals,
  type SkillProposalState,
  type SkillProposalSummary,
} from '@nexgile/platform-client'
import { MAX_SKILL_BYTES, MAX_SKILLS_PER_PROJECT, withSkillFrontMatter, type SkillCategory } from '@nexgile/spec-model/skills'
import { automationActionsOn } from '../../automations/authz.ts'
import { scheduleProblem, shortestPause } from '../../automations/rules.ts'
import { decodeRunCursor, encodeRunCursor } from '../../automations/store.ts'
import { ApiError } from '../../http/errors.ts'
import { projectSkill } from '../agent-chat/skills.ts'
import { lockProject } from '../project-docs.ts'
import { isProtectedSkill } from '../writing-rules.ts'
import { applyEdits, evidenceOf, frontMatterProblem, isEnough, mayComeAgain, theSame, type Comparable, type Counted, type Evidence } from './rules.ts'
import type { LearningRun } from './runs.ts'

const L = SKILL_LEARNING_LIMITS
const HOUR_MS = 3_600_000

/** What a proposal changes, as it is stored. */
export type StoredChange =
  | { edits: SkillEdit[]; revision: number }
  | { name: string; title: string; markdown: string }
  | { name: string; instructions: string; cron: string; timezone: string }
  | Record<string, never>

export interface ProposalRow {
  id: string
  projectId: string
  kind: SkillProposalKind
  skillId: string | null
  automationId: string | null
  runId: string | null
  forUserId: string | null
  forUserName: string | null
  name: string
  saw: string
  seen: Counted['seen']
  change: StoredChange
  evidence: Evidence[]
  places: number
  people: number
  days: number
  state: SkillProposalState
  reason: string | null
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: Date | null
  createdAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`p.id, p.project_id as "projectId", p.kind, p.skill_id as "skillId", p.automation_id as "automationId", p.run_id as "runId", p.for_user_id as "forUserId",
  (select u.display_name from users u where u.id = p.for_user_id) as "forUserName", p.name, p.saw, p.seen, p.change, p.evidence, p.places, p.people, p.days, p.state, p.reason,
  p.decided_by as "decidedBy", (select u.display_name from users u where u.id = p.decided_by) as "decidedByName", p.decided_at as "decidedAt", p.created_at as "createdAt"`

/** The newest proposals of the project in any state: what a new one is compared with. */
export async function decidedBefore(tx: OrgTx, projectId: string, limit: number): Promise<ProposalRow[]> {
  return tx.named('specs.skill_proposals.before')<ProposalRow>`
    select ${COLUMNS(tx)} from skill_proposals p where p.org_id = ${tx.orgId} and p.project_id = ${projectId} order by p.created_at desc, p.id desc limit ${limit}`
}

// ── making one ────────────────────────────────────────────────────────────────

export type AskedChange =
  | { kind: 'change_skill'; skill: string; edits: SkillEdit[] }
  | { kind: 'new_skill'; name: string; title: string; description: string; category: SkillCategory; text: string }
  | { kind: 'new_automation'; name: string; instructions: string; cron: string; timezone: string }
  | { kind: 'remove_skill'; skill: string }
  | { kind: 'remove_automation'; automation: string }

/** Why nothing was kept: a code for the tool's answer, and a sentence for the agent. */
export class NotProposed extends Error {
  constructor(
    readonly code: 'invalid_input' | 'not_found' | 'limit_reached' | 'version_conflict',
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message)
    this.name = 'NotProposed'
  }
}

interface Made {
  skillId: string | null
  automationId: string | null
  name: string
  change: StoredChange
  adds: string
}

const linesOf = (text: string): Set<string> => new Set(text.split('\n').map((l) => l.trim()).filter(Boolean))
/** The lines that the edits bring, or else those that they take out. */
function addsOf(edits: readonly SkillEdit[]): string {
  const of = (from: (e: SkillEdit) => string, without: (e: SkillEdit) => string) => edits.flatMap((e) => [...linesOf(from(e))].filter((l) => !linesOf(without(e)).has(l)))
  const put = of((e) => e.put, (e) => e.find)
  return (put.length > 0 ? put : of((e) => e.find, (e) => e.put)).join('\n')
}
const addsOfStored = (change: StoredChange): string => {
  if ('edits' in change) return addsOf(change.edits)
  if ('markdown' in change) return `${change.name} ${change.title}\n${change.markdown}`
  return 'instructions' in change ? `${change.name}\n${change.instructions}` : ''
}

async function skillChange(tx: OrgTx, projectId: string, a: Extract<AskedChange, { kind: 'change_skill' }>): Promise<Made> {
  const skill = await projectSkill(tx, projectId, { name: a.skill })
  if (!skill) throw new NotProposed('not_found', `The project has no skill ${a.skill} (any more). list_skills lists its skills.`)
  const applied = applyEdits(skill.markdown, a.edits)
  if (!applied.ok) {
    throw new NotProposed('version_conflict', `edits[${applied.edit}].find ${applied.why === 'twice' ? 'stands more than once in the skill: take a longer piece that stands there once' : 'does not stand in the skill as it is now: read it again with read_skill and copy the piece exactly'}.`, {
      reason: applied.why,
      edit: applied.edit,
    })
  }
  if (applied.text === skill.markdown) throw new NotProposed('invalid_input', 'The change leaves the skill as it is.')
  const added = [...applied.text].length - [...skill.markdown].length
  if (added > L.addedChars) throw new NotProposed('limit_reached', `The change adds ${added} characters, and one proposal may add ${L.addedChars}: propose the smallest thing that helps.`, { max: L.addedChars })
  if (Buffer.byteLength(applied.text, 'utf8') > MAX_SKILL_BYTES) throw new NotProposed('limit_reached', 'The skill would be longer than a skill may be.', { max: MAX_SKILL_BYTES })
  const problem = frontMatterProblem(skill.markdown, applied.text)
  if (problem) throw new NotProposed('invalid_input', `Nothing was proposed: ${problem}.`)
  const adds = addsOf(a.edits)
  const there = linesOf(skill.markdown)
  if (a.edits.some((e) => e.put.trim() !== '') && [...linesOf(adds)].every((l) => there.has(l)) && added >= 0) {
    throw new NotProposed('invalid_input', 'The skill says these words already: propose nothing for this pattern, or something else.', { reason: 'there_already' })
  }
  return { skillId: skill.id, automationId: null, name: skill.title, change: { edits: a.edits, revision: skill.revision }, adds }
}

async function newSkill(tx: OrgTx, projectId: string, a: Extract<AskedChange, { kind: 'new_skill' }>): Promise<Made> {
  const [taken] = await tx.named('specs.skill_proposals.skill_names')<{ named: boolean; n: number }>`
    select coalesce(bool_or(name = ${a.name}), false) as named, count(*)::int as n from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'skill' and deleted_at is null`
  if (taken?.named) throw new NotProposed('invalid_input', `The project has a skill ${a.name}: propose a change of it, or another name.`, { reason: 'name_taken' })
  if ((taken?.n ?? 0) >= MAX_SKILLS_PER_PROJECT) throw new NotProposed('limit_reached', 'The project has as many skills as it may have.', { max: MAX_SKILLS_PER_PROJECT })
  const text = /^#\s/.test(a.text.trim()) ? a.text.trim() : `# ${a.title}\n\n${a.text.trim()}`
  const markdown = withSkillFrontMatter(`${text}\n`, { name: a.name, description: a.description, category: a.category })
  return { skillId: null, automationId: null, name: a.title, change: { name: a.name, title: a.title, markdown }, adds: `${a.name} ${a.title}\n${markdown}` }
}

function newAutomation(a: Extract<AskedChange, { kind: 'new_automation' }>): Made {
  const trigger = { type: 'schedule' as const, cron: a.cron, timezone: a.timezone }
  const body = CreateAutomationBody.safeParse({ name: a.name, enabled: false, trigger, action: { type: 'agent_prompt', instructions: a.instructions } })
  if (!body.success) throw new NotProposed('invalid_input', `Nothing was proposed: ${body.error.issues[0]?.path.join('.') ?? 'it'} ${body.error.issues[0]?.message ?? 'is not right'}.`)
  const problem = scheduleProblem(trigger)
  if (problem) throw new NotProposed('invalid_input', `Nothing was proposed: ${problem.path} ${problem.message}.`)
  if ((shortestPause(trigger) ?? HOUR_MS) < HOUR_MS) throw new NotProposed('invalid_input', 'Nothing was proposed: newAutomation.cron starts more than once an hour. Take the time at which the person asks, mostly once a day.')
  return { skillId: null, automationId: null, name: a.name, change: { name: a.name, instructions: a.instructions, cron: a.cron, timezone: a.timezone }, adds: `${a.name}\n${a.instructions}` }
}

async function removal(tx: OrgTx, projectId: string, a: Extract<AskedChange, { kind: 'remove_skill' | 'remove_automation' }>, ownAutomationId: string): Promise<Made> {
  if (a.kind === 'remove_skill') {
    const skill = await projectSkill(tx, projectId, { name: a.skill })
    if (!skill) throw new NotProposed('not_found', `The project has no skill ${a.skill} (any more). list_skills lists its skills.`)
    const [doc] = await tx.named('specs.skill_proposals.source')<{ source: string | null }>`select skill_source as source from spec_documents where org_id = ${tx.orgId} and id = ${skill.id}`
    if (isProtectedSkill(doc?.source ?? null)) throw new NotProposed('invalid_input', `${a.skill} holds the project's writing rules and cannot be removed: propose a change of it instead.`)
    return { skillId: skill.id, automationId: null, name: skill.title, change: {}, adds: '' }
  }
  const [automation] = await tx.named('specs.skill_proposals.automation')<{ id: string; name: string }>`
    select id, name from automations where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${a.automation} and id <> ${ownAutomationId}`
  if (!automation) throw new NotProposed('not_found', 'The project has no other automation of that id.')
  return { skillId: null, automationId: automation.id, name: automation.name, change: {}, adds: '' }
}

/** Whom a new automation is for: the one person who shared every chat behind it. */
async function theOnePerson(tx: OrgTx, evidence: readonly Evidence[]): Promise<string | null> {
  if (evidence.some((e) => e.k !== 'chat')) return null
  const rows = await tx.named('specs.skill_proposals.shared_by')<{ who: string | null }>`
    select distinct shared_by as who from spec_work_item_shared_chats where org_id = ${tx.orgId} and id = any(${`{${evidence.map((e) => e.id).join(',')}}`}::uuid[])`
  return rows.length === 1 ? rows[0]!.who : null
}

export interface ProposeInput {
  learning: LearningRun
  automationId: string
  saw: string
  places: readonly number[]
  change: AskedChange
  now: Date
  /** A Test checks everything and keeps nothing. */
  test: boolean
}

export async function propose(tx: OrgTx, input: ProposeInput): Promise<{ id: string | null; counted: Counted; left: number }> {
  const { learning, now } = input
  const { projectId, runId } = learning
  const wrong = input.places.find((n) => n > learning.handed)
  if (wrong !== undefined) throw new NotProposed('not_found', `There is no place ${wrong} among those you read (1 to ${learning.handed}).`, { place: wrong })
  const places = learning.places.filter((p) => input.places.includes(p.no))
  const counted = evidenceOf(places, learning.counts)
  if (!isEnough(counted)) {
    throw new NotProposed('invalid_input', `Not enough speaks for it: ${counted.places} places of ${counted.people} people on ${counted.days} days, and a proposal needs ${L.minPlaces} places of ${L.minPeople} people or ${L.minDays} days. Leave this pattern out.`, {
      reason: 'too_little',
      places: counted.places,
      people: counted.people,
      days: counted.days,
    })
  }
  await lockProject(tx, projectId)
  const [count] = await tx.named('specs.skill_proposals.count')<{ night: number; waiting: number }>`
    select count(*) filter (where created_at > ${new Date(now.getTime() - L.nightHours * HOUR_MS)})::int as night, count(*) filter (where state = 'waits')::int as waiting
    from skill_proposals where org_id = ${tx.orgId} and project_id = ${projectId}`
  const { night, waiting } = count ?? { night: 0, waiting: 0 }
  if (night >= L.perNight) throw new NotProposed('limit_reached', `The project got ${L.perNight} proposals in this night, and no more are made: end your answer.`, { limit: 'per_night', max: L.perNight })
  if (waiting >= L.waiting) throw new NotProposed('limit_reached', `${waiting} proposals wait for a person, and no more are made before some are decided: end your answer.`, { limit: 'waiting', max: L.waiting })

  const c = input.change
  const made =
    c.kind === 'change_skill' ? await skillChange(tx, projectId, c) : c.kind === 'new_skill' ? await newSkill(tx, projectId, c) : c.kind === 'new_automation' ? newAutomation(c) : await removal(tx, projectId, c, input.automationId)
  const evidence: Evidence[] = places.map(({ no: _no, p: _p, ...e }) => e)
  const asked: Comparable = { kind: c.kind, target: made.skillId ?? made.automationId, adds: made.adds, saw: input.saw, evidence, runId }
  const earlier = (await decidedBefore(tx, projectId, 500)).map((b) => ({ kind: b.kind, target: b.skillId ?? b.automationId, adds: addsOfStored(b.change), saw: b.saw, evidence: b.evidence, runId: b.runId, state: b.state, places: b.places }))
  const before = theSame(asked, earlier).find((b) => !mayComeAgain(b, counted))
  if (before) {
    throw new NotProposed(
      'invalid_input',
      before.state === 'waits'
        ? 'The same is proposed already and waits for a person: leave this pattern out.'
        : `The same was proposed before on ${before.places} places and ${before.state === 'accepted' ? 'accepted' : before.state === 'rejected' ? 'rejected' : 'taken back'}. It comes again only with at least ${2 * before.places} places, and there are ${counted.places}: leave this pattern out.`,
      { reason: before.state === 'waits' ? 'waits_already' : 'decided_already', places: before.places },
    )
  }
  const left = L.perNight - night - 1
  if (input.test) return { id: null, counted, left }
  const id = Bun.randomUUIDv7()
  const forUser = c.kind === 'new_automation' ? await theOnePerson(tx, evidence) : null
  await tx.named('specs.skill_proposals.insert')`
    insert into skill_proposals (id, org_id, project_id, kind, skill_id, automation_id, run_id, for_user_id, name, saw, seen, change, evidence, places, people, days, created_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${c.kind}, ${made.skillId}, ${made.automationId}, ${runId}, ${forUser}, ${[...made.name].slice(0, 300).join('')}, ${input.saw}, ${JSON.stringify(counted.seen)}::text::jsonb,
      ${JSON.stringify(made.change)}::text::jsonb, ${JSON.stringify(evidence)}::text::jsonb, ${counted.places}, ${counted.people}, ${counted.days}, ${now})`
  return { id, counted, left }
}

// ── reading and deciding ──────────────────────────────────────────────────────


export function summaryJson(p: ProposalRow): SkillProposalSummary {
  return {
    id: p.id,
    kind: p.kind,
    name: p.name,
    skillId: p.skillId,
    automationId: p.automationId,
    saw: p.saw,
    seen: LEARNING_PLACE_KINDS.flatMap((kind) => (p.seen[kind] ? [{ kind, places: p.seen[kind][0], of: p.seen[kind][1] }] : [])),
    places: p.places,
    people: p.people,
    days: p.days,
    forUser: p.forUserId ? { id: p.forUserId, name: p.forUserName } : null,
    state: p.state,
    reason: p.reason,
    decidedBy: p.decidedAt ? { id: p.decidedBy, name: p.decidedByName } : null,
    decidedAt: p.decidedAt?.toISOString() ?? null,
    createdAt: p.createdAt.toISOString(),
  }
}

/** The places that this transaction's person may open, with where each opens; of the others only how many. */
export async function evidenceFor(tx: OrgTx, evidence: readonly Evidence[], mayReadAutomations: boolean): Promise<{ evidence: LearningPlace[]; hidden: number }> {
  const idsOf = (of: (e: Evidence) => boolean, id: (e: Evidence) => string | null = (e) => e.id) => `{${[...new Set(evidence.filter(of).flatMap((e) => id(e) ?? []))].join(',')}}`
  const chats = await tx.named('specs.skill_proposals.chats')<{ id: string; title: string; key: string }>`
    select s.id, s.title, p.key || '-' || w.number as key from spec_work_item_shared_chats s
    join work_items w on w.org_id = s.org_id and w.id = s.item_id join spec_projects p on p.org_id = s.org_id and p.id = s.project_id
    where s.org_id = ${tx.orgId} and s.id = any(${idsOf((e) => e.k === 'chat')}::uuid[])`
  const documents = await tx.named('specs.skill_proposals.documents')<{ id: string; title: string; kind: string; slug: string | null; name: string | null }>`
    select d.id, d.title, d.kind, s.slug, d.name from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.deleted_at is null and d.id = any(${idsOf((e) => e.doc !== null, (e) => e.doc)}::uuid[])`
  const items = await tx.named('specs.skill_proposals.items')<{ id: string; title: string; key: string }>`
    select w.id, w.title, p.key || '-' || w.number as key from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
    where w.org_id = ${tx.orgId} and w.id = any(${idsOf((e) => e.k === 'run' && e.item !== null, (e) => e.item)}::uuid[])`
  const runs = mayReadAutomations
    ? await tx.named('specs.skill_proposals.runs')<{ id: string; name: string }>`
        select r.id, a.name from automation_runs r join automations a on a.org_id = r.org_id and a.id = r.automation_id
        where r.org_id = ${tx.orgId} and r.id = any(${idsOf((e) => e.k === 'run' && e.automation !== null)}::uuid[])`
    : []
  const byId = <T extends { id: string }>(rows: readonly T[]) => new Map(rows.map((r) => [r.id, r]))
  const [chat, doc, item, run] = [byId(chats), byId(documents), byId(items), byId(runs)]
  const opened = (e: Evidence): { title: string; target: LearningPlaceTarget } | null => {
    if (e.k === 'chat') {
      const c = chat.get(e.id)
      return c ? { title: c.title, target: { type: 'item', itemKey: c.key, shareId: c.id } } : null
    }
    if (e.k === 'run') {
      const r = e.automation ? run.get(e.id) : undefined
      if (r) return { title: r.name, target: { type: 'run', automationId: e.automation!, runId: e.id } }
      const w = e.item ? item.get(e.item) : undefined
      return w ? { title: w.title, target: { type: 'cloud_run', itemKey: w.key } } : null
    }
    const d = e.doc ? doc.get(e.doc) : undefined
    if (!d) return null
    return { title: d.title, target: { type: 'document', documentId: d.id, kind: d.kind, specSlug: d.slug, name: d.name, threadId: e.k === 'suggestion' ? null : e.id, suggestionId: e.k === 'suggestion' ? e.id : null } }
  }
  const out = evidence.flatMap((e): LearningPlace[] => {
    const o = opened(e)
    return o ? [{ kind: e.k, event: e.e, at: e.at, title: [...o.title].slice(0, 400).join(''), target: o.target }] : []
  })
  return { evidence: out, hidden: evidence.length - out.length }
}

async function changeJson(tx: OrgTx, p: ProposalRow): Promise<SkillProposalChange> {
  if ('edits' in p.change) {
    const skill = p.skillId ? await projectSkill(tx, p.projectId, { id: p.skillId }) : null
    const applied = skill ? applyEdits(skill.markdown, p.change.edits) : null
    return { kind: 'change_skill', edits: p.change.edits, fits: applied?.ok === true, before: skill?.markdown ?? null, after: applied?.ok ? applied.text : null }
  }
  if ('markdown' in p.change) return { kind: 'new_skill', skillName: p.change.name, markdown: p.change.markdown }
  if ('instructions' in p.change) return { kind: 'new_automation', instructions: p.change.instructions, schedule: { cron: p.change.cron, timezone: p.change.timezone } }
  return { kind: p.kind === 'remove_automation' ? 'remove_automation' : 'remove_skill' }
}

async function readProposal(tx: OrgTx, projectId: string, id: string, lock = false): Promise<ProposalRow> {
  const [row] = await tx.named('specs.skill_proposals.read')<ProposalRow>`
    select ${COLUMNS(tx)} from skill_proposals p where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.id = ${id} ${lock ? tx.fragment`for update of p` : tx.fragment``}`
  if (!row) throw new ApiError('not_found')
  return row
}

export async function proposalJson(tx: OrgTx, projectId: string, id: string, reader: { userId: string; canDecide: boolean }): Promise<SkillProposal> {
  const p = await readProposal(tx, projectId, id)
  const mayReadAutomations = (await automationActionsOn(tx, reader.userId, projectId))?.has('automations.read') === true
  return { ...summaryJson(p), change: await changeJson(tx, p), ...(await evidenceFor(tx, p.evidence, mayReadAutomations)), canDecide: reader.canDecide && p.state === 'waits' }
}

export async function listProposals(tx: OrgTx, projectId: string, q: { state: 'waits' | 'decided'; limit: number; cursor?: string | undefined }, canDecide: boolean): Promise<SkillProposals> {
  const after = decodeRunCursor(q.cursor)
  const rows = await tx.named('specs.skill_proposals.list')<ProposalRow & { us: string }>`
    select ${COLUMNS(tx)}, (extract(epoch from p.created_at) * 1000000)::bigint::text as us from skill_proposals p
    where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and (p.state = 'waits') = ${q.state === 'waits'}
      and (${after?.us ?? null}::bigint is null or (p.created_at, p.id) < (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by p.created_at desc, p.id desc limit ${q.limit + 1}`
  const page = rows.slice(0, q.limit)
  const last = page.at(-1)
  const [n] = await tx.named('specs.skill_proposals.waiting')<{ n: number }>`select count(*)::int as n from skill_proposals where org_id = ${tx.orgId} and project_id = ${projectId} and state = 'waits'`
  return { items: page.map(summaryJson), nextCursor: rows.length > q.limit && last ? encodeRunCursor(last.us, last.id) : null, waiting: n?.n ?? 0, canDecide }
}

/** 409 for a proposal that somebody decided already, with who and when. */
export const alreadyDecided = (p: ProposalRow): ApiError =>
  new ApiError('already_decided', undefined, { details: { status: p.state, decidedBy: p.decidedBy, decidedByName: p.decidedByName, decidedAt: p.decidedAt?.toISOString() ?? null } })

/** A person rejects it. The same person rejecting it again changes nothing (null); once somebody else decided, 409. */
export async function rejectProposal(tx: OrgTx, projectId: string, id: string, userId: string, reason: string | null, now: Date): Promise<ProposalRow | null> {
  const p = await readProposal(tx, projectId, id, true)
  if (p.state === 'rejected' && p.decidedBy === userId) return null
  if (p.state !== 'waits') throw alreadyDecided(p)
  await tx.named('specs.skill_proposals.reject')`
    update skill_proposals set state = 'rejected', reason = ${reason}, decided_by = ${userId}, decided_at = ${now} where org_id = ${tx.orgId} and id = ${id}`
  return p
}
