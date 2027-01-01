/** How the work of a search ends (SCN-2): it stands still and can go on, or it is over and what holds is in the list of findings. */
import type { OrgTx } from '@nexgile/db'
import { CODE_FINDING_LIMITS, type CodeSearchCounts, type CodeSearchReason } from '@nexgile/platform-client'
import { leaveLine } from '../../modules/runners/line/store.ts'
import { codeSearchSubject } from '../../modules/runners/line/subjects.ts'
import { addFindings } from '../findings/index.ts'
import type { IncomingFinding } from '../findings/types.ts'
import type { SearchEnv } from './env.ts'
import { openFindings, SOURCE, stepText } from './known.ts'
import { titleOf } from './plan.ts'
import { profileOf, readsParts, type SearchProfile } from './profiles.ts'
import { enqueueRun, partsOfStep, type PartRow, type SearchRow } from './store.ts'
import { pieceClaim } from './unused.ts'

export const SEARCH_ACTOR = { type: 'system' as const, id: 'code-search' }

/** Nothing that was read is there any more, or there will never be an answer: a new search is needed. */
const FINAL: ReadonlySet<CodeSearchReason> = new Set(['branch_gone', 'commit_gone', 'too_many_files', 'language_unknown'])
const NOT_READ_KEPT = 200
const TITLE_CHARS = 300

export type KeptCounts = CodeSearchCounts & { notRead: number }

/** The next one of the organisation that waits for its turn does not have to wait for its next look. */
async function callNext(tx: OrgTx, id: string, at: Date): Promise<void> {
  const [next] = await tx.named('code_search.next')<{ id: string }>`
    select id from code_searches where org_id = ${tx.orgId} and status = 'queued' and holder is null and id <> ${id} and (waits_until is null or waits_until <= ${at}) order by created_at, id limit 1`
  if (next) await enqueueRun(tx, next.id, `next:${id}:${at.getTime()}`)
}

/** The search stands still, with everything that was read so far, until a person lets it go on; what can never go on has failed. The caller holds the row. */
export async function standStill(env: Pick<SearchEnv, 'now' | 'audit' | 'logger' | 'metrics'>, tx: OrgTx, row: SearchRow, reason: CodeSearchReason): Promise<void> {
  const at = new Date(env.now())
  const status = FINAL.has(reason) ? 'failed' : 'stopped'
  await tx.named('code_search.stand_still')`
    update code_searches set status = ${status}, reason = ${reason}, holder = null, held_until = null, waits_until = null, tries = 0, taken_over = 0, worked_ms = worked_ms + ${row.begunAt ? Math.max(0, at.getTime() - row.begunAt.getTime()) : 0}, begun_at = null,
      updated_at = ${at}, finished_at = ${status === 'failed' ? at : null}
    where org_id = ${tx.orgId} and id = ${row.id}`
  // a question that was cut off is asked anew: the runner was told to forget it
  await tx.named('code_search.cut_off')`update code_search_parts set status = 'waits', asked = asked + 1, max_cost_usd = 0 where org_id = ${tx.orgId} and search_id = ${row.id} and status = 'works'`
  await ended(env, tx, row, status, reason, at, {})
}

