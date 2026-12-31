/**
 * Things that wait for a made-up person, one of each kind of "Waits for you" (SHL-3), written straight into the tables: for the
 * integration tests, and for a demo project to look at. `since` of each is a minute after the one before, in the order of `MADE`.
 */
import type { ProjectWaitKind } from '@nexgile/platform-client'
import { aSpec, type Admin } from '../../../handover/__tests__/world.ts'
import { wordingKey } from '../../rule-certainty.ts'
import { alertIdOf } from '../read.ts'

const id = () => Bun.randomUUIDv7()
const SHA = 'a'.repeat(64)
const MINUTE = 60_000
const DAY = 86_400_000
let n = 5000

export interface WaitsFor {
  orgId: string
  projectId: string
  /** The user id of the person they wait for: an Editor of the project, or more. */
  person: string
  /** Who asked for them. */
  other: string
  now: number
}

/** The light kinds are made first, so that a list in the order of its age is wrong. */
export const MADE = ['status_proposal', 'suggestion', 'meeting', 'skill_proposal', 'proposed_point', 'written_page', 'past_work', 'old_system', 'page_alert', 'chat_question', 'long_run', 'reworded_item', 'difference', 'wrong_code', 'contract_clause', 'restricted_text', 'expert_question', 'sent_page', 'rule_check', 'rule_sample', 'question_set', 'automation_call', 'blocked_item', 'comment', 'approval', 'open_point', 'refused_feedback', 'late_items', 'urgent_fix'] as const satisfies readonly ProjectWaitKind[]
/** Their places in the list. */
export const IN_ORDER = ['urgent_fix', 'late_items', 'contract_clause', 'restricted_text', 'expert_question', 'sent_page', 'rule_check', 'rule_sample', 'question_set', 'automation_call', 'blocked_item', 'comment', 'approval', 'open_point', 'refused_feedback', 'wrong_code', 'difference', 'reworded_item', 'long_run', 'chat_question', 'page_alert', 'old_system', 'status_proposal', 'suggestion', 'meeting', 'skill_proposal', 'proposed_point', 'written_page', 'past_work'] as const satisfies readonly ProjectWaitKind[]

export const dayAt = (now: number, days: number): string => new Date(now + days * DAY).toISOString().slice(0, 10)

export async function aComment(sql: Admin, o: WaitsFor, documentId: string, of: { body?: string; at?: Date; kind?: string; source?: 'person' | 'agent'; quote?: string; mentions?: string[] } = {}): Promise<string> {
  const thread = id()
  const at = of.at ?? new Date(o.now - MINUTE)
  const anchor = of.quote === undefined ? { type: 'document' } : { type: 'range', start: {}, end: {}, quote: { exact: of.quote, prefix: '', suffix: '' } }
  await sql`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, kind, created_by, created_at, updated_at)
    values (${thread}, ${o.orgId}, ${o.projectId}, ${documentId}, ${anchor}::jsonb, ${of.kind ?? null}, ${o.other}, ${at}, ${at})`
  await sql`insert into spec_comments (id, org_id, thread_id, author_user_id, source, body, mentions, created_at)
    values (${id()}, ${o.orgId}, ${thread}, ${o.other}, ${of.source ?? 'person'}, ${of.body ?? 'How long does the basket stay?'}, ${`{${(of.mentions ?? [o.person]).join(',')}}`}::uuid[], ${at})`
  return thread
}

export async function aSuggestion(sql: Admin, o: WaitsFor, documentId: string, of: { at?: Date; source?: 'person' | 'agent'; author?: string } = {}): Promise<string> {
  const suggestion = id()
  const at = of.at ?? new Date(o.now - MINUTE)
  const author = of.author ?? o.other
  await sql`insert into spec_suggestions (id, org_id, project_id, document_id, author_user_id, source, source_key, kind, anchor, after_text, created_at, updated_at)
    values (${suggestion}, ${o.orgId}, ${o.projectId}, ${documentId}, ${author}, ${of.source ?? 'person'}, ${`${of.source ?? 'person'}:${author}`}, 'insert', ${{ type: 'document' }}::jsonb, 'The basket stays for 30 days.', ${at}, ${at})`
  return suggestion
}

export async function anApproval(sql: Admin, o: WaitsFor, of: { at?: Date; title?: string } = {}): Promise<{ id: string; specId: string; documentId: string }> {
  const spec = await aSpec(sql, { orgId: o.orgId, projectId: o.projectId, title: of.title ?? 'Pay by card', policy: { approvers: [o.person] } })
  const request = id()
  await sql`insert into spec_review_requests (id, org_id, project_id, spec_id, phase, requested_by, requested_of, created_at)
    values (${request}, ${o.orgId}, ${o.projectId}, ${spec.id}, 'requirements', ${o.other}, ${`{${o.person}}`}::uuid[], ${of.at ?? new Date(o.now - MINUTE)})`
  return { id: request, specId: spec.id, documentId: spec.documentId }
}

/** Numbered far above those that a test makes through the API, also when another program made some before. */
async function aWorkItem(sql: Admin, o: WaitsFor, assignee: string, title: string): Promise<string> {
  const item = id()
  await sql`insert into work_items (id, org_id, project_id, number, title, assignee_user_id) values (${item}, ${o.orgId}, ${o.projectId},
    (select greatest(max(number), 100000) + 1 from work_items where org_id = ${o.orgId} and project_id = ${o.projectId}), ${title}, ${assignee})`
  return item
}

