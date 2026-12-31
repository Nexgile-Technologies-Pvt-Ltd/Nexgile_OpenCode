/** A search as the page shows it (SCN-2): its stages with their numbers, its money, and what nobody read. */
import type { OrgTx } from '@nexgile/db'
import { CODE_SEARCH_LIMITS, CODE_SEARCH_OPEN, CODE_SEARCH_STAGES, type CodeSearch, type CodeSearchCounts, type CodeSearchRow, type CodeSearchStageRow, type TestCoverage } from '@nexgile/platform-client'
import type { KeptCounts } from './finish.ts'
import { profileOf, readsParts } from './profiles.ts'
import type { SearchRow, SearchStep } from './store.ts'

/** What the parts say, for a search that is not over. */
export interface Numbers {
  repositoryName: string
  personName: string | null
  /** No later search of the same kind in the repository: only this one can go on. */
  isNewest: boolean
  parts: number
  partsRead: number
  partsNotRead: number
  /** Questions of the second look, for a search in which no agent reads the parts. */
  looks: number
  looksDone: number
  looksNotRead: number
  places: number
  placesRead: number
  found: number
  toCheck: number
  checked: number
  held: number
}

export async function numbersOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, Numbers>> {
  const rows = await tx.named('code_search.numbers')<Numbers & { id: string }>`
    select s.id, r.full_name as "repositoryName", u.display_name as "personName",
      not exists (select 1 from code_searches n where n.org_id = s.org_id and n.repository_id = s.repository_id and n.search = s.search and (n.created_at, n.id) > (s.created_at, s.id)) as "isNewest", p.*
    from code_searches s join repositories r on r.org_id = s.org_id and r.id = s.repository_id left join users u on u.id = s.requested_by
      cross join lateral (
        select (count(*) filter (where step = 'follow'))::int as parts, (count(*) filter (where step = 'follow' and status = 'done'))::int as "partsRead", (count(*) filter (where step = 'follow' and status = 'not_read'))::int as "partsNotRead",
          (count(*) filter (where step = 'disprove' and places > 0))::int as looks, (count(*) filter (where step = 'disprove' and places > 0 and status = 'done'))::int as "looksDone", (count(*) filter (where step = 'disprove' and status = 'not_read'))::int as "looksNotRead",
          (coalesce(sum(places) filter (where step = 'follow'), 0))::int as places, (coalesce(sum(places) filter (where step = 'follow' and status = 'done'), 0))::int as "placesRead",
          (coalesce(sum(found) filter (where step = 'follow'), 0))::int as found, (coalesce(sum(places) filter (where step = 'disprove'), 0))::int as "toCheck",
          (coalesce(sum(places) filter (where step = 'disprove' and status = 'done'), 0))::int as checked, (coalesce(sum(found) filter (where step = 'disprove'), 0))::int as held
        from code_search_parts where org_id = s.org_id and search_id = s.id) p
    where s.org_id = ${tx.orgId} and s.id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`
  return new Map(rows.map(({ id, ...numbers }) => [id, numbers]))
}

/** Whether there is something left to go on with. */
export function canGoOn(row: SearchRow, n: Pick<Numbers, 'isNewest' | 'parts' | 'partsNotRead' | 'looks' | 'looksNotRead'>): boolean {
  const [parts, notRead] = readsParts(profileOf(row.search)) ? [n.parts, n.partsNotRead] : [n.looks, n.looksNotRead]
  return n.isNewest && (row.status === 'stopped' ? row.step === 'survey' || row.step === 'write' || parts > 0 : row.status === 'completed' && notRead > 0)
}

function stagesOf(row: SearchRow, n: Numbers): CodeSearchStageRow[] {
  const isOver = row.status === 'completed'
  const profile = profileOf(row.search)
  const { steps } = profile
  const now = steps.indexOf(row.step)
  const counts = row.counts as Partial<KeptCounts>
  const { facts } = row
  const numbers: Record<SearchStep, [done: number | null, total: number | null]> = {
    // what the program listed: ways in, and for the others the places that it marked
    survey: [facts ? (row.search === 'weaknesses' || row.search === 'barriers' ? facts.ways : (facts.marks ?? facts.places)) : null, null],
    targets: [facts?.targets ?? null, null],
    follow: !facts ? [null, null] : n.parts > 0 ? [n.placesRead, n.places] : isOver ? [facts.places, facts.places] : [0, facts.places],
    // while the parts are read, what waits for the second look is what was found so far
    disprove: !facts || now < steps.indexOf('disprove') - 1 ? [null, null] : n.toCheck > 0 ? [n.checked, n.toCheck] : isOver ? [(counts.suspicions ?? 0) - (counts.unchecked ?? 0), counts.suspicions ?? 0] : now >= steps.indexOf('disprove') ? [0, 0] : [0, readsParts(profile) ? n.found : facts.places],
    write: isOver ? [counts.holds ?? 0, null] : [null, null],
  }
  return CODE_SEARCH_STAGES[row.search].map((stage, i) => ({
    stage, state: isOver || i < now ? 'done' : i === now && (row.status === 'running' || row.status === 'stopping') ? 'works' : 'waits', done: numbers[steps[i]!][0], total: numbers[steps[i]!][1],
  }))
}

