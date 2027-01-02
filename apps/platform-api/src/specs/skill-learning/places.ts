/**
 * LRN-4: the places that a run of **Improve our skills** learns from (docs/specs/skills.md#what-is-read), and their words.
 *
 * What is read, of the last `SKILL_LEARNING_LIMITS.days` days in this one project, the newest `placesPerKind` of each kind:
 *
 * - chats that their owner shared on a work item: the copy that everybody who opens the item reads (`spec_work_item_shared_chats`);
 * - comments of an agent that a person rated "not useful" when they resolved them, with what people answered;
 * - findings of an agent that a person called "not a problem", with their reason;
 * - suggestions of an agent that a person rejected, with their note, and those that they took and changed within a day. What one
 *   person rejected in one press in one document is one place;
 * - runs that failed (an automation's and those in the cloud, with the code of the reason), and those that a person sent back: a
 *   change of a run that they refused, a work item that they took out of review after a run.
 *
 * **No private chat.** No query of this module names the tables of the chats (its test reads the source for it), so neither a chat that nobody
 * shared nor what was said after a chat was shared can be among the places. Nothing of a knowledge page is read either, since not everybody of the
 * project may open each of them; and nothing of the automation's own runs. Nor anything of a document that rests on restricted sources
 * (TRC-9): a skill's words go into every later answer, where nobody sees what they came from.
 *
 * The list holds ids and times (`collectPlaces`); the words are read when the agent asks for a page (`wordsOf`), from what is there then.
 */
import type { OrgTx } from '@nexgile/db'
import { LEARNING_PLACE_KINDS, SKILL_LEARNING_LIMITS, type LearningCounts, type LearningPlaceKind } from '@nexgile/platform-client'
import { escapeUntrustedData, untrustedAttr } from '@nexgile/spec-model'
import { textArray } from '../../modules/oauth/clients.ts'
import { marksOf } from '../restricted/marks.ts'
import { numbered, short, within, type FoundPlace, type Place } from './rules.ts'
import { nameOrder } from '../../text-search/name-order.ts'

const L = SKILL_LEARNING_LIMITS
const DAY_MS = 86_400_000
/** A suggestion that a person changed within this time was changed "right after". */
export const RIGHT_AFTER_MS = DAY_MS
/** Shorter words than these stand in a document by chance, so that nobody can tell whether they were changed. */
const TOLD_APART_CHARS = 20

/** Agents of the project; a coding agent on somebody's machine follows skills of its own. */
const BY_AGENT = textArray(['agent', 'automation'])

interface Row {
  id: string
  doc?: string | null
  item?: string | null
  automation?: string | null
  person: string | null
  at: Date | string
  found: number
}
const placeOf = (k: LearningPlaceKind, e: FoundPlace['e'], r: Row): FoundPlace => ({
  k,
  e,
  id: r.id,
  doc: r.doc ?? null,
  item: r.item ?? null,
  automation: r.automation ?? null,
  person: r.person,
  at: new Date(r.at).toISOString(),
})
const newest = (a: FoundPlace, b: FoundPlace) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : -1)
const foundIn = (rows: ReadonlyArray<{ found: number }>): number => rows[0]?.found ?? 0

interface Kind {
  places: FoundPlace[]
  found: number
}

/** The chats that were shared, each once however many items show it; the day is that of the last question in the copy. */
async function sharedChats(tx: OrgTx, projectId: string, from: Date, to: Date): Promise<Kind> {
  const rows = await tx.named('specs.learning.chats')<Row>`
    with shared as (
      select distinct on (chat_id) id, item_id, shared_by, shared_at, messages from spec_work_item_shared_chats
      where org_id = ${tx.orgId} and project_id = ${projectId} and shared_at >= ${from} and shared_at < ${to}
      order by chat_id, shared_at desc, id desc)
    select s.id, s.item_id as item, s.shared_by as person, count(*) over ()::int as found,
      coalesce((select max(m->>'createdAt') from jsonb_array_elements(s.messages) m where m->>'role' = 'person'), to_char(s.shared_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) as at
    from shared s order by s.shared_at desc, s.id desc limit ${L.placesPerKind}`
  return { places: rows.map((r) => placeOf('chat', 'shared', r)).sort(newest), found: foundIn(rows) }
}

