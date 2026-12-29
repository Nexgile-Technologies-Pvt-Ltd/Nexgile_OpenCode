/**
 * DFT-1: a project's differences as one reader may see them (docs/specs/drift-checks.md, "Differences").
 *
 * Everyone who reads the project's documents reads its differences. What stands in the code is there only for who may open
 * the repository: while the organisation lets people see code by their own access at the Git host (BRN-4), and neither for
 * somebody with a role on parts of the project (SGN-7) nor for its guest (SGN-10), whom no repository belongs to. They read
 * "in the code" (`readable: false`), without the extract, its path, the value and what the agent wrote about it. A document
 * outside a reader's parts is not in the rows that they read, and the side it stands for is there as `readable: false`.
 */
import type { OrgTx } from '@nexgile/db'
import { DIFFERENCE_LIMITS, type Difference, type DifferenceDocument, type DifferencePlace, type DifferencePlan } from '@nexgile/platform-client'
import type { z } from 'zod'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { approvedTextChanged } from '../../specs/approvals.ts'
import { deciderName } from '../../specs/decider-names.ts'
import { pointDocuments } from '../../specs/open-points/store.ts'
import { commitPage, filePage, pullRequestPage } from '../../specs/repo-sync/host-pages.ts'
import { unreadJson } from '../../specs/repo-sync/unread.ts'
import type { SpecsAction } from '../../specs/authz.ts'
import { readDriftSettings } from '../settings.ts'
import { nextStep } from './asked-too.ts'
import { reportOf } from './changes.ts'
import type { DifferencesEnv } from './env.ts'
import { repositoriesOf } from './repositories.ts'
import { EITHER, RIGHT_FOR } from './rights.ts'
import { asksOf, findingsOf, placesOf, waitingOf, type AskRow, type DifferenceRow, type PlaceRow } from './store.ts'
import { whoFits } from './who.ts'
import { changesOf, draftsOf, workOf } from './work-view.ts'

export interface DifferenceReader {
  actions: ReadonlySet<SpecsAction>
  /** The reader and the people they stand in for (SGN-8). */
  me: readonly string[]
  /** The Git repositories (lower-case ids) whose code they may read; null: every one of the project; none for a role on parts and for a guest. */
  repositories: ReadonlySet<string> | null
  /** They have a role on parts of the project: a side that is not in their rows is in another part. */
  isForParts: boolean
  /** A guest of the project. */
  isGuest: boolean
}

/** What only the page of one difference has. */
export interface DifferencePage {
  planOf(row: DifferenceRow): Promise<z.input<typeof DifferencePlan>>
  mayTakeTests(): Promise<boolean>
  /** People's words that a passage names as where it comes from: a decision that the code may not know of. */
  namedOf(place: { documentId: string; anchor: string }): Promise<DifferencePlace['named']>
  /** The organisation has what "it must stay" (must-stay.ts) becomes. */
  hasOddities: boolean
  /** For who is asked too next (asked-too.ts). */
  deputies: DifferencesEnv['deputies']
  now: number
}

export async function namesOf(tx: OrgTx, ids: ReadonlyArray<string | null>): Promise<Map<string, string | null>> {
  const wanted = [...new Set(ids.flatMap((id) => id ?? []))]
  if (wanted.length === 0) return new Map()
  const rows = await tx.named('drift.differences.names')<{ id: string; name: string | null }>`select id, left(display_name, 200) as name from users where id = any(${uuidArray(wanted)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r.name]))
}

export async function itemsOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, NonNullable<Difference['item']>>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('drift.differences.items')<NonNullable<Difference['item']>>`
    select i.id, p.key || '-' || i.number as key, i.title, i.status from work_items i join spec_projects p on p.org_id = i.org_id and p.id = i.project_id
    where i.org_id = ${tx.orgId} and i.id = any(${uuidArray([...new Set(ids)])}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}

/** Who approved the documents as they are now: the last approval of each, and how many others. None when the text changed since. */
async function agreedOf(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, z.input<typeof DifferencePlace>['agreed']>> {
  if (documentIds.length === 0) return new Map()
  const rows = await tx.named('drift.differences.agreed')<{ documentId: string; userId: string | null; name: string | null; at: Date; others: number }>`
    select distinct on (d.id) d.id as "documentId", a.user_id as "userId", ${deciderName(tx, tx.fragment`u.display_name`, tx.fragment`a.user_id`)} as name, a.created_at as at, (count(*) over (partition by d.id) - 1)::int as others
    from spec_documents d join spec_phase_approvals a on a.org_id = d.org_id and a.spec_id = d.spec_id and a.phase = d.kind and a.withdrawn_at is null left join users u on u.id = a.user_id
    where d.org_id = ${tx.orgId} and d.id = any(${uuidArray([...new Set(documentIds)])}::uuid[]) and not ${approvedTextChanged(tx)}
    order by d.id, a.created_at desc, a.id desc`
  return new Map(rows.map((r) => [r.documentId, { by: { userId: r.userId, name: r.name }, at: iso(r.at), others: r.others }]))
}

/** The oddities that keep the code of these differences as it is. */
async function odditiesOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, NonNullable<Difference['mustStay']>>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('drift.differences.oddities')<{ id: string; number: number; title: string }>`select id, number, title from open_points where org_id = ${tx.orgId} and id = any(${uuidArray([...new Set(ids)])}::uuid[])`
  return new Map(rows.map(({ id, ...p }) => [id, p]))
}

async function numbersOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('drift.differences.numbers')<{ id: string; number: number }>`select id, number from drift_differences where org_id = ${tx.orgId} and id = any(${uuidArray([...new Set(ids)])}::uuid[])`
  return new Map(rows.map((r) => [r.id, r.number]))
}

