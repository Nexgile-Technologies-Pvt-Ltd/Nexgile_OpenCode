/**
 * What people decided about the places of a page (QAL-2), for the file of evidence: at an open point about a rule, and where the code or
 * another page says something else (docs/specs/drift-checks.md). Read as the person who makes the file, with a role on the project: who
 * decided it, when and why, what follows from it, and what still waits for an answer.
 */
import type { OrgTx } from '@nexgile/db'
import type { Difference, DifferencePlace, RuleVerdict } from '@nexgile/platform-client'
import { writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import type { z } from 'zod'
import { DIFFERENCES_FLAG } from '../../../drift/differences/env.ts'
import { actionsOf } from '../../../drift/differences/rights.ts'
import { otherPlacesOf, rightPlaceOf } from '../../../drift/differences/sides.ts'
import { placesOf as sidesOf, readRows, type DifferenceRow } from '../../../drift/differences/store.ts'
import { differencesFor } from '../../../drift/differences/view.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { uuidArray } from '../../../modules/storage/lifecycle.ts'
import type { Translate } from '../../doc-files/words.ts'
import { bugsOf } from '../../open-points/behaviour-rows.ts'
import type { SourceReader } from '../../requirement-sources.ts'

/** The bug or the card that somebody works through to put it right. */
export interface DecidedWork {
  key: string
  title: string
  kind: 'bug' | 'work_item'
  status: string
  isDone: boolean
}
/** What somebody decided at an open point. */
export interface DecidedPoint {
  number: number
  title: string
  by: string
  at: Date
  /** Of a rule that looked wrong: whether it stays, or the code is to be changed. */
  verdict: RuleVerdict | null
  /** With a verdict: the words that are right. */
  words: string | null
  reason: string | null
  /** The bug of a rule that the code does not follow. */
  bug: DecidedWork | null
}
/** A question about a rule that nobody has decided. */
export interface AskedPoint {
  id: string
  number: number
  title: string
}
/** A side of a difference as the file names it. */
export interface OtherSide {
  /** `cobol/PRMDUE02.cbl:75`, or a page with the number of the place in it; null when the reader may not open it. */
  name: string | null
  url: string | null
  commit: string | null
  /** The value that it has, else what it says in short. */
  says: string | null
  /** Of lines of code: the commit or the pull request that gave them these words, who made it, when, and what they said about it; null when nobody knows. */
  changed: { by: string | null; at: Date | null; with: { commit: string } | { pullRequest: number }; url: string | null; words: string | null } | null
}
/** `unknown`: the two say the same since, and what was answered is not kept. */
export type DecidedAnswer = 'code_wrong' | 'text_wrong' | 'not_a_difference' | 'unknown'
/** A place that says something else than another one, the code for example. */
export interface DecidedDifference {
  question: string
  /** Null while nobody has said which side is right. `right`: another place than this one. */
  decision: { by: string; at: Date; reason: string | null; answer: DecidedAnswer; right: OtherSide | null } | null
  /** Whether the words of this place are the right ones, and whether they were changed since; null when they are not, or nobody said so. */
  isRight: 'now' | 'before' | null
  /** What says something else than this place. */
  others: OtherSide[]
  work: DecidedWork | null
  /** Since then they say the same. */
  settledAt: Date | null
}

const DONE: ReadonlySet<string> = new Set(['done', 'canceled'])

/** The decided open points with these ids or numbers, and those about these rules, each once. */
export async function decidedPoints(tx: OrgTx, projectId: string, of: { ids: readonly string[]; numbers: readonly number[]; rules: readonly string[] }, t: Translate): Promise<Map<string, DecidedPoint & { ruleId: string | null }>> {
  if (of.ids.length + of.numbers.length + of.rules.length === 0) return new Map()
  const rows = await tx.named('specs.connections.evidence_points')<Omit<DecidedPoint, 'by' | 'bug'> & { id: string; ruleId: string | null; by: string | null; isGone: boolean; bugId: string | null }>`
    select p.id, p.number, p.title, p.decided_at as at, p.verdict, p.reason, case when p.verdict is null then null else coalesce(p.decision, p.rule_text) end as words, p.rule_id as "ruleId",
      case when p.verdict = 'fix' then p.bug_id end as "bugId", u.display_name as by, p.decided_by is null as "isGone"
    from open_points p left join users u on u.id = p.decided_by
    where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.state = 'decided' and p.decided_at is not null
      and (p.id = any(${uuidArray([...of.ids])}::uuid[]) or p.rule_id = any(${uuidArray([...of.rules])}::uuid[]) or p.number = any(${`{${of.numbers.join(',')}}`}::int[]))
    order by p.number`
  const bugs = await bugsOf(tx, rows.flatMap((r) => r.bugId ?? []))
  return new Map(
    rows.map(({ id, isGone, bugId, by, ...r }) => {
      const bug = bugId ? bugs.get(bugId) : undefined
      return [id, { ...r, by: nameOf(by, isGone, t), bug: bug ? { key: bug.key, title: bug.title, kind: 'bug', status: bug.status, isDone: bug.status === 'resolved' } : null }]
    }),
  )
}
/** The questions about these rules that still wait for somebody, by the rule. One that only an agent proposed is nobody's question yet. */
export async function askedPoints(tx: OrgTx, projectId: string, rules: readonly string[]): Promise<Map<string, AskedPoint[]>> {
  const out = new Map<string, AskedPoint[]>()
  if (rules.length === 0) return out
  const rows = await tx.named('specs.connections.evidence_asked')<AskedPoint & { ruleId: string }>`
    select p.id, p.number, p.title, p.rule_id as "ruleId" from open_points p
    where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.state = 'open' and p.rule_id = any(${uuidArray([...rules])}::uuid[]) order by p.number`
  for (const { ruleId, ...point } of rows) out.set(ruleId, [...(out.get(ruleId) ?? []), point])
  return out
}
const nameOf = (name: string | null, isGone: boolean, t: Translate) => name ?? t(isGone ? 'specs.comments.deletedUser' : 'specs.comments.someone')

/** What was answered; null while nobody did. Of one that ended only its bug tells it. */
export function answerOf({ state, decidedAt, workItemId }: Pick<DifferenceRow, 'state' | 'decidedAt' | 'workItemId'>): DecidedAnswer | null {
  if (decidedAt === null || state === 'open' || state === 'asked') return null
  return state === 'gone' ? (workItemId === null ? 'unknown' : 'code_wrong') : state
}

type Place = z.input<typeof DifferencePlace>
const fileOf = (code: NonNullable<Place['code']>) => `${code.path}:${code.lineFrom}${code.lineTo === code.lineFrom ? '' : `-${code.lineTo}`}`
/** As the page of the difference says it: a commit after the merge gave the lines other words than the pull request brought. */
function changeOf(p: Place, pull: Difference['pullRequest']): OtherSide['changed'] {
  const change = p.code?.change
  if (p.code && pull && !(change && pull.mergedAt !== null && p.since !== null && p.since > pull.mergedAt))
    return { by: p.by?.name ?? pull.author, at: pull.mergedAt === null ? null : new Date(pull.mergedAt), with: { pullRequest: pull.number }, url: pull.url, words: pull.title }
  return change ? { by: p.by?.name ?? null, at: p.since === null ? null : new Date(p.since), with: { commit: change.commit }, url: change.url, words: change.words } : null
}
/** A side with its name: the lines of code, or the page and the place in it. */
function sideOf(p: Place | undefined, pull: Difference['pullRequest']): OtherSide {
  if (!p?.readable) return { name: null, url: null, commit: null, says: null, changed: null }
  const document = p.document ? [p.document.specTitle ?? p.document.title, p.anchor && !p.anchor.startsWith('#') ? writtenAnchorId(p.anchor).id : null].filter(Boolean).join(' ') : null
  return {
    name: p.code ? fileOf(p.code) : document,
    url: p.code?.url ?? null,
    commit: p.code?.commit ?? null,
    says: p.value ?? p.says,
    changed: changeOf(p, pull),
  }
}

/** The differences of a page that were decided or still wait, by the place of the page they are at. `readable`: the Git repositories the reader can open; null: all. */
export async function decidedDifferences(tx: OrgTx, env: Pick<AppDeps, 'flags'>, i: { orgId: string; projectId: string; documentId: string; who: SourceReader; readable: ReadonlySet<string> | null }, t: Translate): Promise<Map<string, DecidedDifference[]>> {
  const out = new Map<string, DecidedDifference[]>()
  const { userId, scopes } = i.who
  if (!env.flags.isEnabled(DIFFERENCES_FLAG, { orgId: i.orgId, userId })) return out
  const found = await tx.named('specs.connections.evidence_differences')<{ id: string }>`
    select d.id from drift_differences d where d.org_id = ${tx.orgId} and d.project_id = ${i.projectId} and not d.before_merge
      and (d.state <> 'gone' or (d.decided_at is not null and d.ended_why = 'agree'))
      and exists (select 1 from drift_difference_places x where x.org_id = d.org_id and x.difference_id = d.id and x.document_id = ${i.documentId} and x.anchor is not null and x.gone_at is null)
    order by d.number`
  if (found.length === 0) return out
  const { actions, isForParts, isGuest } = await actionsOf(tx, { userId, source: 'person', scopes: scopes ?? undefined }, i.projectId)
  const ids = found.map((f) => f.id)
  const read = await readRows(tx, ids)
  const rows = ids.flatMap((id) => read.get(id) ?? [])
  const all = await sidesOf(tx, ids)
  const said = await differencesFor(tx, i.projectId, rows, { actions, me: [userId], repositories: isForParts || isGuest ? new Set() : i.readable, isForParts, isGuest })
  for (const [n, row] of rows.entries()) {
    const d = said[n]!
    const own = all.get(row.id) ?? []
    const shown = new Map(d.places.map((p) => [p.position, p] as const))
    const answer = answerOf(row)
    const right = answer === 'code_wrong' || answer === 'text_wrong' ? rightPlaceOf({ state: answer, rightPosition: row.rightPosition }, own) : null
    for (const place of own) {
      if (place.documentId !== i.documentId || place.anchor === null || place.goneAt !== null) continue
      // a text that says the same as the right one is right as well
      const isRight = right !== null && right.kind !== 'code' && !otherPlacesOf(right, own, 'text').includes(place)
      const others = right === null || isRight ? [...otherPlacesOf(place, own, 'code'), ...otherPlacesOf(place, own, 'text')] : []
      const one: DecidedDifference = {
        question: d.question,
        decision: answer === null || !d.decision ? null : { by: nameOf(d.decision.by.name, d.decision.by.userId === null, t), at: new Date(d.decision.at), reason: d.decision.reason, answer, right: right !== null && !isRight ? sideOf(shown.get(right.position), d.pullRequest) : null },
        isRight: isRight ? (place.changedAt !== null && place.changedAt > row.decidedAt! ? 'before' : 'now') : null,
        others: others.map((p) => sideOf(shown.get(p.position), d.pullRequest)),
        work: d.item ? { key: d.item.key, title: d.item.title, kind: 'work_item', status: d.item.status, isDone: DONE.has(d.item.status) } : null,
        settledAt: row.state === 'gone' && d.ended ? new Date(d.ended.at) : null,
      }
      out.set(place.anchor, [...(out.get(place.anchor) ?? []), one])
    }
  }
  return out
}