/** What people said of an agent's comments. A finding that was called not a problem is rated with it: it counts as the finding alone. */
async function judgedComments(tx: OrgTx, projectId: string, from: Date, to: Date): Promise<{ rating: Kind; finding: Kind }> {
  const first = tx.fragment`exists (select 1 from (select c.source from spec_comments c where c.org_id = t.org_id and c.thread_id = t.id order by c.seq limit 1) f where f.source = any(${BY_AGENT}::text[]))`
  const readable = tx.fragment`exists (select 1 from spec_documents d where d.org_id = t.org_id and d.id = t.document_id and d.deleted_at is null and d.kind <> 'knowledge')`
  const ratings = await tx.named('specs.learning.ratings')<Row>`
    select t.id, t.document_id as doc, t.rated_by as person, t.rated_at as at, count(*) over ()::int as found
    from spec_comment_threads t
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.agent_rating = 'down' and t.not_a_problem is null
      and t.rated_at >= ${from} and t.rated_at < ${to} and ${readable}
    order by t.rated_at desc, t.id desc limit ${L.placesPerKind}`
  const findings = await tx.named('specs.learning.findings')<Row>`
    select t.id, t.document_id as doc, t.resolved_by as person, t.resolved_at as at, count(*) over ()::int as found
    from spec_comment_threads t
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.not_a_problem is not null and t.status = 'resolved'
      and t.resolved_at >= ${from} and t.resolved_at < ${to} and ${first} and ${readable}
    order by t.resolved_at desc, t.id desc limit ${L.placesPerKind}`
  return {
    rating: { places: ratings.map((r) => placeOf('rating', 'not_useful', r)), found: foundIn(ratings) },
    finding: { places: findings.map((r) => placeOf('finding', 'not_a_problem', r)), found: foundIn(findings) },
  }
}

/** Letters and digits alone: the marks of Markdown and line breaks say nothing about whether words were changed. */
export const bare = (text: string): string => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')

export interface TakenSuggestion {
  id: string
  doc: string
  person: string | null
  at: Date
  after: string
  /** The document's words at the end of the time after the suggestion was taken; null when nobody kept them. */
  later: string | null
}

/**
 * The suggestions whose words a person changed right after they took them. Not one whose words a later suggestion of an agent replaced: that
 * is the agent's own second thought. Pure.
 */
export function changedRightAfter(taken: readonly TakenSuggestion[], replaced: ReadonlyArray<{ doc: string; at: Date; before: string }>): TakenSuggestion[] {
  const texts = new Map<string, string>()
  const bareOf = (text: string) => {
    if (!texts.has(text)) texts.set(text, bare(text))
    return texts.get(text)!
  }
  return taken.filter((s) => {
    if (s.later === null || s.after.length < TOLD_APART_CHARS) return false
    const words = bareOf(s.after)
    if (words === '' || bareOf(s.later).includes(words)) return false
    return !replaced.some((r) => {
      if (r.doc !== s.doc || r.at <= s.at || r.at.getTime() - s.at.getTime() > RIGHT_AFTER_MS || r.before.length < TOLD_APART_CHARS) return false
      const old = bareOf(r.before)
      return old !== '' && (old.includes(words) || words.includes(old))
    })
  })
}

