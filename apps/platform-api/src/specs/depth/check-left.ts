/**
 * DPH-5: what the check of an answer left open on its pages, so that each of them has a flag for it until somebody takes it over
 * (`flagsOf` in agent-chat/pages-to-take.ts). Once a page is a document, the same stands beside its lines (check-place.ts).
 *
 * - `asked`: a question that no source answers, whether the check asks it or the page itself does.
 * - `told`: a mistake that only a person can settle.
 * - `cases`: the cases of a requirement that nobody answered.
 * - `unlooked`: the requirements that nobody looked at to the end, because the check stopped before; one flag for the page. It names the page
 *   when the check did not even begin, as in a run whose budget is used up (WHL-7).
 */
import type { OrgTx } from '@nexgile/db'
import type { FindingKind } from '@nexgile/platform-client'
import type { RequirementCourse } from '@nexgile/spec-model/depth-course'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { isOpenFlag, type ProposalFlag } from '../flags/stored.ts'
import { casesFor } from '../requirement-cases/list.ts'
import { FINDING_FLAGS } from './check-place.ts'
import { questionsOf } from './check-store.ts'

export interface LeftFlag {
  kind: FindingKind
  reason: 'asked' | 'told' | 'cases' | 'unlooked'
  /** The place in the text; null for the whole page. */
  anchor: string | null
  text: string
}

export interface LeftOfPage {
  /** Somebody looks at it right now: what is found goes into the text until the page is taken over. */
  isLookedAt: boolean
  flags: LeftFlag[]
}

interface Row {
  messageId: string
  pageKey: string
  anchor: string
  title: string
  course: RequirementCourse
}

export const leftKey = (messageId: string, pageKey: string) => `${messageId}:${pageKey}`

/** What the newest check of each of these answers left, by {@link leftKey}. A page of which nothing is left, or that was never looked at, is not in it. */
export async function leftByChecks(tx: OrgTx, projectId: string, messageIds: readonly string[]): Promise<Map<string, LeftOfPage>> {
  const out = new Map<string, LeftOfPage>()
  if (messageIds.length === 0) return out
  const checks = await tx.named('specs.depth_check.of_answers')<{ id: string; messageId: string; state: string; isAtWork: boolean; pages: Array<{ key: string; title: string }> }>`
    select distinct on (message_id) id, message_id as "messageId", state, ended_at is null as "isAtWork", pages from depth_checks
    where org_id = ${tx.orgId} and message_id = any(${uuidArray(messageIds)}::uuid[]) order by message_id, created_at desc, id desc`
  if (checks.length === 0) return out
  for (const c of checks) if (c.isAtWork) for (const { key } of c.pages) out.set(leftKey(c.messageId, key), { isLookedAt: true, flags: [] })
  const early = checks.filter((c) => !c.isAtWork && c.state !== 'done')
  const reached = new Set(early.length === 0 ? [] : (await tx.named('specs.depth_check.reached')<{ messageId: string; pageKey: string }>`
    select distinct message_id as "messageId", page_key as "pageKey" from depth_check_requirements
    where org_id = ${tx.orgId} and check_id = any(${uuidArray(early.map((c) => c.id))}::uuid[]) and is_done`).map((r) => leftKey(r.messageId, r.pageKey)))
  for (const c of early) {
    for (const { key, title } of c.pages) if (!reached.has(leftKey(c.messageId, key))) out.set(leftKey(c.messageId, key), { isLookedAt: false, flags: [{ kind: 'unclear', reason: 'unlooked', anchor: null, text: title }] })
  }
  // most requirements have nothing left: those stay in the database
  const rows = await tx.named('specs.depth_check.left_of_answers')<Row>`
    select message_id as "messageId", page_key as "pageKey", anchor, title, course from depth_check_requirements
    where org_id = ${tx.orgId} and check_id = any(${uuidArray(checks.map((c) => c.id))}::uuid[]) and is_done
      and (jsonb_path_exists(course, '$.cases.* ? (@.is != "answered" && @.is != "not_needed")') or jsonb_path_exists(course, '$.findings[*] ? (@.is == "question" || @.is == "told")'))
    order by message_id, page_key, position`
  if (rows.length === 0) return out
  const names = new Map((await casesFor(tx, projectId)).cases.map((c) => [c.id, c.name]))
  for (const [key, own] of Map.groupBy(rows, (r) => leftKey(r.messageId, r.pageKey))) {
    const flags = flagsLeft(own, names)
    const page = out.get(key) ?? { isLookedAt: false, flags }
    out.set(key, { ...page, flags })
  }
  return out
}