export async function aBlockedItem(sql: Admin, o: WaitsFor, of: { at?: Date; title?: string; reason?: string; dueOn?: string; priority?: string } = {}): Promise<string> {
  const item = await aWorkItem(sql, o, o.person, of.title ?? 'Send the receipt')
  await sql`update work_items set status = 'blocked', blocked_reason = ${of.reason ?? 'The bank has not answered.'}, blocked_by = ${o.other}, blocked_source = 'person', due_date = ${of.dueOn ?? null}::date,
    priority = coalesce(${of.priority ?? null}, priority), updated_at = ${of.at ?? new Date(o.now - MINUTE)} where id = ${item}`
  return item
}

/** Work of the person whose last day is over: since yesterday, unless `dueOn` says another day. */
export async function aLateItem(sql: Admin, o: WaitsFor, of: { title?: string; dueOn?: string | null; status?: string } = {}): Promise<string> {
  const item = await aWorkItem(sql, o, o.person, of.title ?? 'Print the receipt')
  await sql`update work_items set status = ${of.status ?? 'in_progress'}, due_date = ${of.dueOn === undefined ? dayAt(o.now, -1) : of.dueOn}::date where id = ${item}`
  return item
}

/** What the agents learned: a line for a skill, or an automation for one person. */
export async function aSkillProposal(sql: Admin, o: WaitsFor, of: { at?: Date; name?: string; saw?: string; forUser?: string } = {}): Promise<string> {
  const [proposal, skill] = [id(), id()]
  const at = of.at ?? new Date(o.now - MINUTE)
  const name = of.name ?? 'Write requirements'
  if (!of.forUser) {
    await sql`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes)
      values (${skill}, ${o.orgId}, ${o.projectId}, 'skill', ${`skill-${++n}`}, ${name}, '# Write', ${SHA}, 7)`
  }
  await sql`insert into skill_proposals (id, org_id, project_id, kind, skill_id, for_user_id, name, saw, seen, change, evidence, places, people, days, created_at)
    values (${proposal}, ${o.orgId}, ${o.projectId}, ${of.forUser ? 'new_automation' : 'change_skill'}, ${of.forUser ? null : skill}, ${of.forUser ?? null}, ${name}, ${of.saw ?? 'People asked for the case that it fails.'},
      '{"chat": [8, 11], "rating": [2, 5]}'::jsonb, ${of.forUser ? { name, instructions: 'List what is open.', cron: '0 7 * * *', timezone: 'UTC' } : { edits: [{ find: '', put: 'Name the case that it fails.' }], revision: 1 }}::jsonb, '[]'::jsonb, 10, 3, 5, ${at})`
  return proposal
}

/** A page that they look after, which was agreed to and whose criteria no test checks; the ids of the page and of its alert. */
export async function anUntestedPage(sql: Admin, o: WaitsFor, of: { at?: Date; title?: string; criteria?: string[] } = {}): Promise<{ id: string; specId: string; documentId: string }> {
  const spec = await aSpec(sql, { orgId: o.orgId, projectId: o.projectId, title: of.title ?? 'Count the stock' })
  const approvals = { requirements: { approvedAt: (of.at ?? new Date(o.now - MINUTE)).toISOString() } }
  await sql`update specs set created_by = ${o.person}, workflow = workflow || ${{ approvals }}::jsonb where id = ${spec.id}`
  await sql`update spec_documents set criterion_ids = ${`{${(of.criteria ?? ['1.1', '1.2']).join(',')}}`}::text[], is_written = true, facts_revision = revision where id = ${spec.documentId}`
  return { id: alertIdOf(spec.documentId, 'untested'), specId: spec.id, documentId: spec.documentId }
}

/** One of GitHub that the project is connected to; `connection`: the project's own row of it. */
async function aRepository(sql: Admin, o: WaitsFor): Promise<{ repository: string; connection: string }> {
  const [installation, repository, connection] = [id(), id(), id()]
  await sql`insert into git_installations (id, org_id, provider, external_id, account_login, account_type) values (${installation}, ${o.orgId}, 'github', ${installation}, ${`shop-${++n}`}, 'Organization')`
  await sql`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repository}, ${o.orgId}, ${installation}, 'github', ${repository}, ${`shop-${n}/web`}, 'main', false, ${`https://github.com/shop-${n}/web`}, ${`https://github.com/shop-${n}/web.git`}, now())`
  await sql`insert into spec_project_repositories (id, org_id, project_id, git_repository_id) values (${connection}, ${o.orgId}, ${o.projectId}, ${repository})`
  return { repository, connection }
}

/** An old system whose code nobody had read yet: the first step waits for whoever edits the project. */
export async function anOldSystem(sql: Admin, o: WaitsFor, of: { at?: Date; name?: string; autoBudgetUsd?: number } = {}): Promise<string> {
  const system = id()
  const at = of.at ?? new Date(o.now - MINUTE)
  const { connection } = await aRepository(sql, o)
  await sql`insert into old_systems (id, org_id, project_id, name, auto_budget_usd, auto_by, auto_at, created_by, created_at, updated_at)
    values (${system}, ${o.orgId}, ${o.projectId}, ${of.name ?? 'The old till'}, ${of.autoBudgetUsd ?? null}, ${of.autoBudgetUsd ? o.other : null}, ${of.autoBudgetUsd ? at : null}, ${o.other}, ${at}, ${at})`
  await sql`insert into old_system_repositories (id, org_id, project_id, system_id, repository_id) values (${id()}, ${o.orgId}, ${o.projectId}, ${system}, ${connection})`
  return system
}