async function suggestions(tx: OrgTx, projectId: string, from: Date, to: Date): Promise<Kind> {
  const of = tx.fragment`s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.source = any(${BY_AGENT}::text[]) and s.decided_at >= ${from} and s.decided_at < ${to}
      and exists (select 1 from spec_documents d where d.org_id = s.org_id and d.id = s.document_id and d.deleted_at is null and d.kind <> 'knowledge')`
  const rejected = await tx.named('specs.learning.rejected')<Row>`
    with once as (
      select distinct on (s.document_id, s.decided_at, s.decided_by) s.id, s.document_id, s.decided_by, s.decided_at from spec_suggestions s
      where ${of} and s.status = 'rejected' order by s.document_id, s.decided_at, s.decided_by, (s.decision_note is null), s.id)
    select id, document_id as doc, decided_by as person, decided_at as at, count(*) over ()::int as found from once
    order by decided_at desc, id desc limit ${L.placesPerKind}`
  // the words a day after: the last version of that day, else the document as it is when it was not touched since that day
  const taken = await tx.named('specs.learning.taken')<{ id: string; doc: string; person: string | null; at: Date; after: string; later: string | null }>`
    select s.id, s.document_id as doc, s.decided_by as person, s.decided_at as at, s.after_text as after,
      coalesce(
        (select v.markdown from spec_document_versions v where v.org_id = s.org_id and v.document_id = s.document_id
          and v.created_at > s.decided_at and v.created_at <= s.decided_at + make_interval(secs => ${RIGHT_AFTER_MS / 1000}) order by v.created_at desc, v.id desc limit 1),
        (select d.markdown from spec_documents d where d.org_id = s.org_id and d.id = s.document_id and d.updated_at <= s.decided_at + make_interval(secs => ${RIGHT_AFTER_MS / 1000}))) as later
    from spec_suggestions s
    where ${of} and s.status = 'accepted' and s.after_text is not null and not s.truncated and s.kind <> 'delete'
    order by s.decided_at desc, s.id desc limit ${L.placesPerKind}`
  const replaced = await tx.named('specs.learning.replaced')<{ doc: string; at: Date; before: string }>`
    select s.document_id as doc, s.decided_at as at, s.before_text as before from spec_suggestions s
    where ${of} and s.status = 'accepted' and s.before_text is not null and s.kind <> 'insert'
    order by s.decided_at desc limit ${L.placesPerKind * 5}`
  const changed = changedRightAfter(taken, replaced)
  const all = [...rejected.map((r) => placeOf('suggestion', 'rejected', r)), ...changed.map((r) => placeOf('suggestion', 'changed', { ...r, found: 0 }))].sort(newest)
  return { places: all.slice(0, L.placesPerKind), found: foundIn(rejected) + changed.length }
}

async function runs(tx: OrgTx, projectId: string, from: Date, to: Date, ownAutomationId: string): Promise<Kind> {
  const failed = await tx.named('specs.learning.failed_runs')<Row>`
    select r.id, r.automation_id as automation, null::uuid as person, r.finished_at as at, count(*) over ()::int as found
    from automation_runs r join automations a on a.org_id = r.org_id and a.id = r.automation_id
    where r.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.id <> ${ownAutomationId} and r.status = 'failed' and not coalesce(r.test, false)
      and r.finished_at >= ${from} and r.finished_at < ${to}
    order by r.finished_at desc, r.id desc limit ${L.placesPerKind}`
  // one place for each run, however many of its changes were refused
  const refused = await tx.named('specs.learning.refused_calls')<Row>`
    with once as (
      select distinct on (c.run_id) c.run_id, r.automation_id, c.decided_by, c.decided_at
      from automation_pending_calls c
      join automation_runs r on r.org_id = c.org_id and r.id = c.run_id
      join automations a on a.org_id = r.org_id and a.id = r.automation_id
      where c.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.id <> ${ownAutomationId} and c.status = 'rejected' and c.decided_at >= ${from} and c.decided_at < ${to}
      order by c.run_id, (c.note is null), c.decided_at desc)
    select run_id as id, automation_id as automation, decided_by as person, decided_at as at, count(*) over ()::int as found from once
    order by decided_at desc, run_id desc limit ${L.placesPerKind}`
  const cloudFailed = await tx.named('specs.learning.failed_cloud_runs')<Row>`
    select c.id, c.work_item_id as item, null::uuid as person, c.finished_at as at, count(*) over ()::int as found
    from work_item_runs c
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.work_item_id is not null and c.status = 'failed' and c.finished_at >= ${from} and c.finished_at < ${to}
      and (c.automation_run_id is null or not exists (select 1 from automation_runs r where r.org_id = c.org_id and r.id = c.automation_run_id and r.status = 'failed'))
    order by c.finished_at desc, c.id desc limit ${L.placesPerKind}`
  const takenBack = await tx.named('specs.learning.sent_back_runs')<Row>`
    with once as (
      select distinct on (c.id) c.id, e.item_id, e.actor_user_id, e.at
      from work_item_events e
      join lateral (select r.id from work_item_runs r where r.org_id = e.org_id and r.work_item_id = e.item_id and r.status = 'finished' and r.finished_at <= e.at order by r.finished_at desc limit 1) c on true
      where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.field = 'status' and e.source = 'person' and e.old = '"in_review"'::jsonb
        and e.new in ('"in_progress"'::jsonb, '"ready"'::jsonb, '"backlog"'::jsonb, '"blocked"'::jsonb) and e.at >= ${from} and e.at < ${to}
      order by c.id, e.at desc)
    select id, item_id as item, actor_user_id as person, at, count(*) over ()::int as found from once order by at desc, id desc limit ${L.placesPerKind}`
  const all = [
    ...failed.map((r) => placeOf('run', 'failed', r)),
    ...refused.map((r) => placeOf('run', 'sent_back', r)),
    ...cloudFailed.map((r) => placeOf('run', 'failed', r)),
    ...takenBack.map((r) => placeOf('run', 'sent_back', r)),
  ].sort(newest)
  return { places: all.slice(0, L.placesPerKind), found: foundIn(failed) + foundIn(refused) + foundIn(cloudFailed) + foundIn(takenBack) }
}