/** Who is asked too next, and when, for those that wait: on the page of one difference only. */
async function nextSteps(tx: OrgTx, projectId: string, page: DifferencePage | undefined, rows: readonly DifferenceRow[], asks: ReadonlyMap<string, AskRow[]>): Promise<Map<string, { userId: string | null; name: string | null; afterDays: number; at: Date }>> {
  const out = new Map<string, { userId: string | null; name: string | null; afterDays: number; at: Date }>()
  const days = page && rows.length > 0 ? await readDriftSettings(tx, projectId) : null
  if (!page || !days) return out
  const fits = await whoFits(tx, projectId, rows.map((r) => r.id))
  for (const row of rows) {
    const step = await nextStep(tx, page, row, days, fits, asks.get(row.id) ?? [], page.now)
    if (step) out.set(row.id, { ...step, name: step.userId ? (fits.deciders.get(step.userId)?.name ?? null) : null })
  }
  return out
}

const iso = (d: Date) => new Date(d).toISOString()
const HIDDEN = { readable: false, says: null, value: null, gone: false, document: null, anchor: null, heading: null, code: null, since: null, by: null, agreed: null } as const

/**
 * These differences for the reader, in the order of `rows`. `page`: for the page of one difference, which also says what the answers would
 * do, and which texts the agent has for tests.
 */
