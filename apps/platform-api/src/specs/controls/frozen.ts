/**
 * The controls of a frozen release (SCP-7 step 6): what each list of controls of the project said in the moment of the
 * freeze, and the chain of every control, as entries of the release's record (`spec_release_records`: `controlLists` and
 * `controls`). The export for an auditor is made from them alone (`auditor-export.ts`), so it is the same whenever it is
 * made, whatever happened to the list, its answers, tests and proofs since.
 *
 * - Only a release of the whole project has them: what proves a control can stand in any document of it.
 * - They do not depend on who freezes. A list for named people (SCP-2) is recorded too, and shown to nobody who may not
 *   open it now. When it is deleted meanwhile, its people are not known any more, and it is shown to nobody.
 * - People are recorded by their id. Their names are read when somebody asks, as everywhere in a release.
 */
import type { OrgTx } from '@nexgile/db'
import type { Control, ControlCounts, ControlReason, ControlState, ReleaseControlList } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { newestLists, type ListRow } from '../demands/store.ts'
import { countStates, wholeList } from './page.ts'

/** Controls of one row of the record. */
const PART = 200

export interface RecordedList {
  id: string
  name: string
  edition: number
  editionStartedAt: string
  sourceUrl: string | null
  sourceOn: string | null
  isOrganisations: boolean
  /** It was for named people alone, or read from a file that was. */
  isLimited: boolean
  counts: ControlCounts
}

export interface RecordedTest {
  key: string
  title: string
  /** The version of the test case that was run last; null: never. */
  version: number | null
  result: 'pass' | 'fail' | 'blocked' | null
  at: string | null
  by: string | null
}

export interface RecordedRequirement {
  documentId: string
  revision: number
  title: string
  anchor: string
  text: string
  /** The sentence of it that led to the control, when its words are a title. */
  quote: string | null
  tested: Control['requirements'][number]['tested']
  /** How many Active test cases check it; `tests` names the first ones. */
  testCases: number
  tests: RecordedTest[]
  by: string | null
  at: string
}

export interface RecordedProof {
  kind: Control['proofs'][number]['kind']
  title: string
  url: string | null
  document: { id: string; title: string; revision: number } | null
  file: { name: string; sha256: string } | null
  goodUntil: string
  isEnded: boolean
  isThere: boolean
  by: string | null
  at: string
}

export interface RecordedControl {
  listId: string
  id: string
  number: string | null
  title: string | null
  text: string
  kind: string
  state: ControlState
  reasons: ControlReason[]
  owner: string | null
  notRelevant: { by: 'project' | 'organisation'; reason: string; userId: string | null; at: string | null } | null
  requirements: RecordedRequirement[]
  proofs: RecordedProof[]
}

const uuids = (ids: Iterable<string>) => `{${[...new Set(ids)].join(',')}}`

/** Reads as nobody, so that no list is left out because the person who freezes may not open it (0257_contract_scope.sql). */
async function asNobody<T>(tx: OrgTx, read: () => Promise<T>): Promise<T> {
  const [who] = await tx.named('specs.controls.who')<{ id: string }>`select coalesce(current_setting('app.user_id', true), '') as id`
  await tx.named('specs.controls.as_nobody')`select set_config('app.user_id', '', true)`
  // when this throws, the transaction is over, and the setting with it
  const out = await read()
  await tx.named('specs.controls.as_person')`select set_config('app.user_id', ${who!.id}, true)`
  return out
}

/** What a page of controls does not tell and an auditor asks: who linked a requirement, who recorded a result, and in which version. */
interface Beside {
  links: Map<string, { by: string | null; at: Date }>
  results: Map<string, { by: string | null; version: number }>
  revisions: Map<string, number>
  sums: Map<string, string>
}