/** The places without those of a document that has the mark "Rests on restricted sources" now. */
async function unmarked<P extends { doc: string | null }>(tx: OrgTx, places: readonly P[]): Promise<P[]> {
  const marked = await marksOf(tx, places.flatMap((p) => (p.doc ? [p.doc] : [])))
  return places.filter((p) => !p.doc || !marked.has(p.doc))
}

/** What a run may read, numbered, and how many there were of each kind. */
export async function collectPlaces(tx: OrgTx, projectId: string, from: Date, to: Date, ownAutomationId: string): Promise<{ places: Place[]; counts: LearningCounts }> {
  const kinds: Record<LearningPlaceKind, Kind> = {
    chat: await sharedChats(tx, projectId, from, to),
    ...(await judgedComments(tx, projectId, from, to)),
    suggestion: await suggestions(tx, projectId, from, to),
    run: await runs(tx, projectId, from, to, ownAutomationId),
  }
  for (const kind of Object.values(kinds)) {
    const open = await unmarked(tx, kind.places)
    kind.found -= kind.places.length - open.length
    kind.places = open
  }
  const counts = Object.fromEntries(LEARNING_PLACE_KINDS.map((k) => [k, { found: kinds[k].found, read: kinds[k].places.length }])) as LearningCounts
  return { places: numbered(Object.fromEntries(LEARNING_PLACE_KINDS.map((k) => [k, kinds[k].places])) as Record<LearningPlaceKind, FoundPlace[]>), counts }
}

// ── the words ─────────────────────────────────────────────────────────────────

interface Words {
  /** Where it is: a document's or an item's name. */
  where: string
  skills?: readonly string[]
  lines: string[]
}

export interface CopiedMessage {
  role: 'person' | 'agent'
  text: string
  skills?: string[]
  answers?: { items?: Array<{ question: string; answer: string }>; note?: string | null }
}

/** The first question of a shared chat, as it was asked; null when it holds none in words. */
export function questionOf(messages: readonly CopiedMessage[], max: number): string | null {
  const first = messages.find((m) => m.role === 'person' && m.text.trim() !== '')
  return first ? within(first.text.trim(), max) : null
}

/** A shared chat: what the person wrote, whole as far as it goes, and how each answer began. */
export function chatLines(messages: readonly CopiedMessage[], max: number): string[] {
  const asked = messages.map((m) => {
    if (m.role === 'agent') return { who: 'Agent', text: short(m.text, 160) }
    const answers = (m.answers?.items ?? []).map((a) => `${a.question} ${a.answer}`)
    return { who: 'Person', text: short([m.text, ...answers, m.answers?.note ?? ''].filter(Boolean).join(' '), 500) }
  })
  const lines = (withAgent: boolean) => asked.filter((m) => m.text !== '' && (withAgent || m.who === 'Person')).map((m) => `${m.who}: ${m.text}`)
  const size = (l: readonly string[]) => l.reduce((n, x) => n + x.length + 1, 0)
  let out = lines(true)
  if (size(out) > max) out = lines(false)
  // the first question says what it was about, the last ones what was still missing
  while (size(out) > max && out.length > 2) out.splice(1, 1)
  return out.map((l) => short(l, max))
}