/** What holds goes into the list, and the search is over: both, or none of it. `stands`: known findings whose code is still where it was. The caller holds the row. */
export async function completeSearch(env: SearchEnv, tx: OrgTx, row: SearchRow, stands: readonly string[]): Promise<void> {
  const at = new Date(env.now())
  const profile = profileOf(row.search)
  const [follow, disprove] = [await partsOfStep(tx, row.id, 'follow'), await partsOfStep(tx, row.id, 'disprove')]
  const out = outcome(row.id, disprove, profile)
  const open = new Map((out.known.length > 0 ? await openFindings(tx, row.repositoryId, row.branch, profile.area) : []).map((f) => [f.id, f]))
  const known = out.known.flatMap(({ findingId, at: place, code }): IncomingFinding[] => {
    const f = open.get(findingId)
    if (!f) return []
    return [{ area: profile.area, kind: f.kind, key: f.key, severity: f.severity, confidence: f.confidence, title: f.title, path: place?.file ?? f.path, startLine: place?.line ?? f.line, code: place ? code : f.code, amount: f.amount }]
  })
  const findings = [...out.findings, ...known].slice(0, CODE_FINDING_LIMITS.perTake)
  const taken = await addFindings(tx, env.findings, { userId: null, audit: SEARCH_ACTOR }, {
    repositoryId: row.repositoryId, branch: row.branch, commit: row.commitSha, seenAt: row.startedAt ?? at, source: SOURCE, findings,
    // only what somebody looked for can be gone: a search that the limit ended early closes nothing that it did not see
    whole: { areas: [profile.area], only: out.lookedFor }, stands,
  })
  // where no agent reads the code part by part, what the limit leaves out are pieces that nobody looked for users of
  const read = readsParts(profile) ? follow : disprove
  const unread = read.filter((part) => part.status === 'not_read')
  const notRead = [
    ...row.notRead,
    ...unread.map((part) => ({ title: part.title.slice(0, TITLE_CHARS).toWellFormed(), files: part.files.length || filesOf(part), why: part.reason ?? ('no_answer' as const) })),
    ...follow.flatMap(unfinished),
  ]
  // one that went on after its end says what it brought in all
  const before = row.counts
  const counts: KeptCounts = {
    files: row.facts?.files ?? 0, lines: row.facts?.lines ?? 0, parts: read.length, partsRead: read.length - unread.length, suspicions: out.holds + out.disproved + out.unchecked, disproved: out.disproved, unchecked: out.unchecked, holds: out.holds,
    added: (before.added ?? 0) + taken.added, back: (before.back ?? 0) + taken.back, gone: (before.gone ?? 0) + taken.gone, quiet: taken.quiet, notRead: notRead.length,
  }
  const reason: CodeSearchReason | null = [...unread, ...disprove].some((part) => part.status === 'not_read' && part.reason === 'limit') ? 'limit_reached' : null
  await tx.named('code_search.complete')`
    update code_searches set status = 'completed', reason = ${reason}, holder = null, held_until = null, waits_until = null, worked_ms = worked_ms + ${row.begunAt ? Math.max(0, at.getTime() - row.begunAt.getTime()) : 0}, begun_at = null,
      counts = ${counts}::jsonb, not_read = (${{ v: notRead.slice(0, NOT_READ_KEPT) }}::jsonb) -> 'v', expected_usd = cost_usd, updated_at = ${at}, finished_at = ${at}
    where org_id = ${tx.orgId} and id = ${row.id}`
  await ended(env, tx, row, 'completed', reason, at, { holds: counts.holds, added: counts.added, gone: counts.gone, not_read: counts.notRead })
}

const filesOf = ({ claims }: Pick<PartRow, 'claims'>): number => new Set(claims?.claims.map((claim) => claim.steps.at(-1)!.file)).size

/** What an agent says that it did not get to, of the files that it was given. */
function unfinished({ status, files, answer }: PartRow): SearchRow['notRead'] {
  const named = new Set(status === 'done' && answer && 'notRead' in answer ? answer.notRead.map(({ file }) => file) : [])
  const left = files.filter(({ path }) => named.has(path))
  return left.length === 0 ? [] : [{ title: titleOf(left), files: left.length, why: 'not_finished' }]
}

export interface Outcome {
  findings: IncomingFinding[]
  known: Array<{ findingId: string; at: { file: string; line: number } | null; code: IncomingFinding['code'] }>
  /** Findings of earlier searches of which an agent said that they are there, or gone. */
  lookedFor: string[]
  holds: number
  disproved: number
  unchecked: number
}

