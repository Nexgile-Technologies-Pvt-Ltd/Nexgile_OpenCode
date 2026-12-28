/**
 * LRN-4: the proposals of **Improve our skills** (table `skill_proposals`, docs/specs/skills.md#proposals).
 *
 * `propose` keeps one for a person to decide, and changes nothing else. The server decides whether it is one: the places are of the
 * run's own list and were given to the agent; they are enough (`isEnough`); it fits the skill as it is at this moment; it holds no
 * credential and no address; nothing like it waits, and nothing like it was decided before on more than half as many places; and
 * the project got fewer than `perNight` in this night. The project's row is locked meanwhile, so that two runs count each other's.
 *
 * Readers: everybody who sees the project's skills. A place opens only for who may open it, asked at that moment; the others are a
 * number. Whoever may change a skill's text decides (`document.edit`), and what accepting one does is in deciding.ts.
 */
import type { OrgTx } from '@nexgile/db'
import {
  CreateAutomationBody,
  LEARNING_PLACE_KINDS,
  SKILL_LEARNING_LIMITS,
  type ChangedLine,
  type LearningPlace,
  type LearningPlaceTarget,
  type SkillEdit,
  type SkillProposal,
  type SkillProposalChange,
  type SkillProposalHinder,
  type SkillProposalKind,
  type SkillProposals,
  type SkillProposalState,
  type SkillProposalSummary,
} from '@nexgile/platform-client'
import { diffLines } from '@nexgile/shared/artifacts/version-diff'
import { roundTrip } from '@nexgile/spec-editor'
import { MAX_SKILL_BYTES, MAX_SKILLS_PER_PROJECT, skillInstructionsOf, withSkillFrontMatter, type SkillCategory } from '@nexgile/spec-model/skills'
import { automationActionsOn } from '../../automations/authz.ts'
import { scheduleProblem, shortestPause } from '../../automations/rules.ts'
import { decodeRunCursor, encodeRunCursor } from '../../automations/store.ts'
import { ApiError } from '../../http/errors.ts'
import { projectSkill } from '../agent-chat/skills.ts'
import { allowedSpecsActions } from '../authz.ts'
import { lockProject } from '../project-docs.ts'
import { getProject } from '../store.ts'
import { isProtectedSkill } from '../writing-rules.ts'
import { applyEdits, evidenceOf, frontMatterProblem, isEnough, mayComeAgain, theSame, within, type Applied, type Comparable, type Counted, type Evidence } from './rules.ts'
import type { LearningRun } from './runs.ts'

const L = SKILL_LEARNING_LIMITS
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
/** Who is accepting a proposal has this long; then the server that did it is taken for gone, and the next one may. */
export const APPLYING_MS = 60_000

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
  applyingAt: Date | null
  versionId: string | null
  beforeVersionId: string | null
  madeSkillId: string | null
  madeAutomationId: string | null
  sentAt: Date | null
  helped: { at: string; seen: Counted['seen'] } | null
}

const COLUMNS = (tx: OrgTx) => tx.fragment`p.id, p.project_id as "projectId", p.kind, p.skill_id as "skillId", p.automation_id as "automationId", p.run_id as "runId", p.for_user_id as "forUserId",
  (select u.display_name from users u where u.id = p.for_user_id) as "forUserName", p.name, p.saw, p.seen, p.change, p.evidence, p.places, p.people, p.days, p.state, p.reason,
  p.decided_by as "decidedBy", (select u.display_name from users u where u.id = p.decided_by) as "decidedByName", p.decided_at as "decidedAt", p.created_at as "createdAt",
  p.applying_at as "applyingAt", p.version_id as "versionId", p.before_version_id as "beforeVersionId", p.made_skill_id as "madeSkillId", p.made_automation_id as "madeAutomationId", p.sent_at as "sentAt", p.helped`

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

/**
 * The skill's text with the change, written as the editor writes it: accepting makes exactly this text, so exactly this one is shown.
 */
export function withEdits(markdown: string, edits: readonly SkillEdit[]): Applied {
  const applied = applyEdits(markdown, edits)
  return applied.ok ? { ok: true, text: roundTrip(applied.text, 'skill') } : applied
}

