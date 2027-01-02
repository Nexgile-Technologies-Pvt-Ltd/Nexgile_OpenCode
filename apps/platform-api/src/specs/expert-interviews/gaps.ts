/**
 * RUL-5: what nobody has written down of a project, or of some of its features, for the agent that writes an interview's
 * questions. Nothing here asks an agent:
 *
 * - open points and guesses nobody settled, and the questions that agents left in the features' texts;
 * - what the screens of a program without source do not answer (DBR-10), until somebody answers it there;
 * - rules that an agent only concluded, and in a feature whose rules rest on code those that name no line;
 * - rules with a number for which nobody gave a reason (a reason is a source of the rule: what somebody said, or what the
 *   commit, pull request or ticket behind it says);
 * - folders of the project's repositories that no document is about (`areasOf`, asked of the code coverage).
 *
 * Beside each gap stand the passages of the project's files that a search finds for it, so that nothing is asked that a file
 * answers. A setting or a switch that nobody explains is found by the agent in the code itself.
 */
import type { OrgTx } from '@nexgile/db'
import type { CodeCoverage } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { EXPERT_INTERVIEW, type ExpertGap } from '@nexgile/spec-model/expert-interview'
import { ruleNumbers } from '@nexgile/spec-model/rule-numbers'
import { checkableRules, type CheckableRule } from '../rule-certainty.ts'
import { uuids } from './store.ts'

/** How many gaps of a kind an agent is given. */
export const GAPS_OF = { point: 30, comment: 20, program: 15, concluded: 30, number: 25, silent: 15, area: 15 } as const

/** A gap, and what it is about here. */
export interface FoundGap extends ExpertGap {
  documentId: string | null
  ruleId: string | null
  openPointId: string | null
}

export interface PointGap {
  id: string
  title: string
  note: string | null
  assumed: string | null
  documentId: string | null
}

export interface CommentGap {
  documentId: string
  quote: string | null
  body: string
}

/** An open question of a program whose source is lost. `documentId`: what was written from its screens. */
export interface ProgramGap {
  documentId: string | null
  program: string
  text: string
}

export interface GapRows {
  points: readonly PointGap[]
  comments: readonly CommentGap[]
  programs: readonly ProgramGap[]
  rules: readonly CheckableRule[]
  /** Rules that somebody gave a reason for, by their document and place there. */
  reasons: ReadonlySet<string>
  /** Titles of the features. */
  titles: ReadonlyMap<string, string>
}

export const reasonKey = (documentId: string, anchor: string): string => `${documentId} ${anchor}`

const gap = (g: Pick<FoundGap, 'kind' | 'text'> & Partial<FoundGap>, titles: ReadonlyMap<string, string>): FoundGap => ({
  about: g.documentId ? (titles.get(g.documentId) ?? null) : null,
  note: null,
  passages: [],
  documentId: null,
  ruleId: null,
  openPointId: null,
  ...g,
})

/** The gaps of these rows, those first that somebody has asked about already. */
export function gapsOf({ points, comments, programs, rules, reasons, titles }: GapRows): FoundGap[] {
  const out: FoundGap[] = [
    ...points.slice(0, GAPS_OF.point).map((p) => gap({ kind: 'point', text: p.note ? `${p.title}\n${p.note}` : p.title, note: p.assumed && `the team goes on with: ${p.assumed}`, documentId: p.documentId, openPointId: p.id }, titles)),
    ...comments.slice(0, GAPS_OF.comment).map((c) => gap({ kind: 'comment', text: c.body, note: c.quote && `it is about these words: ${c.quote}`, documentId: c.documentId }, titles)),
    ...programs.slice(0, GAPS_OF.program).map((p) => gap({ kind: 'comment', text: p.text, note: `it is about the program “${p.program}”: its source is lost, and its screens do not say it`, documentId: p.documentId }, titles)),
  ]
  const named = (rule: CheckableRule, kind: 'rule' | 'number', note: string | null) => gap({ kind, text: `${rule.ref ? `${rule.ref}: ` : ''}${rule.text}`, note, documentId: rule.documentId, ruleId: rule.id }, titles)
  const concluded = rules.filter((r) => r.state === 'concluded')
  out.push(...concluded.slice(0, GAPS_OF.concluded).map((r) => named(r, 'rule', r.reason && `an agent concluded it: ${r.reason}`)))
  // a number of a rule that was only concluded is asked about with the rule
  const numbers = rules.filter((r) => r.state !== 'concluded' && ruleNumbers(r.text).some((n) => !n.article && !n.word) && !(r.anchor !== null && reasons.has(reasonKey(r.documentId, r.anchor))))
  out.push(...numbers.slice(0, GAPS_OF.number).map((r) => named(r, 'number', r.state === 'read' ? 'the code says so, and not why' : null)))
  // where nobody named code for any rule, a rule without a line says nothing
  const marked = new Set(rules.flatMap((r) => (r.pieces > 0 || r.state === 'concluded' ? [r.documentId] : [])))
  const silent = rules.filter((r) => r.state === 'without_evidence' && marked.has(r.documentId) && !numbers.slice(0, GAPS_OF.number).includes(r))
  out.push(...silent.slice(0, GAPS_OF.silent).map((r) => named(r, 'rule', 'no line of code is named for it')))
  return out.slice(0, EXPERT_INTERVIEW.gaps - GAPS_OF.area)
}