async function besideOf(tx: OrgTx, controls: readonly Control[]): Promise<Beside> {
  const requirements = controls.flatMap((c) => c.requirements)
  const tests = requirements.flatMap((r) => r.tests ?? []).filter((t) => t.runId !== null)
  const proofs = controls.flatMap((c) => c.proofs)
  const links = await tx.named('specs.controls.link_people')<{ id: string; by: string | null; at: Date }>`
    select id, decided_by as by, coalesce(decided_at, created_at) as at from demand_requirements where org_id = ${tx.orgId} and id = any(${uuids(requirements.map((r) => r.linkId))}::uuid[])`
  const results = await tx.named('specs.controls.result_people')<{ caseId: string; runId: string; by: string | null; version: number }>`
    select case_id as "caseId", run_id as "runId", coalesce(tester_id, recorded_by) as by, case_version as version from test_executions
    where org_id = ${tx.orgId} and case_id = any(${uuids(tests.map((t) => t.caseId))}::uuid[]) and run_id = any(${uuids(tests.map((t) => t.runId!))}::uuid[])`
  const documentIds = [...controls.flatMap((c) => c.demand.requirements.map((r) => r.documentId)), ...proofs.flatMap((p) => p.document?.id ?? [])]
  const revisions = await tx.named('specs.controls.revisions')<{ id: string; revision: number }>`
    select id, revision::int as revision from spec_documents where org_id = ${tx.orgId} and id = any(${uuids(documentIds)}::uuid[])`
  const sums = await tx.named('specs.controls.file_sums')<{ id: string; sha256: string }>`
    select id, sha256 from spec_attachments where org_id = ${tx.orgId} and id = any(${uuids(proofs.flatMap((p) => p.file?.id ?? []))}::uuid[])`
  return {
    links: new Map(links.map((l) => [l.id, l])),
    results: new Map(results.map((r) => [`${r.caseId} ${r.runId}`, r])),
    revisions: new Map(revisions.map((r) => [r.id, r.revision])),
    sums: new Map(sums.map((s) => [s.id, s.sha256])),
  }
}

function recorded(listId: string, c: Control, beside: Beside): RecordedControl {
  const places = new Map(c.demand.requirements.map((r) => [r.id, r]))
  return {
    listId,
    id: c.demand.id,
    number: c.demand.number,
    title: c.demand.title,
    text: c.demand.text,
    kind: c.demand.kind,
    state: c.state,
    reasons: c.reasons,
    owner: c.demand.ownerUserId,
    notRelevant: c.notRelevant && { by: c.notRelevant.by, reason: c.notRelevant.reason, userId: c.notRelevant.userId, at: c.notRelevant.at },
    requirements: c.requirements.flatMap((r): RecordedRequirement[] => {
      const place = places.get(r.linkId)
      const link = beside.links.get(r.linkId)
      if (!place || !link) return []
      return [
        {
          documentId: place.documentId,
          revision: beside.revisions.get(place.documentId) ?? 0,
          title: place.title,
          anchor: place.anchor,
          text: place.text,
          quote: place.quote,
          tested: r.tested,
          testCases: r.testCases,
          tests: (r.tests ?? []).map((t) => {
            const result = t.runId === null ? undefined : beside.results.get(`${t.caseId} ${t.runId}`)
            return { key: t.key, title: t.title, version: result?.version ?? null, result: t.result, at: t.resultAt, by: result?.by ?? null }
          }),
          by: link.by,
          at: link.at.toISOString(),
        },
      ]
    }),
    proofs: c.proofs.map((p) => ({
      kind: p.kind,
      title: p.title,
      url: p.url,
      document: p.document && { id: p.document.id, title: p.document.title, revision: beside.revisions.get(p.document.id) ?? 0 },
      file: p.file && { name: p.file.name, sha256: beside.sums.get(p.file.id) ?? '' },
      goodUntil: p.goodUntil,
      isEnded: p.isEnded,
      isThere: p.isThere,
      by: p.createdBy,
      at: p.createdAt,
    })),
  }
}

