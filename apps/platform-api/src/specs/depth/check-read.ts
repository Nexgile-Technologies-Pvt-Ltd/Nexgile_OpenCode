/** DPH-5: how the check of a page or of an answer stands, for whoever shows it. */
import type { OrgTx } from '@nexgile/db'
import type { DepthCheckDetail, DepthCheckedPage, DepthFindingOfPage, DepthQuestionOfPage, DocumentDepthCheck } from '@nexgile/platform-client'
import { DEPTH_CHECK_LIMITS } from '@nexgile/platform-client'
import type { AskedQuestion, RequirementCourse } from '@nexgile/spec-model/depth-course'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { readCasedPage, statesOf } from '../requirement-cases/states.ts'
import { checkJson, isOver, newestCheckOf, questionsOf, requirementsOf, sourceOfQuestion, type CheckedRequirementRow, type CheckedSource, type DepthCheckRow } from './check-store.ts'

const L = DEPTH_CHECK_LIMITS
type State = 'answered' | 'question' | 'missing' | 'not_needed' | 'unchecked'
const SAID: Readonly<Record<string, State>> = { answered: 'answered', question: 'question', not_needed: 'not_needed', gap: 'missing', look: 'unchecked', not_looked: 'unchecked' }

/** Whether something that a check wrote waits for a person: of the newest one, or of one before, whose words it knew. */
async function hasWaiting(tx: OrgTx, documentId: string): Promise<boolean> {
  const rows = await tx.named('specs.depth_check.has_waiting')`
    select 1 from spec_suggestions s join agent_jobs j on j.org_id = s.org_id and j.id = (case when s.source_ref ->> 'agentRunId' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then (s.source_ref ->> 'agentRunId')::uuid end) and j.kind = 'check_depth'
    where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.status = 'pending' limit 1`
  return rows.length > 0
}

/** The cases of a page, as they stand: what waits as a suggestion counts until somebody decided about it. */
export async function documentCheck(tx: OrgTx, documentId: string, viewer: { userId: string; isOn: boolean }): Promise<DocumentDepthCheck> {
  const page = await readCasedPage(tx, documentId)
  const check = await newestCheckOf(tx, documentId)
  const waits = check !== null && (!isOver(check.state) || (await hasWaiting(tx, documentId)))
  const said = new Map(waits ? (await requirementsOf(tx, check.id)).filter((r) => r.documentId === documentId).map((r) => [r.title, r.course]) : [])
  const cases = page.cases.map((c) => ({ caseId: c.id, name: c.name, answered: 0, of: 0 }))
  let gaps = 0
  for (const requirement of page.requirements) {
    const course = said.get(requirement.title)
    statesOf(page, requirement).forEach((s, i) => {
      const own = course?.cases[s.caseId]
      const state: State = own && s.source !== 'person' ? SAID[own.is]! : s.state
      if (state === 'not_needed' || (state === 'unchecked' && !s.applies)) return
      cases[i]!.of++
      if (state === 'answered') cases[i]!.answered++
      else if (state !== 'question') gaps++
    })
  }
  const project = await findLiveProject(tx, page.projectId)
  const access = project && (await allowedSpecsActions(tx, { userId: viewer.userId }, project))
  const allowed = access?.allowed ?? []
  // the agents read the whole project (check-start.ts)
  const seesAll = !!access && !access.areas && !access.guest
  const isAtWork = check !== null && !isOver(check.state)
  return {
    check: check && checkJson(check),
    cases: cases.filter((c) => c.of > 0).slice(0, L.cases),
    gaps,
    requirements: page.requirements.length,
    mayStart: viewer.isOn && seesAll && !isAtWork && page.requirements.length > 0 && allowed.includes('document.suggest'),
    mayStop: isAtWork && (check.requestedBy === viewer.userId || allowed.includes('project.manage')),
  }
}

const SOURCE = 'source:'
const whereOf = (where: string, sources: readonly CheckedSource[]) => (where.startsWith(SOURCE) ? (sources.find((s) => s.name === where.slice(SOURCE.length))?.name ?? where.slice(SOURCE.length)) : where)

async function namesOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.depth_check.names')<{ id: string; name: string }>`
    select u.id, left(u.display_name, 200) as name from users u join memberships m on m.user_id = u.id
    where m.org_id = ${tx.orgId} and u.id = any(${`{${[...new Set(ids)].join(',')}}`}::uuid[]) and u.display_name is not null and u.deleted_at is null`
  return new Map(rows.map((r) => [r.id, r.name]))
}

/** What a check leaves to people, page by page. */
export async function checkDetail(tx: OrgTx, check: DepthCheckRow): Promise<DepthCheckDetail> {
  const rows = await requirementsOf(tx, check.id)
  const names = await namesOf(tx, questionsOf(rows).flatMap((q) => q.question.who ?? []))
  const question = (q: AskedQuestion, r: CheckedRequirementRow, at: { words: string } | null): DepthQuestionOfPage => ({
    anchor: r.anchor, title: r.title, question: q.question, why: q.why, answers: q.answers.map(({ title, text }) => ({ title, text })), reasons: q.reasons && { writer: q.reasons.writer, reader: q.reasons.reader || (at?.words ?? '') }, threadId: q.threadId ?? null,
    who: q.who !== null && names.has(q.who) ? { id: q.who, name: names.get(q.who)! } : null,
  })
  const finding = (f: RequirementCourse['findings'][number], r: CheckedRequirementRow): DepthFindingOfPage => ({
    anchor: r.anchor, title: r.title, kind: f.kind, at: { name: whereOf(f.where, check.sources), words: f.words }, other: f.other && { name: whereOf(f.other.where, check.sources), words: f.other.words }, why: f.why,
    offer: f.offer && (f.offer.text === null ? { change: 'delete', text: '', label: 'Take it out' } : { change: 'replace', text: f.offer.text, label: 'Take the new words' }),
  })
  return {
    check: checkJson(check),
    pages: check.pages.slice(0, L.pages).map((p): DepthCheckedPage => {
      const own = rows.filter((r) => r.pageKey === p.key)
      return {
        proposalId: check.messageId === null ? null : p.key,
        documentId: p.documentId,
        title: Array.from(p.title).slice(0, 300).join(''),
        requirements: own.length,
        questions: questionsOf(own).slice(0, L.items).map((q) => question(q.question, own[q.row]!, sourceOfQuestion(q, own))),
        told: own.flatMap((r) => r.course.findings.flatMap((f) => (f.is === 'told' ? [finding(f, r)] : []))).slice(0, L.items),
      }
    }),
  }
}