async function skillChange(tx: OrgTx, projectId: string, a: Extract<AskedChange, { kind: 'change_skill' }>): Promise<Made> {
  const skill = await projectSkill(tx, projectId, { name: a.skill })
  if (!skill) throw new NotProposed('not_found', `The project has no skill ${a.skill} (any more). list_skills lists its skills.`)
  const applied = withEdits(skill.markdown, a.edits)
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

// ── reading ───────────────────────────────────────────────────────────────────

/** Who reads the proposals of a project, and what they may do there. */
export interface ProposalReader {
  userId: string
  now: Date
  mayEdit: boolean
  mayCreate: boolean
  mayComment: boolean
  mayManageAutomations: boolean
}

export async function proposalReader(tx: OrgTx, projectId: string, userId: string, now: Date): Promise<ProposalReader> {
  const project = await getProject(tx, projectId)
  const allowed = project ? (await allowedSpecsActions(tx, { userId }, { id: project.id, orgId: project.orgId, visibility: project.visibility })).allowed : []
  return {
    userId,
    now,
    mayEdit: allowed.includes('document.edit'),
    mayCreate: allowed.includes('spec.create'),
    mayComment: allowed.includes('document.comment'),
    mayManageAutomations: (await automationActionsOn(tx, userId, projectId))?.has('automations.manage') === true,
  }
}

/** What the proposals of a page are about, as it is now. */
interface Subjects {
  skills: ReadonlyMap<string, { id: string; name: string | null; markdown: string; revision: number; sha: string; isDeleted: boolean }>
  automations: ReadonlyMap<string, { id: string; enabled: boolean }>
  versions: ReadonlyMap<string, string>
  names: ReadonlySet<string>
  recommended: ReadonlyMap<string, { people: number; byMe: boolean }>
}

const idArray = (ids: ReadonlyArray<string | null>): string => `{${[...new Set(ids.flatMap((id) => id ?? []))].join(',')}}`

async function subjectsOf(tx: OrgTx, projectId: string, rows: readonly ProposalRow[], userId: string): Promise<Subjects> {
  const skills = await tx.named('specs.skill_proposals.skills')<{ id: string; name: string | null; markdown: string; revision: string; sha: string; isDeleted: boolean }>`
    select id, name, coalesce(markdown, '') as markdown, revision::text as revision, markdown_sha256 as sha, deleted_at is not null as "isDeleted" from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'skill' and id = any(${idArray(rows.flatMap((p) => [p.skillId, p.madeSkillId]))}::uuid[])`
  const automations = await tx.named('specs.skill_proposals.automations')<{ id: string; enabled: boolean }>`
    select id, enabled from automations where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(${idArray(rows.flatMap((p) => [p.automationId, p.madeAutomationId]))}::uuid[])`
  const versions = await tx.named('specs.skill_proposals.versions')<{ id: string; sha: string }>`
    select id, markdown_sha256 as sha from spec_document_versions where org_id = ${tx.orgId} and id = any(${idArray(rows.flatMap((p) => (p.state === 'accepted' ? [p.versionId, p.beforeVersionId] : [])))}::uuid[])`
  const wanted = rows.flatMap((p) => (p.state === 'waits' && 'markdown' in p.change ? [p.change.name] : []))
  const names = await tx.named('specs.skill_proposals.names_taken')<{ name: string }>`
    select name from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'skill' and name = any(${`{${wanted.join(',')}}`}::text[])`
  const recommended = await tx.named('specs.skill_proposals.recommended')<{ id: string; people: number; byMe: boolean }>`
    select proposal_id as id, count(*)::int as people, bool_or(user_id = ${userId}) as "byMe" from skill_proposal_recommendations
    where org_id = ${tx.orgId} and proposal_id = any(${idArray(rows.map((p) => p.id))}::uuid[]) group by proposal_id`
  return {
    skills: new Map(skills.map((s) => [s.id, { ...s, revision: Number(s.revision) }])),
    automations: new Map(automations.map((a) => [a.id, a])),
    versions: new Map(versions.map((v) => [v.id, v.sha])),
    names: new Set(names.map((n) => n.name)),
    recommended: new Map(recommended.map((r) => [r.id, r])),
  }
}

/** The lines that a change brings and takes out, in the order of the text. */
export function changedLines(before: string, after: string): ChangedLine[] {
  return diffLines(before, after).flatMap((l): ChangedLine[] => (l.kind === 'same' || l.text.trim() === '' ? [] : [{ mark: l.kind === 'added' ? 'added' : 'taken_out', text: within(l.text, L.lineChars) }]))
}

/** What a proposal changes, against its subject as it is now; once it is decided, by its own words alone. */
function linesOfChange(p: ProposalRow, now: Subjects): { lines: ChangedLine[]; fits: boolean } {
  if ('markdown' in p.change) return { lines: changedLines('', skillInstructionsOf(p.change.markdown)), fits: true }
  if ('instructions' in p.change) return { lines: changedLines('', p.change.instructions), fits: true }
  if (!('edits' in p.change)) return { lines: [], fits: true }
  const skill = p.skillId ? now.skills.get(p.skillId) : undefined
  if (p.state === 'waits' && skill && !skill.isDeleted) {
    const applied = withEdits(skill.markdown, p.change.edits)
    if (applied.ok) return { lines: changedLines(skill.markdown, applied.text), fits: true }
  }
  return { lines: p.change.edits.flatMap((e) => changedLines(e.find, e.put)), fits: false }
}

/** Whose right accepting a proposal of this kind asks for. */
export const mayAccept = (kind: SkillProposalKind, reader: Pick<ProposalReader, 'mayEdit' | 'mayCreate' | 'mayManageAutomations'>): boolean =>
  ({ change_skill: reader.mayEdit, remove_skill: reader.mayEdit, new_skill: reader.mayCreate, new_automation: reader.mayManageAutomations, remove_automation: reader.mayManageAutomations })[kind]

function hinderOf(p: ProposalRow, now: Subjects, reader: ProposalReader, fits: boolean): SkillProposalHinder | null {
  const skill = p.skillId ? now.skills.get(p.skillId) : undefined
  const may = mayAccept(p.kind, reader)
  switch (p.kind) {
    case 'change_skill':
      return !skill || skill.isDeleted ? 'gone' : !fits ? 'no_longer_fits' : may ? null : 'no_right'
    case 'remove_skill':
      return !skill || skill.isDeleted ? 'gone' : may ? null : 'no_right'
    case 'new_skill':
      return 'markdown' in p.change && now.names.has(p.change.name) ? 'name_taken' : may ? null : 'no_right'
    case 'new_automation':
      return !may ? 'no_right' : p.forUserId !== null && p.forUserId !== reader.userId ? 'not_yours' : null
    case 'remove_automation':
      return !p.automationId || !now.automations.has(p.automationId) ? 'gone' : may ? null : 'no_right'
  }
}

/** Until when an accepted proposal goes back in one press: while what it made is as it made it. */
function goBackUntil(p: ProposalRow, now: Subjects, reader: ProposalReader): Date | null {
  if (p.state !== 'accepted' || p.decidedAt === null || isApplying(p, reader.now)) return null
  const until = new Date(p.decidedAt.getTime() + L.goBackDays * DAY_MS)
  if (until <= reader.now) return null
  const made = (id: string | null) => (id === null ? undefined : now.skills.get(id))
  const isAsMade = (id: string | null) => {
    const skill = made(id)
    return skill !== undefined && !skill.isDeleted && p.versionId !== null && now.versions.get(p.versionId) === skill.sha
  }
  const automation = now.automations.get((p.kind === 'new_automation' ? p.madeAutomationId : p.automationId) ?? '')
  const can: Record<SkillProposalKind, () => boolean> = {
    change_skill: () => reader.mayEdit && isAsMade(p.skillId) && p.beforeVersionId !== null && now.versions.has(p.beforeVersionId),
    new_skill: () => reader.mayEdit && isAsMade(p.madeSkillId),
    remove_skill: () => reader.mayEdit && made(p.skillId)?.isDeleted === true,
    new_automation: () => reader.mayManageAutomations && automation?.enabled === true,
    remove_automation: () => reader.mayManageAutomations && automation?.enabled === false,
  }
  return can[p.kind]() ? until : null
}

/** Somebody is accepting it, or takes it back, at this moment. */
export const isApplying = (p: Pick<ProposalRow, 'applyingAt'>, now: Date): boolean => p.applyingAt !== null && now.getTime() - p.applyingAt.getTime() < APPLYING_MS

export const seenJson = (seen: Counted['seen']) => LEARNING_PLACE_KINDS.flatMap((kind) => (seen[kind] ? [{ kind, places: seen[kind][0], of: seen[kind][1] }] : []))

function summaryJson(p: ProposalRow, now: Subjects, reader: ProposalReader): SkillProposalSummary {
  const { lines, fits } = linesOfChange(p, now)
  const waits = p.state === 'waits'
  const hinder = waits ? hinderOf(p, now, reader, fits) : null
  const skill = now.skills.get((p.kind === 'new_skill' ? p.madeSkillId : p.skillId) ?? '')
  const isHere = skill !== undefined && !skill.isDeleted
  const recommended = now.recommended.get(p.id) ?? { people: 0, byMe: false }
  return {
    id: p.id,
    kind: p.kind,
    name: p.name,
    skillId: p.skillId,
    automationId: p.automationId,
    saw: p.saw,
    seen: seenJson(p.seen),
    places: p.places,
    people: p.people,
    days: p.days,
    forUser: p.forUserId ? { id: p.forUserId, name: p.forUserName } : null,
    state: p.state,
    reason: p.reason,
    decidedBy: p.decidedAt ? { id: p.decidedBy, name: p.decidedByName } : null,
    decidedAt: p.decidedAt?.toISOString() ?? null,
    createdAt: p.createdAt.toISOString(),
    lines: lines.slice(0, L.linesShown),
    linesLeft: Math.max(0, lines.length - L.linesShown),
    schedule: 'cron' in p.change ? { cron: p.change.cron, timezone: p.change.timezone } : null,
    revision: isHere ? skill.revision : null,
    skillName: isHere ? skill.name : null,
    madeAutomationId: p.madeAutomationId,
    canAccept: waits && hinder === null,
    hinder,
    recommended: { people: recommended.people, byMe: recommended.byMe },
    canRecommend: waits && reader.mayComment && (hinder === 'no_right' || hinder === 'not_yours'),
    sentAt: p.sentAt?.toISOString() ?? null,
    canSend: waits && p.kind === 'new_automation' && p.forUserId !== null && p.forUserId !== reader.userId && reader.mayEdit && p.sentAt === null,
    goBackUntil: goBackUntil(p, now, reader)?.toISOString() ?? null,
    helped: p.helped ? { at: p.helped.at, seen: seenJson(p.helped.seen) } : null,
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

function changeJson(p: ProposalRow, now: Subjects): SkillProposalChange {
  if ('edits' in p.change) {
    const skill = p.skillId ? now.skills.get(p.skillId) : undefined
    const before = skill && !skill.isDeleted ? skill.markdown : null
    const applied = before === null ? null : withEdits(before, p.change.edits)
    return { kind: 'change_skill', edits: p.change.edits, fits: applied?.ok === true, before, after: applied?.ok ? applied.text : null }
  }
  if ('markdown' in p.change) return { kind: 'new_skill', skillName: p.change.name, markdown: p.change.markdown }
  if ('instructions' in p.change) return { kind: 'new_automation', instructions: p.change.instructions, schedule: { cron: p.change.cron, timezone: p.change.timezone } }
  return { kind: p.kind === 'remove_automation' ? 'remove_automation' : 'remove_skill' }
}

/** One proposal of the project (404 without); `lock`: until the transaction ends. */
export async function readProposal(tx: OrgTx, projectId: string, id: string, lock = false): Promise<ProposalRow> {
  const [row] = await tx.named('specs.skill_proposals.read')<ProposalRow>`
    select ${COLUMNS(tx)} from skill_proposals p where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.id = ${id} ${lock ? tx.fragment`for update of p` : tx.fragment``}`
  if (!row) throw new ApiError('not_found')
  return row
}

/** One proposal as its list has it, with everything that the reader may do with it. */
export async function proposalSummary(tx: OrgTx, p: ProposalRow, reader: ProposalReader): Promise<SkillProposalSummary> {
  return summaryJson(p, await subjectsOf(tx, p.projectId, [p], reader.userId), reader)
}

export async function proposalJson(tx: OrgTx, projectId: string, id: string, reader: ProposalReader): Promise<SkillProposal> {
  const p = await readProposal(tx, projectId, id)
  const now = await subjectsOf(tx, projectId, [p], reader.userId)
  const mayReadAutomations = (await automationActionsOn(tx, reader.userId, projectId))?.has('automations.read') === true
  return { ...summaryJson(p, now, reader), change: changeJson(p, now), ...(await evidenceFor(tx, p.evidence, mayReadAutomations)), canDecide: reader.mayEdit && p.state === 'waits' }
}

export async function listProposals(tx: OrgTx, projectId: string, q: { state: 'waits' | 'decided'; limit: number; cursor?: string | undefined }, reader: ProposalReader): Promise<SkillProposals> {
  const after = decodeRunCursor(q.cursor)
  // what waits comes in the order in which it was proposed, what is decided in the order of the decisions
  const at = q.state === 'waits' ? tx.fragment`p.created_at` : tx.fragment`p.decided_at`
  const rows = await tx.named('specs.skill_proposals.list')<ProposalRow & { us: string }>`
    select ${COLUMNS(tx)}, (extract(epoch from ${at}) * 1000000)::bigint::text as us from skill_proposals p
    where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and (p.state = 'waits') = ${q.state === 'waits'}
      and (${after?.us ?? null}::bigint is null or (${at}, p.id) < (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by ${at} desc, p.id desc limit ${q.limit + 1}`
  const page = rows.slice(0, q.limit)
  const last = page.at(-1)
  const now = await subjectsOf(tx, projectId, page, reader.userId)
  const [n] = await tx.named('specs.skill_proposals.waiting')<{ n: number }>`select count(*)::int as n from skill_proposals where org_id = ${tx.orgId} and project_id = ${projectId} and state = 'waits'`
  return { items: page.map((p) => summaryJson(p, now, reader)), nextCursor: rows.length > q.limit && last ? encodeRunCursor(last.us, last.id) : null, waiting: n?.n ?? 0, canDecide: reader.mayEdit }
}