/** The project's rows, or those of some features (their rules read up to their texts by the caller). */
export async function readGapRows(tx: OrgTx, projectId: string, documentIds: readonly string[] | null): Promise<GapRows> {
  const every = documentIds === null
  const ids = documentIds ?? []
  const features = await tx.named('specs.expert_interviews.features')<{ id: string; title: string }>`
    select id, title from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null and (${every} or id = any(${uuids(tx, ids)}))`
  const points = await tx.named('specs.expert_interviews.points')<PointGap>`
    select p.id, p.title, p.note, p.assumed, l.document_id as "documentId"
    from open_points p left join lateral (
      select k.document_id from open_point_links k join spec_documents d on d.org_id = k.org_id and d.id = k.document_id and d.deleted_at is null
      where k.org_id = p.org_id and k.point_id = p.id and k.document_id is not null and (${every} or k.document_id = any(${uuids(tx, ids)})) order by k.created_at, k.id limit 1) l on true
    where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.state in ('open', 'proposed') and (${every} or l.document_id is not null)
    order by p.state = 'open' desc, p.number desc limit ${GAPS_OF.point}`
  const comments = await tx.named('specs.expert_interviews.comments')<CommentGap>`
    select t.document_id as "documentId", t.anchor -> 'quote' ->> 'exact' as quote, c.body
    from spec_comment_threads t
      join lateral (select x.body, x.source, x.deleted_at from spec_comments x where x.org_id = t.org_id and x.thread_id = t.id order by x.seq limit 1) c on c.source = 'agent' and c.deleted_at is null and c.body <> ''
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.status = 'open' and t.orphaned_at is null and t.document_id = any(${uuids(tx, features.map((f) => f.id))})
    order by t.created_at desc, t.id limit ${GAPS_OF.comment}`
  const programs = await tx.named('specs.expert_interviews.programs')<ProgramGap>`
    select d.id as "documentId", p.name as program, n.text
    from lost_program_notes n join lost_programs p on p.org_id = n.org_id and p.id = n.program_id
      left join spec_documents d on d.org_id = p.org_id and d.id = p.document_id and d.deleted_at is null
    where n.org_id = ${tx.orgId} and n.project_id = ${projectId} and n.kind = 'question' and n.done_at is null and (${every} or d.id = any(${uuids(tx, ids)}))
    order by n.created_at desc, n.id limit ${GAPS_OF.program}`
  const reasons = await tx.named('specs.expert_interviews.reasons')<{ documentId: string; anchor: string }>`
    select distinct document_id as "documentId", anchor from requirement_sources
    where org_id = ${tx.orgId} and project_id = ${projectId} and kind in ('change', 'statement') and removed_at is null and activated_at is not null and anchor_gone_at is null and document_id = any(${uuids(tx, features.map((f) => f.id))})`
  return { points, comments, programs, rules: await checkableRules(tx, projectId, features.map((f) => f.id)), reasons: new Set(reasons.map((r) => reasonKey(r.documentId, r.anchor))), titles: new Map(features.map((f) => [f.id, f.title])) }
}

/** Folders of the repositories whose code no document is about: the largest first, a folder with the ones inside it once. */
export function areasOf(coverage: Pick<CodeCoverage, 'repositories'>): FoundGap[] {
  const open = coverage.repositories.flatMap((r) => {
    const whole = new Set(r.folders.filter((f) => f.depth === 1 && f.covered === 0).map((f) => f.path))
    return r.folders.filter((f) => f.covered === 0 && f.files > 0 && (f.depth === 1 || !whole.has(f.path.split('/')[0]!))).map((f) => ({ ...f, repository: r.fullName }))
  })
  return open
    .sort((a, b) => b.files - a.files)
    .slice(0, GAPS_OF.area)
    .map((f) => gap({ kind: 'area', text: `${f.path}/ in ${f.repository}, ${f.files} files` }, new Map()))
}

/** No credential goes on to a model or into a question. */
export const plainGap = (g: FoundGap): FoundGap => ({ ...g, text: redactSecretsInText(g.text), note: g.note && redactSecretsInText(g.note), passages: g.passages.map((p) => ({ file: p.file, text: redactSecretsInText(p.text) })) })