/** Whether each list, or another one made from a file of it, is for named people alone. */
async function limitedOf(tx: OrgTx, lists: readonly ListRow[]): Promise<Set<string>> {
  const rows = await tx.named('specs.controls.limited_lists')<{ id: string }>`
    select l.id from demand_lists l where l.org_id = ${tx.orgId} and l.id = any(${uuids(lists.map((l) => l.id))}::uuid[])
      and (l.is_limited or exists (select 1 from demand_lists o where o.org_id = l.org_id and o.is_limited and o.file_ids && l.file_ids))`
  return new Set(rows.map((r) => r.id))
}

/** Records the controls of a project that is being frozen, inside that transaction (`releases/freeze.ts`); how many. */
export async function recordControls(tx: OrgTx, release: { id: string; projectId: string }, today: string): Promise<number> {
  return asNobody(tx, async () => {
    // the oldest first, so that the lists stand in one order in every release
    const lists = (await newestLists(tx, release.projectId, 'regulation')).reverse()
    if (lists.length === 0) return 0
    const limited = await limitedOf(tx, lists)
    const heads: RecordedList[] = []
    let part = 0
    let recordedControls = 0
    const insert = (section: 'controlLists' | 'controls', at: number, entries: readonly (RecordedList | RecordedControl)[]) => tx.named('specs.controls.record')`
      insert into spec_release_records (org_id, release_id, section, part, entries) values (${tx.orgId}, ${release.id}, ${section}, ${at}, (${{ v: entries }}::jsonb) -> 'v')`
    for (const list of lists) {
      const states: Array<{ state: ControlState }> = []
      for await (const controls of wholeList(tx, list, today, PART)) {
        const beside = await besideOf(tx, controls)
        await insert('controls', part++, controls.map((c) => recorded(list.id, c, beside)))
        states.push(...controls.map(({ state }) => ({ state })))
      }
      recordedControls += states.length
      heads.push({
        id: list.id,
        name: list.name,
        edition: list.edition,
        editionStartedAt: list.editionStartedAt.toISOString(),
        sourceUrl: list.sourceUrl,
        sourceOn: list.sourceOn,
        isOrganisations: list.isUsed,
        isLimited: limited.has(list.id),
        counts: countStates(states),
      })
    }
    await insert('controlLists', 0, heads)
    return recordedControls
  })
}

/** SQL: whether the person of the transaction may open the recorded list `e.entry` of the row `r` of a release's record now. */
export const recordedListIsOpen = (tx: OrgTx) => tx.fragment`((e.entry ->> 'id')::uuid <> all ((select hidden_demand_lists())::uuid[])
        and (not (e.entry ->> 'isLimited')::boolean or exists (select 1 from demand_lists l where l.org_id = r.org_id and l.id = (e.entry ->> 'id')::uuid)))`

/** The recorded lists that the person of the transaction may open now, in their order. */
export async function recordedLists(tx: OrgTx, releaseId: string): Promise<RecordedList[]> {
  const rows = await tx.named('specs.controls.recorded_lists')<{ entry: RecordedList }>`
    select e.entry from spec_release_records r cross join lateral jsonb_array_elements(r.entries) with ordinality as e(entry, n)
    where r.org_id = ${tx.orgId} and r.release_id = ${releaseId} and r.section = 'controlLists'
      and ${recordedListIsOpen(tx)}
    order by r.part, e.n`
  return rows.map((r) => r.entry)
}

export const recordedListJson = ({ id, name, edition, isOrganisations, counts }: RecordedList): ReleaseControlList => ({ listId: id, name, edition, isOrganisations, counts })

/** A recorded list with its controls in the order of the source; 404 when the release has none, or the person may not open it. */
export async function recordedControls(tx: OrgTx, releaseId: string, listId: string): Promise<{ list: RecordedList; controls: RecordedControl[] }> {
  const list = (await recordedLists(tx, releaseId)).find((l) => l.id === listId)
  if (!list) throw new ApiError('not_found')
  const rows = await tx.named('specs.controls.recorded')<{ entries: RecordedControl[] }>`
    select entries from spec_release_records where org_id = ${tx.orgId} and release_id = ${releaseId} and section = 'controls' and entries -> 0 ->> 'listId' = ${listId} order by part`
  return { list, controls: rows.flatMap((r) => r.entries) }
}