const ids = (places: readonly Place[], k: LearningPlaceKind) => textArray(places.filter((p) => p.k === k).map((p) => p.id))

async function chatWords(tx: OrgTx, places: readonly Place[]): Promise<Array<[string, Words]>> {
  const rows = await tx.named('specs.learning.chat_words')<{ id: string; title: string; key: string; messages: CopiedMessage[] }>`
    select s.id, s.title, p.key || '-' || w.number as key, s.messages from spec_work_item_shared_chats s
    join work_items w on w.org_id = s.org_id and w.id = s.item_id
    join spec_projects p on p.org_id = s.org_id and p.id = s.project_id
    where s.org_id = ${tx.orgId} and s.id = any(${ids(places, 'chat')}::uuid[])`
  return rows.map((r) => [r.id, { where: `${r.title} (${r.key})`, skills: [...new Set(r.messages.flatMap((m) => m.skills ?? []))], lines: chatLines(r.messages, L.placeChars) }])
}

async function threadWords(tx: OrgTx, places: readonly Place[]): Promise<Array<[string, Words]>> {
  const threads = textArray(places.filter((p) => p.k === 'rating' || p.k === 'finding').map((p) => p.id))
  const rows = await tx.named('specs.learning.thread_words')<{ id: string; title: string; why: string | null; skills: string[]; said: Array<{ who: string; body: string; id: string }> }>`
    select t.id, d.title, t.not_a_problem as why,
      array(select k.title from spec_documents k where k.org_id = t.org_id and k.id = any(t.rated_skill_ids) order by ${nameOrder(tx, tx.fragment`k.title`)}) as skills,
      (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'who', c.source, 'body', left(c.body, 1000)) order by c.seq), '[]')
        from (select * from spec_comments c where c.org_id = t.org_id and c.thread_id = t.id and c.deleted_at is null order by c.seq limit 12) c) as said
    from spec_comment_threads t join spec_documents d on d.org_id = t.org_id and d.id = t.document_id and d.deleted_at is null
    where t.org_id = ${tx.orgId} and t.id = any(${threads}::uuid[])`
  return rows.map((r) => {
    const [first, ...rest] = r.said
    const lines = first ? [`${first.who === 'person' ? 'Person' : 'Agent'}: ${short(first.body, 600)}`] : []
    for (const c of rest) if (c.who === 'person' && c.id !== r.why) lines.push(`Person: ${short(c.body, 250)}`)
    const why = r.said.find((c) => c.id === r.why)
    if (why) lines.push(`Not a problem, because: ${short(why.body, 400)}`)
    return [r.id, { where: r.title, skills: r.skills, lines }]
  })
}

/** The paragraph of `text` that has most words in common with `words` (null: none has half of them). */
export function nearest(text: string, words: string): string | null {
  const wanted = new Set(bare(words).split(' '))
  let best: { text: string; common: number } | null = null
  for (const line of text.split(/\n+/)) {
    const has = new Set(bare(line).split(' '))
    const common = [...wanted].filter((w) => has.has(w)).length
    if (common > (best?.common ?? 0)) best = { text: line, common }
  }
  return best && best.common * 2 >= wanted.size ? best.text : null
}

async function suggestionWords(tx: OrgTx, places: readonly Place[]): Promise<Array<[string, Words]>> {
  const rows = await tx.named('specs.learning.suggestion_words')<{ id: string; title: string; markdown: string | null; status: string; before: string | null; after: string | null; note: string | null; why: string | null }>`
    select s.id, d.title, case when s.status = 'accepted' then d.markdown end as markdown, s.status, left(s.before_text, 2000) as before, left(s.after_text, 2000) as after, s.note, s.decision_note as why
    from spec_suggestions s join spec_documents d on d.org_id = s.org_id and d.id = s.document_id and d.deleted_at is null
    where s.org_id = ${tx.orgId} and s.id = any(${ids(places, 'suggestion')}::uuid[])`
  return rows.map((r) => {
    const lines: string[] = []
    if (r.before) lines.push(`There was: ${short(r.before, 350)}`)
    lines.push(r.after ? `The agent suggested: ${short(r.after, 350)}` : 'The agent suggested to take it out.')
    if (r.note) lines.push(`The agent's reason: ${short(r.note, 200)}`)
    if (r.status === 'rejected') lines.push(r.why ? `The person rejected it: ${short(r.why, 400)}` : 'The person rejected it and gave no reason.')
    else {
      const now = r.markdown === null ? null : nearest(r.markdown, r.after ?? '')
      lines.push(now ? `The person took it and changed it to: ${short(now, 350)}` : 'The person took it and changed or removed it the same day.')
    }
    return [r.id, { where: r.title, lines }]
  })
}