/** The titles of the pages of a run that nobody took over yet and whose requirements the second agent did not go through to the end: for its report. */
export async function unlookedOfRun(tx: OrgTx, runId: string): Promise<string[]> {
  const rows = await tx.named('specs.depth_check.unlooked_of_run')<{ title: string }>`
    with last as (
      select distinct on (message_id) id, message_id, state, ended_at, pages from depth_checks
      where org_id = ${tx.orgId} and message_id in (select message_id from recovery_documents where org_id = ${tx.orgId} and run_id = ${runId}) order by message_id, created_at desc, id desc)
    select d.title from last c join recovery_documents d on d.org_id = ${tx.orgId} and d.run_id = ${runId} and d.message_id = c.message_id and d.document_id is null
      cross join lateral (
        select count(*) as n, bool_or(not r.is_done or jsonb_path_exists(r.course, '$.cases.* ? (@.is == "not_looked" || @.is == "look")')) as is_open
        from depth_check_requirements r where r.org_id = ${tx.orgId} and r.check_id = c.id and r.page_key = d.proposal_id) r
    where c.ended_at is not null and exists (select 1 from jsonb_array_elements(c.pages) p where p ->> 'key' = d.proposal_id) and (r.is_open or (r.n = 0 and c.state <> 'done'))
    order by d.created_at, d.id`
  return rows.map((r) => r.title)
}

/** The words of a question alone, to see whether two are one. */
const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** WLK-1: a question that the page asks itself is one, also when the second agent found the case that it leaves open. `asks`: what the page asks. */
export function besideOwn(left: readonly LeftFlag[], asks: readonly string[]): LeftFlag[] {
  const own = asks.map(plain).filter((q) => q !== '')
  const isAsked = (text: string) => own.some((q) => q === text || (text.split(' ').length >= 3 && ` ${q} `.includes(` ${text} `)))
  return left.filter((f) => f.reason !== 'asked' || !isAsked(plain(f.text)))
}

/**
 * WLK-6: the titles of the pages of a run that nobody took over yet and that have more flags than the ones that their writer set: what the second agent
 * asks, and what it could not settle. For the report, which has a line for each flag of a writer; taken over, each of these is one, too (check-place.ts).
 */
export async function flaggedByChecks(tx: OrgTx, projectId: string, runId: string): Promise<string[]> {
  const pages = await tx.named('specs.depth_check.pages_of_run')<{ messageId: string; proposalId: string; title: string; flags: Array<Pick<ProposalFlag, 'question' | 'settled'>> }>`
    select d.message_id as "messageId", d.proposal_id as "proposalId", d.title, case when jsonb_typeof(x -> 'flags') = 'array' then x -> 'flags' else '[]'::jsonb end as flags
    from recovery_documents d join spec_agent_chat_messages m on m.org_id = d.org_id and m.id = d.message_id
      cross join lateral jsonb_array_elements(case when jsonb_typeof(m.proposals) = 'array' then m.proposals else '[]'::jsonb end) x
    where d.org_id = ${tx.orgId} and d.run_id = ${runId} and d.document_id is null and x ->> 'id' = d.proposal_id order by d.created_at, d.id`
  const left = await leftByChecks(tx, projectId, [...new Set(pages.map((p) => p.messageId))])
  return pages.flatMap(({ messageId, proposalId, title, flags }) => {
    const found = besideOwn(left.get(leftKey(messageId, proposalId))?.flags ?? [], flags.filter(isOpenFlag).map((f) => f.question))
    // what nobody looked at is said apart (`unlookedOfRun`)
    return found.some((f) => f.reason !== 'unlooked') ? [title] : []
  })
}

/** The flags of one page, in the order of its requirements. `names`: the cases that are on; one that was switched off since is asked of nobody. */
export function flagsLeft(rows: ReadonlyArray<Pick<Row, 'anchor' | 'title' | 'course'>>, names: ReadonlyMap<string, string>): LeftFlag[] {
  const asked = new Map<string, LeftFlag>()
  const ask = (text: string, anchor: string) => {
    if (!asked.has(text)) asked.set(text, { kind: 'missing', reason: 'asked', anchor, text })
  }
  for (const q of questionsOf(rows)) if (q.findings.length > 0 || q.cases.some((c) => names.has(c.caseId))) ask(q.question.question, rows[q.row]!.anchor)
  const told: LeftFlag[] = []
  const cases: LeftFlag[] = []
  const unlooked: string[] = []
  for (const { anchor, title, course } of rows) {
    const left = Object.entries(course.cases).filter(([id]) => names.has(id))
    // the page asks it itself, in words of its own
    for (const [, c] of left) if (c.is === 'question' && !c.question && c.at) ask(c.at.words, anchor)
    const open = left.flatMap(([id, c]) => (c.is === 'gap' ? [names.get(id)!] : []))
    if (open.length > 0) cases.push({ kind: 'missing', reason: 'cases', anchor, text: `${title}: ${open.join(', ')}` })
    if (left.some(([, c]) => c.is === 'look' || c.is === 'not_looked')) unlooked.push(title)
    for (const f of course.findings) if (f.is === 'told') told.push({ kind: FINDING_FLAGS[f.kind], reason: 'told', anchor: f.where.startsWith('source:') ? anchor : f.where, text: f.why })
  }
  return [...told, ...asked.values(), ...cases, ...(unlooked.length > 0 ? [{ kind: 'unclear', reason: 'unlooked', anchor: null, text: unlooked.join(', ') } satisfies LeftFlag] : [])]
}