/** A long run of this person (or of `person`) that writes the product: its tree waits, it is paused, or it is over and `pages` of it are nobody's yet. */
export async function aLongRun(sql: Admin, o: WaitsFor, of: { at?: Date; person?: string; state?: 'planned' | 'paused' | 'done'; pause?: string; pages?: number; repositories?: string[] } = {}): Promise<string> {
  const run = id()
  const at = of.at ?? new Date(o.now - MINUTE)
  const state = of.state ?? 'planned'
  const who = of.person ?? o.person
  // it is planned at once, reads for a while, and only then its tree waits
  const began = new Date(at.getTime() - 30 * MINUTE)
  await sql`insert into recovery_runs (id, org_id, project_id, state, pause, files_per_area, kind, way, repository_ids, created_by, started_by, created_at, planned_at, read_at, updated_at, ended_at)
    values (${run}, ${o.orgId}, ${o.projectId}, ${state}, ${state === 'paused' ? (of.pause ?? 'budget') : null}, 10, 'write', 'tree', ${of.repositories ? `{${of.repositories.join(',')}}` : null}::uuid[], ${who}, ${state === 'planned' ? null : who}, ${began}, ${began}, ${at}, ${at}, ${state === 'done' ? at : null})`
  if (!of.pages) return run
  const [chat, answer, area] = [id(), id(), id()]
  const pages = Array.from({ length: of.pages }, (_, i) => ({ id: `p${i + 1}`, kind: 'document', summary: 'A new page', documentType: 'feature', title: `Room ${i + 1}`, name: `room-${run.slice(-6)}-${i + 1}`, specType: null, flow: null, scope: null, markdown: '## Overview\n\nWhat it is.\n', applied: null }))
  await sql`insert into spec_agent_chats (id, org_id, project_id, user_id, title, created_at, updated_at) values (${chat}, ${o.orgId}, ${o.projectId}, ${who}, 'A part of the run', ${at}, ${at})`
  await sql`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, proposals, created_at, finished_at) values (${answer}, ${o.orgId}, ${chat}, 'agent', 'Here are the pages.', ${pages}::jsonb, ${at}, ${at})`
  await sql`insert into recovery_areas (id, org_id, project_id, run_id, position, repository_name, name, paths, files, branch, state) values (${area}, ${o.orgId}, ${o.projectId}, ${run}, 1, '', 'Rooms', '[]', 0, '{}', 'done')`
  await sql`insert into recovery_jobs (id, org_id, project_id, run_id, area_id, kind, message_id, chat_id, state, max_cost_usd, cost_usd, lease_until, finished_at)
    values (${id()}, ${o.orgId}, ${o.projectId}, ${run}, ${area}, 'area', ${answer}, ${chat}, 'done', 0.01, 0, ${at}, ${at})`
  for (const page of pages)
    await sql`insert into recovery_documents (id, org_id, run_id, area_id, kind, name, title, title_key, message_id, proposal_id) values (${id()}, ${o.orgId}, ${run}, ${area}, 'feature', ${page.name}, ${page.title}, ${page.title.toLowerCase()}, ${answer}, ${page.id})`
  return run
}

/** Rules of this old system that chance picked, and that the person was asked to grade. */
export async function aSample(sql: Admin, o: WaitsFor, system: string, of: { at?: Date; rules?: number } = {}): Promise<string> {
  const [sample, layer] = [id(), id()]
  const at = of.at ?? new Date(o.now - MINUTE)
  const rules = of.rules ?? 3
  await sql`insert into rule_samples (id, org_id, project_id, number, repository_ids, seed, goal_share, goal_within, population, drawn, first_size, size, created_by, created_at, updated_at)
    values (${sample}, ${o.orgId}, ${o.projectId}, (select coalesce(max(number), 0) + 1 from rule_samples where org_id = ${o.orgId} and project_id = ${o.projectId}), (select array_agg(repository_id) from old_system_repositories where system_id = ${system}), ${'0'.repeat(32)}, 0.97, 0.03, ${rules}, ${rules}, ${rules}, ${rules}, ${o.other}, ${at}, ${at})`
  await sql`insert into rule_sample_layers (id, org_id, project_id, sample_id, nth, title, money, size) values (${layer}, ${o.orgId}, ${o.projectId}, ${sample}, 1, 'Reminders', false, ${rules})`
  for (let place = 1; place <= rules; place++)
    await sql`insert into rule_sample_rules (id, org_id, project_id, sample_id, place, layer_id, title, rule_text, text_key, code_key) values (${id()}, ${o.orgId}, ${o.projectId}, ${sample}, ${place}, ${layer}, 'Reminders', ${`A reminder is sent after ${place} weeks.`}, ${SHA}, ${SHA})`
  await sql`insert into rule_sample_people (id, org_id, project_id, sample_id, user_id, added_by, added_at) values (${id()}, ${o.orgId}, ${o.projectId}, ${sample}, ${o.person}, ${o.other}, ${at})`
  return sample
}