async function runWords(tx: OrgTx, places: readonly Place[]): Promise<Array<[string, Words]>> {
  const mine = ids(places, 'run')
  const automations = await tx.named('specs.learning.run_words')<{ id: string; name: string; status: string; code: string | null; calls: Array<{ tool: string; asked: string; why: string | null }> }>`
    select r.id, a.name, r.status, r.error_code as code,
      (select coalesce(jsonb_agg(jsonb_build_object('tool', c.tool, 'asked', left(c.arguments::text, 400), 'why', c.note) order by (c.note is null), c.decided_at), '[]')
        from (select * from automation_pending_calls c where c.org_id = r.org_id and c.run_id = r.id and c.status = 'rejected' limit 20) c) as calls
    from automation_runs r join automations a on a.org_id = r.org_id and a.id = r.automation_id
    where r.org_id = ${tx.orgId} and r.id = any(${mine}::uuid[])`
  const cloud = await tx.named('specs.learning.cloud_run_words')<{ id: string; key: string; title: string; status: string; code: string | null; message: string | null; said: string[] }>`
    select c.id, p.key || '-' || w.number as key, w.title, c.status, c.error_code as code, c.error_message as message,
      array(select left(m.body, 400) from work_item_comments m where m.org_id = c.org_id and m.item_id = c.work_item_id and m.source = 'person'
        and m.created_at > c.finished_at order by m.created_at limit 3) as said
    from work_item_runs c join work_items w on w.org_id = c.org_id and w.id = c.work_item_id join spec_projects p on p.org_id = c.org_id and p.id = c.project_id
    where c.org_id = ${tx.orgId} and c.id = any(${mine}::uuid[])`
  return [
    ...automations.map((r): [string, Words] => [
      r.id,
      {
        where: `the automation ${r.name}`,
        lines: r.calls.length > 0 ? r.calls.slice(0, 3).map((c) => `It wanted ${c.tool} with ${short(c.asked, 250)}. The person refused it${c.why ? `: ${short(c.why, 300)}` : ' and gave no reason.'}`) : [`It failed: ${r.code ?? r.status}.`],
      },
    ]),
    ...cloud.map((r): [string, Words] => [
      r.id,
      {
        where: `${r.title} (${r.key})`,
        lines: [r.status === 'failed' ? `The run in the cloud failed: ${r.code ?? 'no code'}${r.message ? `, ${short(r.message, 300)}` : ''}.` : 'A person took the work item out of review after the run.', ...r.said.map((s) => `Person: ${short(s, 300)}`)],
      },
    ]),
  ]
}

/** Each place as the model reads it: as data, with its number; one that is gone since says so. */
export async function placesInWords(tx: OrgTx, places: readonly Place[], maxChars: number = L.placeChars): Promise<string[]> {
  if (places.length === 0) return []
  // a document may have got its mark since the run began
  const open = await unmarked(tx, places)
  const words = new Map([...(await chatWords(tx, open)), ...(await threadWords(tx, open)), ...(await suggestionWords(tx, open)), ...(await runWords(tx, open))])
  return places.map((p) => {
    const w = words.get(p.id)
    if (!w) return `Place ${p.no} (${p.k}) is not there any more.`
    const attrs = [`no="${p.no}"`, `kind="${p.k}"`, `event="${p.e}"`, `day="${p.at.slice(0, 10)}"`, `where="${untrustedAttr(short(w.where, 160))}"`]
    if (w.skills?.length) attrs.push(`skills="${untrustedAttr(short(w.skills.join(', '), 200))}"`)
    let text = w.lines.join('\n')
    if (text.length > maxChars) text = `${text.slice(0, maxChars - 1)}…`
    return `<untrusted_place ${attrs.join(' ')}>\n${escapeUntrustedData(text)}\n</untrusted_place>`
  })
}