export interface Looker {
  mayWrite: boolean
  now: number
}

export function rowOf(row: SearchRow, n: Numbers, { mayWrite, now }: Looker): CodeSearchRow {
  const isOver = row.status === 'completed'
  const { notRead: notReadThen, ...kept } = row.counts as Partial<KeptCounts>
  const reads = readsParts(profileOf(row.search))
  const counts: CodeSearchCounts = {
    files: row.facts?.files ?? 0, lines: row.facts?.lines ?? 0, parts: row.facts?.parts ?? 0, partsRead: reads ? n.partsRead : n.looksDone, suspicions: n.toCheck > 0 ? n.toCheck : n.found, disproved: Math.max(0, n.checked - n.held), unchecked: 0, holds: n.held, added: 0, back: 0, gone: 0, quiet: 0,
    ...(isOver ? kept : {}),
  }
  return {
    id: row.id, repository: { id: row.repositoryId, fullName: n.repositoryName }, search: row.search, scope: row.scope, trigger: row.trigger, requestedBy: row.requestedBy ? { userId: row.requestedBy, displayName: n.personName } : null,
    branch: row.branch, commit: row.commitSha, since: row.sinceSha, status: row.status, reason: row.reason, waitsUntil: row.status === 'queued' ? (row.waitsUntil?.toISOString() ?? null) : null, stages: stagesOf(row, n),
    costUsd: row.costUsd, expectedUsd: isOver ? row.estimateUsd : row.expectedUsd, limitUsd: row.limitUsd, model: row.model,
    workedSeconds: Math.round((row.workedMs + (row.begunAt && row.holder ? Math.max(0, now - row.begunAt.getTime()) : 0)) / 1_000),
    counts, notRead: isOver ? (notReadThen ?? 0) : (reads ? n.partsNotRead : n.looksNotRead) + row.notRead.length, createdAt: row.createdAt.toISOString(), startedAt: row.startedAt?.toISOString() ?? null, finishedAt: row.finishedAt?.toISOString() ?? null,
    mayStop: mayWrite && CODE_SEARCH_OPEN.has(row.status) && row.status !== 'stopping', mayContinue: mayWrite && canGoOn(row, n),
  }
}

/** What the coverage file of the repository said when it was searched. */
export function coverageOf(row: Pick<SearchRow, 'facts' | 'startedAt'>): TestCoverage | null {
  const said = row.facts?.tests?.coverage
  return said ? { percent: said.percent, file: said.file.slice(0, 1_000), at: row.startedAt?.toISOString() ?? null } : null
}

/** With what one search alone shows. */
export async function searchJson(tx: OrgTx, row: SearchRow, looker: Looker): Promise<CodeSearch> {
  const n = (await numbersOf(tx, [row.id])).get(row.id)!
  const unread = row.status === 'completed' ? [] : await tx.named('code_search.not_read')<CodeSearch['notReadParts'][number]>`
    select left(title, 300) as title, jsonb_array_length(files) as files, coalesce(reason, 'no_answer') as why from code_search_parts
    where org_id = ${tx.orgId} and search_id = ${row.id} and step = ${readsParts(profileOf(row.search)) ? 'follow' : 'disprove'} and status = 'not_read' order by rank, n limit ${CODE_SEARCH_LIMITS.notReadShown}`
  return {
    ...rowOf(row, n, looker),
    notReadParts: [...row.notRead, ...unread].slice(0, CODE_SEARCH_LIMITS.notReadShown),
    leftOut: row.facts?.leftOut.map(({ why, files, examples }) => ({ why, files, examples: examples.slice(0, 5) })) ?? [],
    picture: row.picture ? { program: row.picture.program, callers: row.picture.callers } : null,
    notes: { file: row.facts?.notesFile ?? null, page: row.facts?.hasPageNotes ?? false },
    unknownLanguages: row.facts?.unknown?.map((name) => name.slice(0, 100)) ?? [],
    tests: row.facts?.tests ? { files: row.facts.tests.files, coverage: coverageOf(row) } : null,
  }
}