/** An open point that they were given to decide, or (`by`) one that the agent proposed for that person. */
export async function anOpenPoint(sql: Admin, o: WaitsFor, of: { at?: Date; title?: string; kind?: 'contradiction' | 'assumption' | 'behaviour' | 'oddity'; dueOn?: string; owner?: string; by?: string } = {}): Promise<string> {
  const point = id()
  const at = of.at ?? new Date(o.now - MINUTE)
  const owner = of.by ? null : (of.owner ?? o.person)
  await sql`insert into open_points (id, org_id, project_id, number, kind, state, title, assumed, owner_user_id, due_on, source, created_by, created_at, updated_at) values (${point}, ${o.orgId}, ${o.projectId},
    (select coalesce(max(number), 0) + 1 from open_points where org_id = ${o.orgId} and project_id = ${o.projectId}), ${of.kind ?? 'contradiction'}, ${of.by ? 'proposed' : 'open'}, ${of.title ?? 'Is a basket kept for 30 or for 90 days?'},
    ${of.kind === 'assumption' ? 'It is kept for 30 days.' : null}, ${owner}, ${of.dueOn ?? null}::date, ${of.by ? 'agent' : 'person'}, ${of.by ?? o.other}, ${at}, ${at})`
  if (owner) await sql`insert into open_point_events (id, org_id, project_id, point_id, event, person_id, source, created_by, created_at) values (${id()}, ${o.orgId}, ${o.projectId}, ${point}, 'assigned', ${owner}, 'person', ${o.other}, ${at})`
  return point
}

/** An application of the project that tried to send from an address that nobody allowed. */
export async function aRefusedSender(sql: Admin, o: WaitsFor, of: { at?: Date; name?: string; from?: string; addresses?: string[]; enabled?: boolean } = {}): Promise<string> {
  const sender = id()
  const at = of.at ?? new Date(o.now - MINUTE)
  const key = `nfb_${Buffer.concat([Buffer.from(o.orgId.replaceAll('-', ''), 'hex'), crypto.getRandomValues(new Uint8Array(24))]).toString('base64url')}`
  await sql`insert into feedback_senders (id, org_id, project_id, name, public_key, addresses, enabled, refused_from, refused_at, created_by, created_at, updated_at) values (${sender}, ${o.orgId}, ${o.projectId},
    ${of.name ?? `The shop ${++n}`}, ${key}, ${`{${(of.addresses ?? []).join(',')}}`}::text[], ${of.enabled ?? true}, ${of.from ?? 'https://shop.example'}, ${at}, ${o.other}, ${at}, ${at})`
  return sender
}

/** A chat of the person's own whose answer ended with questions to them. */
export async function aChatQuestion(sql: Admin, o: WaitsFor, of: { at?: Date; title?: string; questions?: number; person?: string } = {}): Promise<string> {
  const chat = id()
  const at = of.at ?? new Date(o.now - MINUTE)
  const questions = Array.from({ length: of.questions ?? 2 }, (_, i) => ({ id: `q${i + 1}`, kind: 'text', text: `How long is basket ${i + 1} kept?` }))
  await sql`insert into spec_agent_chats (id, org_id, project_id, user_id, title, created_at, updated_at) values (${chat}, ${o.orgId}, ${o.projectId}, ${of.person ?? o.person}, ${of.title ?? 'A basket on every device'}, ${at}, ${at})`
  await sql`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, questions, created_at, finished_at) values
    (${id()}, ${o.orgId}, ${chat}, 'person', 'A basket on every device', null, ${new Date(at.getTime() - 2000)}, ${new Date(at.getTime() - 2000)}),
    (${id()}, ${o.orgId}, ${chat}, 'agent', 'Before I write it, I need to know something.', ${questions}::jsonb, ${new Date(at.getTime() - 1000)}, ${at})`
  return chat
}

/** Pages of an answer to this person (or to `person`) that nobody took over yet. Returns the chat. */
export async function aWrittenPage(sql: Admin, o: WaitsFor, of: { at?: Date; pages?: number; title?: string; person?: string } = {}): Promise<string> {
  const chat = id()
  const at = of.at ?? new Date(o.now - MINUTE)
  const pages = Array.from({ length: of.pages ?? 1 }, (_, i) => ({ id: `p${i + 1}`, kind: 'document', summary: 'A new page', documentType: 'feature', title: `Shelf ${i + 1}`, name: `written-shelf-${i + 1}`, specType: null, flow: null, scope: null, markdown: '## Overview\n\nWhat it is.\n', applied: null }))
  await sql`insert into spec_agent_chats (id, org_id, project_id, user_id, title, created_at, updated_at) values (${chat}, ${o.orgId}, ${o.projectId}, ${of.person ?? o.person}, ${of.title ?? 'The shelves of the shop'}, ${at}, ${at})`
  await sql`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, proposals, created_at, finished_at) values (${id()}, ${o.orgId}, ${chat}, 'agent', 'Here are the pages.', ${pages}::jsonb, ${at}, ${at})`
  return chat
}