/** What the second look left over: what nobody checked is counted, and shown nowhere. A file of which only pieces are unused is one claim that holds, with a finding for each piece. */
export function outcome(searchId: string, parts: ReadonlyArray<Pick<PartRow, 'claims' | 'answer' | 'status'>>, profile: SearchProfile): Outcome {
  const out: Outcome = { findings: [], known: [], lookedFor: [], holds: 0, disproved: 0, unchecked: 0 }
  for (const { claims, answer, status } of parts) {
    if (!claims) continue
    const said = status === 'done' && answer && 'claims' in answer ? answer : { claims: [], known: [] }
    for (const claim of claims.claims) {
      const about = said.claims.find((one) => one.id === claim.id)
      if (!about) out.unchecked++
      else if (about.pieces?.length) {
        out.holds++
        for (const { name, code } of about.pieces) {
          const piece = claim.pieces?.find((one) => one.name === name)
          if (!piece) continue
          const one = pieceClaim(claim.steps.at(-1)!.file, piece)
          const kind = profile.kindOf(one.kind)
          out.findings.push({
            area: profile.area, ...(kind ? { kind } : {}), cwe: [], key: `${searchId}:${claim.id}:${piece.line}`, severity: one.severity, confidence: about.certainty ?? one.certainty, title: one.title, amount: one.amount ?? null,
            description: about.why ? `${one.why}\n\n${about.why}` : one.why, steps: [], proposal: null, path: one.steps[0]!.file, startLine: piece.line, code,
          })
        }
      } else if (!about.holds) out.disproved++
      else {
        out.holds++
        const steps = about.steps.length > 0 ? about.steps : claim.steps
        const place = steps.at(-1)!
        const kind = profile.kindOf(claim.kind)
        const amount = (profile.hasAmounts || profile.amountOf ? (about.amount ?? claim.amount) : null) ?? null
        const isListed = !readsParts(profile)
        out.findings.push({
          area: profile.area, ...(kind ? { kind } : {}), cwe: claim.cwe, key: `${searchId}:${claim.id}`, severity: (isListed ? null : about.severity) ?? claim.severity, confidence: about.certainty ?? claim.certainty, title: claim.title, amount,
          // where a program lists the code, what the agent adds is where it looked for users
          description: isListed && about.why ? `${claim.why}\n\n${about.why}` : claim.why, steps: isListed ? [] : steps.map(stepText),
          proposal: claim.proposal || null, path: place.file, startLine: place.line, code: about.code,
        })
      }
    }
    for (const finding of claims.known) {
      const about = said.known.find((one) => one.id === finding.id)
      if (!about || about.state === 'unsure') continue
      out.lookedFor.push(finding.findingId)
      if (about.state === 'open') out.known.push({ findingId: finding.findingId, at: about.at, code: about.code })
    }
  }
  return out
}

async function ended(env: Pick<SearchEnv, 'audit' | 'logger' | 'metrics'>, tx: OrgTx, row: SearchRow, status: 'stopped' | 'completed' | 'failed', reason: CodeSearchReason | null, at: Date, numbers: Record<string, number>): Promise<void> {
  await leaveLine(tx, codeSearchSubject(row.id), at)
  await callNext(tx, row.id, at)
  const [cost] = await tx.named('code_search.cost_in_all')<{ usd: number }>`select cost_usd::float8 as usd from code_searches where org_id = ${tx.orgId} and id = ${row.id}`
  await env.audit.record(
    {
      action: 'code_search.ended', orgId: tx.orgId, actor: SEARCH_ACTOR, target: { type: 'code_search', id: row.id }, outcome: 'success',
      details: { repository_id: row.repositoryId, search: row.search, scope: row.scope, status, ...(reason ? { reason } : {}), ...numbers, cost_usd: cost?.usd ?? row.costUsd },
    },
    tx,
  )
  env.metrics?.searches.inc({ search: row.search, scope: row.scope, status, reason: reason ?? 'none' })
  env.logger.info('The work of a search is over', { event: 'code_search.ended', org_id: row.orgId, search_id: row.id, status, ...(reason ? { reason } : {}), step: row.step, cost_usd: cost?.usd ?? row.costUsd, ...numbers })
}