export async function differencesFor(tx: OrgTx, projectId: string, rows: readonly DifferenceRow[], reader: DifferenceReader, page?: DifferencePage): Promise<z.input<typeof Difference>[]> {
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.id)
  const places = await placesOf(tx, ids)
  const all = [...places.values()].flat()
  const work = await workOf(tx, rows, page !== undefined)
  const changed = [...work.jobs.values()].flatMap(({ result }) => [...(reportOf(result).documents ?? []), ...(reportOf(result).left ?? [])].map((d) => d.documentId))
  const documents = await pointDocuments(tx, [...all.flatMap((p) => p.documentId ?? []), ...rows.flatMap((r) => [r.endedDocumentId, r.responsibleDocumentId].flatMap((id) => id ?? [])), ...changed])
  const agreed = await agreedOf(tx, all.flatMap((p) => (p.documentId && documents.has(p.documentId) ? [p.documentId] : [])))
  const repositories = await repositoriesOf(tx, projectId, [...all.flatMap((p) => p.repositoryId ?? []), ...rows.flatMap((r) => [r.prRepositoryId, r.endedRepositoryId].flatMap((id) => id ?? []))])
  const asks = await asksOf(tx, ids)
  const names = await namesOf(tx, [...all.map((p) => p.byUserId), ...rows.flatMap((r) => [r.responsibleId, r.responsibleBy, r.askedId, r.askedBy, r.decidedBy]), ...[...asks.values()].flat().map((a) => a.userId)])
  const findings = await findingsOf(tx, ids)
  const items = await itemsOf(tx, rows.flatMap((r) => r.workItemId ?? []))
  const drafts = await draftsOf(tx, rows.flatMap((r) => r.workItemId ?? []))
  const others = await numbersOf(tx, rows.flatMap((r) => r.sameAs ?? []))
  const oddities = reader.isForParts || reader.isGuest ? new Map<string, never>() : await odditiesOf(tx, rows.flatMap((r) => r.openPointId ?? []))
  const waiting = await waitingOf(tx, projectId, ids, reader.me)
  const named = new Map<PlaceRow, DifferencePlace['named']>()
  if (page && !reader.isGuest) for (const p of all) if (p.documentId && p.anchor && p.goneAt === null && documents.has(p.documentId)) named.set(p, await page.namedOf({ documentId: p.documentId, anchor: p.anchor }))

  const person = (userId: string | null) => ({ userId, name: userId ? (names.get(userId) ?? null) : null })
  const mayOpen = (repositoryId: string | null) => reader.repositories === null || (repositoryId !== null && reader.repositories.has(repositoryId.toLowerCase()))
  const documentOf = (id: string | null): z.input<typeof DifferenceDocument> | null => {
    const d = id ? documents.get(id) : undefined
    return d ? { id: d.id, kind: d.kind, name: d.name, title: d.title, specSlug: d.specSlug, specTitle: d.specTitle } : null
  }
  const placeFor = (p: PlaceRow): z.input<typeof DifferencePlace> => {
    const change = p.kind === 'code' && p.goneAt === null ? (p.change ?? null) : null
    // a commit that came without a pull request says itself who wrote it, and when
    const isPushed = change !== null && !p.byUserId && !p.byName
    const by = p.byUserId ? person(p.byUserId) : p.byName ? { userId: null, name: p.byName } : isPushed && change.author ? { userId: null, name: change.author } : null
    const since = isPushed && change.at ? new Date(change.at) : p.since
    const own = { kind: p.kind, position: p.position, readable: true, says: p.says, value: p.value, since: since ? iso(since) : null, by }
    if (p.kind !== 'code') {
      const document = documentOf(p.documentId)
      return { ...own, gone: p.goneAt !== null || document === null, document, anchor: p.anchor, heading: p.anchorText, code: null, agreed: (document && agreed.get(document.id)) ?? null, ...(named.get(p) ? { named: named.get(p) } : {}) }
    }
    if (!mayOpen(p.repositoryId)) return { kind: p.kind, position: p.position, ...HIDDEN }
    const repo = p.repositoryId ? repositories.get(p.repositoryId) : undefined
    const at = { path: p.path!, commit: p.commit!, from: p.lineFrom!, to: p.lineTo! }
    return {
      ...own,
      gone: p.goneAt !== null || !repo?.isConnected,
      document: null,
      anchor: null,
      heading: null,
      agreed: null,
      code: { ...(change ? { change: { commit: change.commit, url: repo ? commitPage(repo, change.commit) : null, words: change.words } } : {}), repositoryId: p.repositoryId, repository: repo?.fullName ?? null, provider: repo?.provider ?? null, commit: at.commit, path: at.path, lineFrom: at.from, lineTo: at.to, url: repo ? filePage(repo, at) : null, unread: repo?.isConnected ? unreadJson(repo) : null },
    }
  }

  const plans = new Map<string, z.input<typeof DifferencePlan>>()
  for (const r of page ? rows : []) {
    if ((r.state !== 'open' && r.state !== 'asked') || !EITHER.some((a) => reader.actions.has(a))) continue
    plans.set(r.id, await page!.planOf(r))
  }
  // it follows from rows that somebody of a part of the project, or a guest, does not see
  const steps = await nextSteps(tx, projectId, page, reader.isForParts || reader.isGuest ? [] : rows.filter((r) => waiting.has(r.id)), asks)

  const nextOf = (r: DifferenceRow): z.input<typeof Difference>['next'] => {
    const step = steps.get(r.id)
    return step ? { person: step.userId ? { userId: step.userId, name: step.name } : null, afterDays: step.afterDays, at: iso(step.at) } : null
  }

  const mayTakeTests = page !== undefined && [...work.versions].length > 0 && (await page.mayTakeTests())

  return rows.map((r) => {
    const own = places.get(r.id) ?? []
    const changes = changesOf(r, own, work, documentOf)
    const sides = own.map(placeFor)
    // sides that are in no row: outside the reader's parts, else of a document that was deleted for good
    const left = own.map((p) => p.kind)
    const missing = r.sides.filter((kind) => {
      const i = left.indexOf(kind)
      if (i >= 0) left.splice(i, 1)
      return i < 0
    })
    const hidden = missing.map((kind) => ({ kind, position: null, ...HIDDEN, ...(reader.isForParts ? {} : { readable: true, gone: true }) }))
    const isWhole = hidden.every((s) => s.readable) && sides.every((s) => s.readable)
    const pr = r.prRepositoryId ? repositories.get(r.prRepositoryId) : undefined
    const mayOpenPr = mayOpen(r.prRepositoryId)
    const ended = r.endedRepositoryId ? repositories.get(r.endedRepositoryId) : undefined
    const can = (actions: readonly SpecsAction[]) => actions.some((a) => reader.actions.has(a))
    const isOpen = r.state === 'open' || r.state === 'asked'
    const waits = waiting.get(r.id)
    return {
      id: r.id,
      number: r.number,
      question: r.question,
      state: r.state,
      waits: waits !== undefined,
      waitsForMe: waits?.mine ?? false,
      beforeMerge: r.beforeMerge,
      since: iso(r.since),
      pullRequest: r.prNumber === null ? null : { number: r.prNumber, url: pr && mayOpenPr ? pullRequestPage(pr, r.prNumber) : null, title: mayOpenPr ? r.prTitle : null, author: r.prAuthor, mergedAt: r.prMergedAt ? iso(r.prMergedAt) : null },
      places: [...sides, ...hidden].slice(0, 5),
      responsible: r.responsibleId ? { ...person(r.responsibleId), why: r.responsibleWhy, document: documentOf(r.responsibleDocumentId), at: r.responsibleAt ? iso(r.responsibleAt) : null, by: r.responsibleBy ? person(r.responsibleBy) : null, words: r.responsibleWords } : null,
      askedToo: (asks.get(r.id) ?? []).slice(0, DIFFERENCE_LIMITS.askedToo).map((a) => ({ person: person(a.userId), why: a.why, at: iso(a.at) })),
      next: nextOf(r),
      opinion: r.opinionSide ? { side: r.opinionSide, reason: isWhole ? r.opinionReason : null } : null,
      asked: r.askedAt ? { person: person(r.askedId), by: person(r.askedBy), at: iso(r.askedAt), words: r.askedWords } : null,
      decision: r.decidedAt ? { by: person(r.decidedBy), at: iso(r.decidedAt), reason: r.decideReason, right: r.rightPosition } : null,
      item: r.workItemId ? (items.get(r.workItemId) ?? null) : null,
      mustStay: r.openPointId ? (oddities.get(r.openPointId) ?? null) : null,
      test: r.workItemId ? (drafts.get(r.workItemId) ?? null) : null,
      suggestions: r.suggestionIds,
      changes,
      plan: plans.get(r.id) ?? null,
      openedAgain: isOpen && r.reopenedBy && r.reopenedAt ? { by: r.reopenedBy, at: iso(r.reopenedAt), problem: r.changesProblem } : null,
      ended: r.endedAt
        ? {
            at: iso(r.endedAt),
            why: r.endedWhy!,
            commit: mayOpen(r.endedRepositoryId) ? r.endedCommit : null,
            commitUrl: ended && r.endedCommit && mayOpen(r.endedRepositoryId) ? commitPage(ended, r.endedCommit) : null,
            document: documentOf(r.endedDocumentId),
            revision: r.endedRevision,
            sameAs: r.sameAs ? (others.get(r.sameAs) ?? null) : null,
          }
        : null,
      findings: (findings.get(r.id) ?? []).map((f) => ({ by: f.by, at: iso(f.at), person: f.person, pullRequest: f.prNumber, commit: isWhole ? f.commit : null })),
      may: {
        codeWrong: isOpen && can(RIGHT_FOR.code_wrong),
        textWrong: isOpen && can(RIGHT_FOR.text_wrong),
        notADifference: isOpen && can(RIGHT_FOR.not_a_difference),
        mustStay: isOpen && page?.hasOddities === true && !reader.isForParts && !reader.isGuest && can(RIGHT_FOR.not_a_difference) && can(['document.edit']) && sides.some((s) => s.kind === 'code' && s.readable && !s.gone),
        ask: isOpen && can(EITHER),
        handOver: r.state !== 'gone' && r.state !== 'not_a_difference' && can(EITHER),
        reopen: r.state !== 'open' && !(r.state === 'gone' && r.endedWhy !== 'agree') && can(EITHER),
        again:
          !r.beforeMerge &&
          ((r.state === 'code_wrong' && r.workItemId === null && can(RIGHT_FOR.code_wrong)) ||
            ((r.state === 'text_wrong' || r.state === 'code_wrong') && !reader.isForParts && !reader.isGuest && (changes?.status === 'failed' || changes?.outdated === true) && can(RIGHT_FOR[r.state]))),
        takeTests: mayTakeTests && (r.state === 'text_wrong' || r.state === 'code_wrong' || r.state === 'gone') && changes?.tests.some((x) => x.state === 'waiting') === true,
      },
      version: r.version,
      updatedAt: iso(r.updatedAt),
    }
  })
}