/** Pages of an answer to somebody else, who sent them to this person. Returns the answer. */
export async function aSentPage(sql: Admin, o: WaitsFor, of: { at?: Date; pages?: number } = {}): Promise<string> {
  const [chat, answer] = [id(), id()]
  const at = of.at ?? new Date(o.now - MINUTE)
  const pages = Array.from({ length: of.pages ?? 1 }, (_, i) => ({ id: `p${i + 1}`, kind: 'document', summary: 'A new page', documentType: 'feature', title: `Basket ${i + 1}`, name: `sent-basket-${i + 1}`, specType: null, flow: null, scope: null, markdown: '## Overview\n\nWhat it is.\n', applied: null }))
  await sql`insert into spec_agent_chats (id, org_id, project_id, user_id, title, created_at, updated_at) values (${chat}, ${o.orgId}, ${o.projectId}, ${o.other}, 'A basket', ${at}, ${at})`
  await sql`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, proposals, created_at, finished_at) values (${answer}, ${o.orgId}, ${chat}, 'agent', 'Here are the pages.', ${pages}::jsonb, ${at}, ${at})`
  for (const page of pages) await sql`insert into page_sends (id, org_id, project_id, message_id, proposal_id, sent_by, sent_to, sent_at) values (${id()}, ${o.orgId}, ${o.projectId}, ${answer}, ${page.id}, ${o.other}, ${o.person}, ${at})`
  return answer
}

/** Between a requirement and its design, or (`code`) between a requirement and the code. */
export async function aDifference(sql: Admin, o: WaitsFor, documents: { requirement: string; design?: string }, of: { at?: Date; question?: string } = {}): Promise<string> {
  const difference = id()
  const at = of.at ?? new Date(o.now - MINUTE)
  const sides = documents.design ? ['requirement', 'design'] : ['requirement', 'code']
  // its days have begun: one without them is of the release before, and the next reminders ask again who looks after it (DFT-5)
  await sql`insert into drift_differences (id, org_id, project_id, number, question, sides, since, waits_since, responsible_user_id, created_at, updated_at)
    values (${difference}, ${o.orgId}, ${o.projectId}, (select coalesce(max(number), 0) + 1 from drift_differences where org_id = ${o.orgId} and project_id = ${o.projectId}), ${of.question ?? 'How long is a basket kept?'}, ${`{${sides.join(',')}}`}::text[], ${at}, ${at}, ${o.person}, ${at}, ${at})`
  await sql`insert into drift_difference_places (org_id, project_id, difference_id, position, kind, document_id, anchor, anchor_text, says, value)
    values (${o.orgId}, ${o.projectId}, ${difference}, 1, 'requirement', ${documents.requirement}, '1.1', 'THE shop SHALL keep the basket for 30 days', 'The basket is kept for 30 days.', '30 days')`
  if (documents.design) {
    await sql`insert into drift_difference_places (org_id, project_id, difference_id, position, kind, document_id, anchor, says, value)
      values (${o.orgId}, ${o.projectId}, ${difference}, 2, 'design', ${documents.design}, 'overview', 'It is kept for 90 days.', '90 days')`
  } else {
    const { repository } = await aRepository(sql, o)
    await sql`insert into drift_difference_places (org_id, project_id, difference_id, position, kind, repository_id, commit_sha, path, line_from, line_to, says, value)
      values (${o.orgId}, ${o.projectId}, ${difference}, 2, 'code', ${repository}, ${'a'.repeat(40)}, 'src/basket.ts', 12, 12, 'const DAYS = 90', '90 days')`
  }
  return difference
}

interface WrongCode {
  at?: Date
  title?: string
  /** Who has the bug; null: nobody. Left out: the person. */
  assignee?: string | null
  decidedBy?: string
}
/** An item that they began with other words of its requirement than it has now; nobody ever approved them. */
export async function aRewordedItem(sql: Admin, o: WaitsFor, of: { at?: Date; title?: string; specId?: string; criteria?: string[]; status?: string } = {}): Promise<string> {
  const at = of.at ?? new Date(o.now - MINUTE)
  const item = await aWorkItem(sql, o, o.person, of.title ?? 'Keep the basket for thirty days')
  let specId = of.specId
  if (!specId) {
    const spec = await aSpec(sql, { orgId: o.orgId, projectId: o.projectId, title: 'How long a basket stays' })
    await sql`update spec_documents set updated_at = ${new Date(o.now - DAY)} where id = ${spec.documentId}`
    specId = spec.id
  }
  const status = of.status ?? 'in_progress'
  await sql`update work_items set status = ${status}, blocked_reason = ${status === 'blocked' ? 'The bank has not answered.' : null}, blocked_source = ${status === 'blocked' ? 'person' : null}, spec_id = ${specId},
    requirement_ids = ${`{${(of.criteria ?? ['1.1']).join(',')}}`}::text[] where id = ${item}`
  for (const criterion of of.criteria ?? ['1.1']) {
    await sql`insert into work_item_requirement_words (org_id, work_item_id, spec_id, criterion_id, words, is_begun, kept_at, changed_at)
      values (${o.orgId}, ${item}, ${specId}, ${criterion}, 'THE shop SHALL keep a basket for 30 days', true, ${new Date(at.getTime() - DAY)}, ${at})`
  }
  return item
}

/** The work item that a difference made once somebody said that the code is wrong. `same`: another difference that the same item is about. */
export async function aWrongCode(sql: Admin, o: WaitsFor, of: WrongCode & { status?: string; priority?: string; dueOn?: string; same?: string } = {}): Promise<string> {
  const at = of.at ?? new Date(o.now - MINUTE)
  const item = of.same ?? (await aWorkItem(sql, o, o.person, of.title ?? 'The basket is emptied after 90 days'))
  if (!of.same) {
    await sql`update work_items set type = 'bug', assignee_user_id = ${of.assignee === undefined ? o.person : of.assignee}, status = ${of.status ?? 'backlog'}, priority = ${of.priority ?? 'high'}, due_date = ${of.dueOn ?? null}::date where id = ${item}`
  }
  await sql`insert into drift_differences (id, org_id, project_id, number, question, sides, state, since, decided_by, decided_at, work_item_id, made_item_id, created_at, updated_at)
    values (${id()}, ${o.orgId}, ${o.projectId}, (select coalesce(max(number), 0) + 1 from drift_differences where org_id = ${o.orgId} and project_id = ${o.projectId}), 'When is a basket emptied?', '{requirement,code}'::text[],
      'code_wrong', ${at}, ${of.decidedBy ?? o.other}, ${at}, ${item}, ${item}, ${at}, ${at})`
  return item
}
/** The bug under Tests that an open point about a rule of today made, once somebody said that it is to be fixed. */
export async function aWrongRule(sql: Admin, o: WaitsFor, of: WrongCode & { status?: string; item?: string } = {}): Promise<string> {
  const at = of.at ?? new Date(o.now - MINUTE)
  const bug = id()
  await sql`insert into test_bugs (id, org_id, project_id, number, title, description, status, assignee_id, reporter_id, created_by) values (${bug}, ${o.orgId}, ${o.projectId},
    (select coalesce(max(number), 0) + 1 from test_bugs where org_id = ${o.orgId} and project_id = ${o.projectId}), ${of.title ?? ''}, '## Cards are charged twice', ${of.status ?? 'unresolved'}, ${of.assignee === undefined ? o.person : of.assignee}, ${o.other}, ${o.other})`
  if (of.item) await sql`insert into test_bug_work_items (org_id, project_id, bug_id, work_item_id, work_item_number, origin) select org_id, project_id, ${bug}, id, number, 'created' from work_items where id = ${of.item}`
  const point = await anOpenPoint(sql, o, { at, title: 'Is the code wrong here?' })
  await sql`update open_points set kind = 'behaviour', rule_text = 'A card is charged twice', rule_key = ${SHA}, evidence_keys = '{}', state = 'decided', verdict = 'fix', decision = 'A card is charged once.', bug_id = ${bug}, decided_by = ${of.decidedBy ?? o.other}, decided_at = ${at} where id = ${point}`
  return bug
}

/** A meeting that an agent read for the person: a decision that is ticked and on no page yet, or one that somebody asked them to take over. */
export async function aMeeting(sql: Admin, o: WaitsFor, of: { at?: Date; name?: string; asked?: boolean; decisions?: number; fileId?: string } = {}): Promise<string> {
  const [file, reading] = [of.fileId ?? id(), id()]
  const at = of.at ?? new Date(o.now - MINUTE)
  if (!of.fileId) await sql`insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by) values (${file}, ${o.orgId}, ${o.projectId}, ${of.name ?? `Weekly ${++n}`}, 'note', 1, 'ready', ${o.other})`
  await sql`insert into spec_meeting_readings (id, org_id, project_id, file_id, file_version, words_hash, parts, parts_read, started_by, started_at, updated_at)
    values (${reading}, ${o.orgId}, ${o.projectId}, ${file}, 1, ${SHA}, 1, 1, ${of.asked ? o.other : o.person}, ${at}, ${at})`
  for (let position = 1; position <= (of.decisions ?? 1); position++) {
    await sql`insert into spec_meeting_points (id, org_id, project_id, reading_id, file_id, part, position, kind, title, text, short, quote, state, asked_user_id, asked_by, asked_at)
      values (${id()}, ${o.orgId}, ${o.projectId}, ${reading}, ${file}, 1, ${position}, 'page', ${`Gift cards ${position}`}, 'THE shop SHALL take gift cards.', 'A page for gift cards.', 'We take gift cards.',
        ${of.asked ? 'asked' : 'open'}, ${of.asked ? o.person : null}, ${of.asked ? o.other : null}, ${of.asked ? at : null})`
  }
  return reading
}

/** The reading of the work already done, of this person (or of `person`), with `items` finished items that nobody took over yet, each written from a ticket. A project has one reading: that of whoever was first stays. */
export async function aPastReading(sql: Admin, o: WaitsFor, of: { at?: Date; person?: string; state?: 'reading' | 'paused' | 'stopped' | 'done'; pause?: string; items?: number } = {}): Promise<string> {
  const past = id()
  const at = of.at ?? new Date(o.now - MINUTE)
  const state = of.state ?? 'done'
  await sql`insert into past_work (id, org_id, project_id, state, pause, budget_usd, started_by, started_at, ended_at, created_at, updated_at)
    values (${past}, ${o.orgId}, ${o.projectId}, ${state}, ${state === 'paused' ? (of.pause ?? 'budget') : null}, 3, ${of.person ?? o.person}, ${at}, ${state === 'done' ? at : null}, ${at}, ${at}) on conflict (org_id, project_id) do nothing`
  const [{ first }] = (await sql`select id as first from past_work where project_id = ${o.projectId}`) as [{ first: string }]
  if (first !== past) return first
  for (let i = 1; i <= (of.items ?? 1); i++) {
    const item = id()
    await sql`insert into past_work_items (id, org_id, project_id, past_work_id, title, from_at, to_at, gathered) values (${item}, ${o.orgId}, ${o.projectId}, ${past}, ${`Customers pay by card, part ${i}`}, ${at}, ${at}, true)`
    await sql`insert into past_work_sources (id, org_id, project_id, past_work_id, kind, at, title, name, item_id) values (${id()}, ${o.orgId}, ${o.projectId}, ${past}, 'ticket', ${at}, 'Pay by card', ${`OLD-${i}`}, ${item})`
  }
  return past
}

/**
 * One of each kind; the ids that the list names them by. `real`: a spec made through the API, whose documents can be opened and read;
 * a suggestion of theirs stands in the text itself, so whoever has one makes it through the API too. `meeting`: a file made the same way.
 */
export async function oneOfEach(sql: Admin, o: WaitsFor, real?: { specId: string; requirements: string; design: string; meeting?: string }): Promise<Record<ProjectWaitKind, string>> {
  const { orgId, projectId, person, other } = o
  const at = Object.fromEntries(MADE.map((kind, i) => [kind, new Date(o.now - DAY + i * MINUTE)])) as Record<ProjectWaitKind, Date>
  const out = {} as Record<ProjectWaitKind, string>
  const spec = real ? { id: real.specId, documentId: real.requirements } : await aSpec(sql, { orgId, projectId, title: 'The basket' })
  const design = real?.design ?? id()
  if (!real) await sql`insert into spec_documents (id, org_id, project_id, spec_id, kind, title, markdown, markdown_sha256, size_bytes) values (${design}, ${orgId}, ${projectId}, ${spec.id}, 'design', 'Design of the basket', '', ${SHA}, 0)`

  const item = await aWorkItem(sql, o, other, 'Keep the basket')
  const job = id()
  out.status_proposal = id()
  await sql`insert into agent_jobs (id, org_id, project_id, spec_id, kind, source, requested_by, status, base_versions, max_cost_usd, base_commit, finished_at)
    values (${job}, ${orgId}, ${projectId}, ${spec.id}, 'check_against_code', 'person', ${other}, 'succeeded', '[]'::jsonb, 1, ${'a'.repeat(40)}, ${at.status_proposal})`
  await sql`insert into work_item_status_proposals (id, org_id, job_id, work_item_id, item_version, proposed_status, verdict, evidence, base_commit, created_at)
    values (${out.status_proposal}, ${orgId}, ${job}, ${item}, 1, 'done', 'done', 'It is in the code', ${'a'.repeat(40)}, ${at.status_proposal})`

  out.suggestion = design
  if (!real) await aSuggestion(sql, o, design, { at: at.suggestion, source: 'agent' })
  out.meeting = await aMeeting(sql, o, { at: at.meeting, ...real?.meeting && { fileId: real.meeting } })
  out.skill_proposal = await aSkillProposal(sql, o, { at: at.skill_proposal })
  out.proposed_point = projectId
  await anOpenPoint(sql, o, { at: at.proposed_point, by: person, title: 'Who may empty a basket?' })
  out.old_system = await anOldSystem(sql, o, { at: at.old_system })
  out.page_alert = (await anUntestedPage(sql, o, { at: at.page_alert })).id
  out.chat_question = await aChatQuestion(sql, o, { at: at.chat_question })
  out.long_run = await aLongRun(sql, o, { at: at.long_run, state: 'done', pages: 1 })
  out.past_work = await aPastReading(sql, o, { at: at.past_work })
  out.reworded_item = await aRewordedItem(sql, o, { at: at.reworded_item })
  out.difference = await aDifference(sql, o, { requirement: spec.documentId }, { at: at.difference })

  out.wrong_code = await aWrongCode(sql, o, { at: at.wrong_code })

  // a clause waits from 14 days before its last day on: since yesterday
  const list = id()
  out.contract_clause = id()
  await sql`insert into demand_lists (id, org_id, project_id, name, kind) values (${list}, ${orgId}, ${projectId}, ${`Contract ${++n}`}, 'contract')`
  await sql`insert into demands (id, org_id, list_id, edition, position, number, number_key, body, text_key, kind, status, source) values (${out.contract_clause}, ${orgId}, ${list}, 1, 1, '2.4', '2.4', 'The shop hands over its data.', ${SHA}, 'must', 'listed', 'person')`
  await sql`insert into demand_answers (org_id, project_id, demand_id, state, answer, reason, owner_user_id, due_on) values (${orgId}, ${projectId}, ${out.contract_clause}, 'open', '', '', ${person}, ${dayAt(o.now, 13)}::date)`

  out.restricted_text = projectId
  await sql`insert into spec_held_texts (id, org_id, project_id, person_id, origin, caller, tool, content, file_ids, created_at, expires_at)
    values (${id()}, ${orgId}, ${projectId}, ${person}, 'program', 'token:x', 'add_comment', '{"arguments": {}}'::jsonb, array[gen_random_uuid()], ${at.restricted_text}, ${new Date(o.now + 29 * DAY)})`

  const interview = id()
  out.expert_question = projectId
  await sql`insert into expert_interviews (id, org_id, project_id, expert_user_id, created_by, state, sent_at) values (${interview}, ${orgId}, ${projectId}, ${person}, ${other}, 'sent', ${at.expert_question})`
  for (const position of [0, 1]) await sql`insert into expert_questions (id, org_id, project_id, interview_id, position, kind, question) values (${id()}, ${orgId}, ${projectId}, ${interview}, ${position}, 'own', ${`What happens at night? ${position}`})`

  const [feature, rule] = [id(), id()]
  const [ref, text] = [`REQ-PAY-${++n}`, 'A card is charged once']
  out.rule_check = projectId
  await sql`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, revision, rules_revision)
    values (${feature}, ${orgId}, ${projectId}, 'feature', ${`feature-${n}`}, 'Paying by card', ${`# Paying by card\n\n## Requirements\n\n- ${ref}: ${text}\n`}, ${SHA}, 0, 1, 1)`
  await sql`insert into feature_rules (id, org_id, project_id, document_id, ref, text, text_key, section, position) values (${rule}, ${orgId}, ${projectId}, ${feature}, ${ref}, ${text}, ${wordingKey(text)}, 'requirements', 1)`
  await sql`insert into rule_checks (id, org_id, project_id, document_id, rule_id, expert_user_id, wording, wording_key, evidence_key, sent_by, sent_at)
    values (${id()}, ${orgId}, ${projectId}, ${feature}, ${rule}, ${person}, ${text}, ${wordingKey(text)}, ${'0'.repeat(32)}, ${other}, ${at.rule_check})`

  out.written_page = await aWrittenPage(sql, o, { at: at.written_page })
  out.sent_page = projectId
  await aSentPage(sql, o, { at: at.sent_page })
  out.rule_sample = await aSample(sql, o, out.old_system, { at: at.rule_sample })

  const [question, asked] = [id(), id()]
  out.question_set = id()
  await sql`insert into question_sets (id, org_id, project_id, state, title, due_on, sent_at, sent_by, created_by) values (${out.question_set}, ${orgId}, ${projectId}, 'open', 'Before we build the basket', ${dayAt(o.now, 7)}::date, ${at.question_set}, ${other}, ${other})`
  await sql`insert into question_set_people (id, org_id, set_id, user_id, asked_by, created_at) values (${asked}, ${orgId}, ${out.question_set}, ${person}, ${other}, ${at.question_set})`
  await sql`insert into question_set_questions (id, org_id, set_id, position, kind, body, same_key) values (${question}, ${orgId}, ${out.question_set}, 1, 'text', 'Who may empty it?', ${SHA})`
  await sql`insert into question_asks (id, org_id, set_id, question_id, person_id, created_at) values (${id()}, ${orgId}, ${out.question_set}, ${question}, ${asked}, ${at.question_set})`

  out.automation_call = await aCall(sql, o, { at: at.automation_call })
  out.open_point = await anOpenPoint(sql, o, { at: at.open_point })
  out.refused_feedback = await aRefusedSender(sql, o, { at: at.refused_feedback })
  out.blocked_item = await aBlockedItem(sql, o, { at: at.blocked_item })
  out.late_items = projectId
  await aLateItem(sql, o)
  out.comment = await aComment(sql, o, spec.documentId, { at: at.comment, quote: 'the basket' })
  out.approval = (await anApproval(sql, o, { at: at.approval })).id

  out.urgent_fix = id()
  await sql`insert into urgent_fixes (id, org_id, project_id, body, origin, recorded_at, due_on, updated_at, owner_user_id) values (${out.urgent_fix}, ${orgId}, ${projectId}, 'The server was down', 'person', ${new Date(o.now - 7 * DAY)}, ${dayAt(o.now, -2)}::date, ${new Date(o.now)}, ${other})`
  return out
}

const MAY = { projectRole: 'editor', mayRunAgentJob: true, mayStartCloudTask: false, maySendWebhook: false, mayChangeWorkItemStatus: false, mayOpenPullRequests: false, cloudTaskPermissionMode: 'safe', maxCostUsd: 1, webhookAllowedHosts: [], allowedSourceSlugs: [], mayRunAgentPrompt: true }

/** A message of Feedback. */
export async function aMessage(sql: Admin, at: { orgId: string; projectId: string }, message: { number: number; title: string }): Promise<string> {
  const item = id()
  await sql`insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, created_at)
    values (${item}, ${at.orgId}, ${at.projectId}, ${message.number}, ${message.title}, 'My list is empty.', 'member', '{"kind": "member"}'::jsonb, now())`
  return item
}

/** A call of an automation that runs for the person, and waits until they decide. `summary`: what started the run. */
export async function aCall(sql: Admin, o: WaitsFor, of: { at?: Date; expiresAt?: Date; summary?: Record<string, unknown> } = {}): Promise<string> {
  const [automation, run, call] = [id(), id(), id()]
  const at = of.at ?? new Date(o.now - MINUTE)
  await sql`insert into automations (id, org_id, project_id, name, run_as_user_id, run_as_accepted_at, trigger, action, restrictions, accepted_restrictions, created_by)
    values (${automation}, ${o.orgId}, ${o.projectId}, ${`Read what people say ${++n}`}, ${o.person}, ${at}, '{"type": "schedule", "cron": "0 6 * * *", "timezone": "UTC"}'::jsonb, '{"type": "agent_prompt", "instructions": "Sort what came in."}'::jsonb, '{}'::jsonb, '{}'::jsonb, ${o.other})`
  await sql`insert into automation_runs (id, org_id, automation_id, trigger_summary, effective_permissions, status, created_at) values (${run}, ${o.orgId}, ${automation}, ${(of.summary ?? {}) as never}::jsonb, ${{ ...MAY, runAsUserId: o.person, agentTools: { triage_feedback: 'confirm' } }}::jsonb, 'waiting', ${at})`
  await sql`insert into automation_pending_calls (id, org_id, run_id, chat_id, message_id, tool, arguments, status, created_at, expires_at)
    values (${call}, ${o.orgId}, ${run}, ${id()}, ${id()}, 'triage_feedback', '{}'::jsonb, 'pending', ${at}, ${of.expiresAt ?? new Date(o.now + 6 * DAY)})`
  return call
}
