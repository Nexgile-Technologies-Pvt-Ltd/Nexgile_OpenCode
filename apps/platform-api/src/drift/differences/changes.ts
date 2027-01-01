/**
 * DFT-4: the agent job `difference_changes`: after a person said that a text is wrong, it suggests what the documents have to say, in
 * every place that still says the old thing, and proposes the same for test cases.
 *
 * - Only an answer starts it (work.ts); the create route of agent jobs does not list the kind. One job can follow several answers.
 * - The places are found here (`oldPlaces`): what the differences name, and every other block of the project's documents and part of a
 *   test that holds an old value and is about the same. The agent reads its prompt only (`noFiles`) and answers by the numbers of the
 *   places, so nothing it was not given can change.
 * - Each place becomes a suggestion of its own on the words that change, so that a person decides one at a time and a rejected one takes
 *   no other with it. A test is no document: what it would say stays in the job's report until a person takes it (`takeTest`).
 * - When the answer was taken back in the meantime, what the job wrote is withdrawn again.
 * - DFT-6: of differences that a person answered together, those for which nothing was suggested are open again, with the code of why; all of
 *   them when the job ends without an answer. The answer for a single one stays, and its page offers to try again. Such a job changes no
 *   requirement: one that says the old thing too is named (`left`), and somebody decides it by itself.
 */
import type { OrgTx } from '@nexgile/db'
import { testCaseKey, type DifferenceTestPart } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { applyPlaceChanges } from '@nexgile/spec-model/point-changes'
import { buildDifferenceChangesPrompt, changedWords, oldPlaces, parseDifferenceChanges, type ChangedTest, type DecidedDifference, type OldPlace } from '@nexgile/spec-model/difference-changes'
import { writtenAs } from '@nexgile/spec-model/differences'
import { ApiError } from '../../http/errors.ts'
import { firstFoundForm, quoteForms } from '../../mcp/tools/quote-forms.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { planSuggestions } from '../../specs/agent-jobs/block-diff.ts'
import { AgentJobTargetGone, invalidTarget, writeBlockSuggestions } from '../../specs/agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../../specs/agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind, type AgentJobsEnv } from '../../specs/agent-jobs/service.ts'
import type { AgentJobRow } from '../../specs/agent-jobs/store.ts'
import { authorizeSpecs, type SpecsActor } from '../../specs/authz.ts'
import { makeSuggestion, withdrawSuggestion, type SuggestionActor } from '../../specs/suggestions.ts'
import { updateTestCase } from '../../testing/service.ts'
import { readCase } from '../../testing/store.ts'
import { askToSettle } from './queue.ts'
import { otherPlacesOf } from './sides.ts'
import { changed, openAgain, SYSTEM } from './states.ts'
import { lockRows, readRows, textArray, type DifferenceRow, type PlaceRow } from './store.ts'
import { DIFFERENCE_CHANGES_KIND, knownOf, placeInWords, type DifferenceWorkEnv } from './work.ts'

/** Documents and tests that one job looks at; those that a difference names come first. */
const DOCUMENTS_MAX = 100
const TESTS_MAX = 200
/** `Difference.suggestions`. */
export const SUGGESTIONS_EACH = 20
const REQUIREMENT_KINDS: ReadonlySet<string> = new Set(['requirements', 'bugfix'])
/** The texts of tests that a report holds. */
const TEST_CHARS = 60_000

/** What a decision set out from: what the right side said then, to know later whether the suggestions still say it. */
interface Followed {
  id: string
  right: string | null
  /** Why the person decided so: a difference that is open again does not have it any more. */
  reason?: string
  /** The answer was that a document is right and the code is wrong; without it, that a text is wrong. */
  answer?: 'code_wrong'
}
/** What a place says, as short as it can be told. */
export const sayingOf = (p: Pick<PlaceRow, 'says' | 'value'>): string | null => p.value ?? p.says
export interface MadeSuggestion {
  id: string
  documentId: string
  differences: string[]
}
export interface TestProposal {
  caseId: string
  key: string
  title: string
  version: number
  differences: string[]
  changes: Array<{ part: DifferenceTestPart; step: number | null; was: string; now: string }>
  taken: boolean
}
/** The job's report (`agent_jobs.result`). */
export interface DifferenceChangesReport {
  kind: typeof DIFFERENCE_CHANGES_KIND
  counts: Record<string, number>
  differences?: Followed[]
  /** The documents with a place that says the old thing, by the difference. */
  documents?: Array<{ documentId: string; differences: string[] }>
  made?: MadeSuggestion[]
  /** `isRequirement`: left because a requirement is not changed in a group; `why` is empty then. */
  left?: Array<{ documentId: string; differences: string[]; why: string; isRequirement?: true }>
  tests?: TestProposal[]
  /** A person answered them together (together.ts). */
  together?: true
  /** The retention of agent jobs took everything but the counts. */
  cleared?: true
}
export const reportOf = (result: Record<string, unknown> | null): Partial<DifferenceChangesReport> => (result ?? {}) as Partial<DifferenceChangesReport>
/** The suggestions that a job made for a difference. */
export const madeFor = (report: Partial<DifferenceChangesReport>, row: Pick<DifferenceRow, 'id' | 'suggestionIds'>): string[] => (report.cleared ? row.suggestionIds : (report.made ?? []).flatMap((m) => (m.differences.includes(row.id) ? [m.id] : [])))

// ---- what has to change ----

interface TextRow {
  id: string
  specId: string | null
  kind: SpecDocumentKind
  title: string
  markdown: string
  revision: number
}
interface TestRow extends ChangedTest {
  id: string
  version: number
  isLinked: boolean
}
interface ToChange {
  rows: DifferenceRow[]
  values: Followed[]
  differences: DecidedDifference[]
  documents: TextRow[]
  tests: TestRow[]
  places: OldPlace[]
  /** Places in requirements that say the old thing too, which an answer for several does not change. */
  notTogether: OldPlace[]
}

const lower = (tx: OrgTx, column: ReturnType<OrgTx['fragment']>, values: readonly string[]) => tx.fragment`exists (select 1 from unnest(${textArray(tx, values)}) v (w) where strpos(lower(${column}), v.w) > 0)`

/** The documents that the differences name, then the project's others that hold one of these. A decision's record, a contract, a skill and a file of knowledge say what they said. */
async function documentsWith(tx: OrgTx, projectId: string, named: readonly string[], words: readonly string[], only: readonly string[] | null): Promise<TextRow[]> {
  return tx.named('drift.differences.documents_with')<TextRow>`
    select d.id, d.spec_id as "specId", d.kind, case when s.id is null then d.title else s.title || ': ' || d.title end as title, d.markdown, d.revision::float8 as revision
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)
      and (${only === null}::boolean or d.id = any(${uuidArray(only ?? [])}::uuid[]))
      and (d.id = any(${uuidArray(named)}::uuid[])
        or (d.kind not in ('contract', 'knowledge', 'skill') and d.design_scope is distinct from 'decision' and ${lower(tx, tx.fragment`d.markdown`, words)}))
    order by d.id = any(${uuidArray(named)}::uuid[]) desc,
      coalesce(d.spec_id in (select n.spec_id from spec_documents n where n.org_id = d.org_id and n.id = any(${uuidArray(named)}::uuid[])), false) desc, d.updated_at desc, d.id
    limit ${DOCUMENTS_MAX}`
}

/** Test cases that hold one of these, or check a criterion that a difference names. */
async function testsWith(tx: OrgTx, projectId: string, criteria: ReadonlyArray<{ specId: string; id: string }>, words: readonly string[]): Promise<TestRow[]> {
  const rows = await tx.named('drift.differences.tests_with')<Omit<TestRow, 'key'> & { number: number }>`
    with own as (select c.id, c.number, c.title, c.description, c.preconditions, c.steps, c.version,
        exists (select 1 from test_case_criteria k join unnest(${uuidArray(criteria.map((c) => c.specId))}::uuid[], ${textArray(tx, criteria.map((c) => c.id))}) n (spec_id, criterion_id) on n.spec_id = k.spec_id and n.criterion_id = k.criterion_id
          where k.org_id = c.org_id and k.case_id = c.id) as is_linked
      from test_cases c where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.deleted_at is null and c.status <> 'deprecated')
    select id, number, title, description, preconditions, steps, version, is_linked as "isLinked" from own
    where is_linked or ${lower(tx, tx.fragment`title || ' ' || description || ' ' || preconditions || ' ' || steps::text`, words)}
    order by is_linked desc, number limit ${TESTS_MAX}`
  return rows.map(({ number, ...row }) => ({ ...row, key: testCaseKey(number), steps: row.steps.map((s) => ({ action: s.action, expected: s.expected })) }))
}

/** Everything that says the old thing of these differences. `only`: the documents that the person who asked saw when they answered. */
export async function whatToChange(tx: OrgTx, projectId: string, ids: readonly string[], opts: { tests: boolean; only: readonly string[] | null; together: boolean }): Promise<ToChange> {
  const rows = [...(await readRows(tx, ids)).values()].filter((r) => r.projectId === projectId && (r.state === 'text_wrong' || r.state === 'code_wrong') && !r.beforeMerge)
  const decided: Array<{ row: DifferenceRow; known: Awaited<ReturnType<typeof knownOf>>; old: ReturnType<typeof otherPlacesOf<Awaited<ReturnType<typeof knownOf>>['places'][number]>> }> = []
  for (const row of rows) {
    const known = await knownOf(tx, row)
    if (known.right) decided.push({ row, known, old: otherPlacesOf(known.right, known.places, 'text').filter((p) => p.documentId !== null && known.documents.has(p.documentId)) })
  }
  const withOld = decided.filter((d) => d.old.length > 0)
  const words = [...new Set(withOld.flatMap((d) => d.old.flatMap((p) => (p.value ? writtenAs(p.value) : []))))]
  const named = [...new Set(withOld.flatMap((d) => d.old.map((p) => p.documentId!)))]
  const documents = named.length === 0 ? [] : await documentsWith(tx, projectId, named, words, opts.only)
  const indexOf = new Map(documents.map((d, i) => [d.id, i]))
  const specs = new Set(documents.filter((d) => named.includes(d.id)).flatMap((d) => d.specId ?? []))
  const criteria = withOld.flatMap((d) => d.old.flatMap((p) => (p.specId && p.anchor && !p.anchor.startsWith('#') ? [{ specId: p.specId, id: p.anchor }] : [])))
  const tests = opts.tests && named.length > 0 ? await testsWith(tx, projectId, criteria, words) : []
  const differences = withOld.map(({ row, known, old }): DecidedDifference => {
    const right = known.right!
    return {
      number: row.number,
      question: row.question,
      right: { what: right.kind === 'code' ? 'the code' : placeInWords(right, known.documents), says: right.says, value: right.value },
      old: old.flatMap((p) => (indexOf.has(p.documentId!) ? [{ document: indexOf.get(p.documentId!)!, anchor: p.anchor!, says: p.says ?? '', value: p.value }] : [])),
      reason: row.decideReason,
    }
  })
  const { places } = oldPlaces({
    documents: documents.map((d) => ({ title: d.title, kind: d.kind, markdown: d.markdown, distance: named.includes(d.id) ? 0 : d.specId !== null && specs.has(d.specId) ? 1 : 2 })),
    tests,
    differences,
  })
  // a task that is done tells what was built then
  const isDoneTask = (p: OldPlace) => p.document !== null && documents[p.document]!.kind === 'tasks' && !p.isNamed && /^\s*[-*+]\s+\[[xX]\]/.test(p.text)
  const isRequirement = (p: OldPlace) => p.document !== null && REQUIREMENT_KINDS.has(documents[p.document]!.kind)
  const own = places.filter((p) => !isDoneTask(p))
  return { rows: withOld.map((d) => d.row), values: withOld.map((d) => ({ id: d.row.id, right: sayingOf(d.known.right!), ...(d.row.decideReason ? { reason: d.row.decideReason } : {}), ...(d.row.state === 'code_wrong' ? { answer: d.row.state } : {}) })), differences, documents, tests, places: opts.together ? own.filter((p) => !isRequirement(p)) : own, notTogether: opts.together ? own.filter(isRequirement) : [] }
}

// ---- the job ----

const idsAt = (c: Pick<ToChange, 'rows'>, place: OldPlace): string[] => place.differences.map((n) => c.rows[n]!.id)

/** The documents with a place, each with its differences. */
const documentsAt = (c: ToChange, places: readonly OldPlace[]): NonNullable<DifferenceChangesReport['documents']> =>
  c.documents.flatMap((d, i) => {
    const own = places.filter((p) => p.document === i)
    return own.length > 0 ? [{ documentId: d.id, differences: [...new Set(own.flatMap((p) => idsAt(c, p)))] }] : []
  })

/** What a suggestion says of itself: the question, and what was decided. */
function noteOf(c: ToChange, place: OldPlace): string {
  const about = place.differences.map((n) => {
    const d = c.differences[n]!
    const value = d.right.value ? ` (${d.right.value})` : ''
    return `Difference ${d.number}: ${d.question} A person decided that ${d.right.what} is right${value}.${d.reason ? ` Why: ${d.reason}` : ''}`
  })
  return about.join('\n').replace(/[ \t]+/g, ' ').slice(0, 1000)
}

const STOPS: ReadonlySet<string> = new Set(['limit_reached', 'suggestions_paused', 'feature_disabled'])

export function differenceChangesKind(envOf: () => DifferenceWorkEnv): AgentJobKind {
  return {
    kind: DIFFERENCE_CHANGES_KIND,
    automatable: false,

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      // only an answer creates it (the create route of agent jobs does not list the kind)
      if (!input.differences?.length) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.suggest', { projectId: input.projectId })
      const c = await whatToChange(tx, input.projectId, input.differences, { tests: envOf().testsOn(tx.orgId, actor.userId), only: null, together: input.together === true })
      if (c.places.length === 0) throw invalidTarget('nothing_to_change', 'No document of the project says the old thing any more.')
      return {
        specId: null,
        documentId: null,
        target: null,
        baseVersions: c.documents.slice(0, 20).map((d) => ({ documentId: d.id, revision: d.revision })),
        result: { kind: DIFFERENCE_CHANGES_KIND, counts: { places: c.places.length }, differences: c.values, documents: documentsAt(c, [...c.places, ...c.notTogether]), ...(input.together ? { together: true as const } : {}) } satisfies DifferenceChangesReport as unknown as Record<string, unknown>,
      }
    },

    async buildRequest(tx, job) {
      const report = reportOf(job.result)
      const c = await whatToChange(tx, job.projectId, (report.differences ?? []).map((d) => d.id), {
        tests: job.requestedBy !== null && envOf().testsOn(tx.orgId, job.requestedBy),
        // the dispatcher sees every part of the project: only what the person who answered could see
        only: (report.documents ?? []).map((d) => d.documentId),
        together: report.together === true,
      })
      if (c.places.length === 0) throw new AgentJobTargetGone('nothing_to_change')
      return { prompt: buildDifferenceChangesPrompt(c), context: c, noFiles: true }
    },

    async onResult(env, job, result, raw) {
      const c = raw as ToChange
      const answer = parseDifferenceChanges(result.reply, c.places)
      if (!answer) return { error: 'no_verdict', detail: 'no_difference_changes_block' }
      if (!job.requestedBy) return { error: 'target_gone', detail: 'requester_deleted' }
      if (!envOf().enabled(job.orgId)) return { error: 'feature_disabled', status: 'canceled' }
      // taken back while the agent worked: nothing it wrote is needed
      if ((await stillFollowed(env, job, c.rows.map((r) => r.id))).size === 0) return { error: 'canceled', status: 'canceled' }

      const made: MadeSuggestion[] = []
      let skipped = 0
      let stopped: string | null = null
      /** Why nothing could be suggested at a place, by the difference. */
      const refused = new Map<string, string>()
      for (const { place: at, text } of answer.places) {
        const place = c.places[at]!
        if (place.document === null) continue
        const document = c.documents[place.document]!
        if (stopped !== null) {
          skipped++
          for (const id of idsAt(c, place)) refused.set(id, stopped)
          continue
        }
        const out = await suggestPlace(env, job, result, document, place, text, noteOf(c, place))
        if ('id' in out) made.push({ id: out.id, documentId: document.id, differences: idsAt(c, place) })
        else {
          skipped++
          for (const id of idsAt(c, place)) refused.set(id, out.refused)
          if (STOPS.has(out.refused)) stopped = out.refused
        }
      }
      const left: NonNullable<DifferenceChangesReport['left']> = answer.left.flatMap(({ place, why }) => (c.places[place]!.document === null ? [] : [{ documentId: c.documents[c.places[place]!.document!]!.id, differences: idsAt(c, c.places[place]!), why }]))
      left.unshift(...documentsAt(c, c.notTogether).map((d) => ({ ...d, why: '', isRequirement: true as const })))
      const tests = proposalsOf(c, answer.places)
      const isSaid = answer.places.map((p) => c.places[p.place]!)
      await saveReport(env, job, (r) => ({ ...r, documents: documentsAt(c, [...isSaid, ...c.places.filter((p) => p.isNamed)]), made, left, tests, counts: { ...reportOf(r).counts, changed: answer.places.length, suggestions: made.length, tests: tests.length } }))
      const has = new Set([...made, ...tests].flatMap((m) => m.differences))
      const whyNot = reportOf(job.result).together ? (id: string) => (has.has(id) ? null : (refused.get(id) ?? 'nothing_written')) : () => null
      await keepSuggestions(env, job, made, whyNot, new Date(env.now()))
      if (stopped !== null && made.length === 0 && tests.length === 0) return { error: stopped === 'feature_disabled' ? 'feature_disabled' : 'too_many_pending', detail: stopped, suggestionCount: 0, skippedCount: skipped }
      return { suggestionCount: made.length, skippedCount: skipped }
    },

    async onEndedWithout(tx, job) {
      const env = envOf()
      const isTogether = reportOf(job.result).together === true
      for (const row of await lockFollowing(tx, job.id)) {
        if (row.state === 'text_wrong' && isTogether) await openAgain(tx, env.events, SYSTEM, row, 'suggestions', new Date(env.now()), { problem: job.errorCode ?? 'failed' })
        // its bug may be done already, and waited for the documents
        if (row.state === 'code_wrong') await askToSettle(tx, row.id, `ended:${job.id}`, env.now())
      }
    },
  }
}

/** Whether this job is what follows from its answer: one that ended meanwhile, with the first suggestion that somebody accepted, has the others still. */
const followsFrom = (r: Pick<DifferenceRow, 'state' | 'changesJobId'>, jobId: string): boolean => (r.state === 'text_wrong' || r.state === 'code_wrong' || r.state === 'gone') && r.changesJobId === jobId

/** The differences whose answer a job follows from, locked. */
async function lockFollowing(tx: OrgTx, jobId: string): Promise<DifferenceRow[]> {
  const ids = await tx.named('drift.differences.of_job')<{ id: string }>`select id from drift_differences where org_id = ${tx.orgId} and changes_job_id = ${jobId}`
  return [...(await lockRows(tx, ids.map((r) => r.id))).values()].filter((r) => followsFrom(r, jobId))
}

/** Those of the differences whose answer this job still follows from. */
async function stillFollowed(env: Pick<AgentJobsEnv, 'db'>, job: Pick<AgentJobRow, 'id' | 'orgId'>, ids: readonly string[]): Promise<Set<string>> {
  const rows = await env.db.withOrg(job.orgId, (tx) => readRows(tx, ids), { name: 'drift.differences.followed' })
  return new Set([...rows.values()].flatMap((r) => (followsFrom(r, job.id) ? [r.id] : [])))
}

const agentOf = (job: Pick<AgentJobRow, 'id' | 'requestedBy'>, model?: string): SuggestionActor => ({
  userId: job.requestedBy!,
  source: 'agent',
  sourceRef: `agent-job:${job.id}`,
  sourceDetails: { agentRunId: job.id, ...(model ? { model: model.slice(0, 100) } : {}) },
})

/** One suggestion on the words that change; as whole lines where those cannot be found in the document, or a line came or went. */
async function suggestPlace(env: AgentJobsEnv, job: AgentJobRow, result: Parameters<typeof writeBlockSuggestions>[2], document: TextRow, place: OldPlace, text: string, note: string): Promise<{ id: string } | { refused: string }> {
  const words = changedWords(place.text, text)
  if (words) {
    const { exact, prefix, suffix } = words
    try {
      const made = await firstFoundForm(quoteForms({ exact, ...(prefix ? { prefix } : {}), ...(suffix ? { suffix } : {}) }, words.text), (form) =>
        makeSuggestion(env.suggestions, agentOf(job, result.usage.model), job.orgId, document.id, { kind: 'replace', anchor: { quote: form.quote }, text: form.text ?? words.text, note }),
      )
      return { id: made.row.id }
    } catch (err) {
      if (!(err instanceof ApiError) || err.status >= 500) throw err
      if (STOPS.has(err.code) || err.code === 'not_found') return { refused: err.code }
    }
  }
  const plan = planSuggestions({ base: document.markdown, reply: applyPlaceChanges(document.markdown, [{ place, text }]), kind: document.kind })
  // one place is one suggestion: a second one would be for a part that nobody asked to change
  const { outcome, ids } = await writeBlockSuggestions(env, job, result, document.id, { ...plan, suggestions: plan.suggestions.slice(0, 1).map((s) => ({ ...s, note })) })
  const id = ids.find((i) => i !== null)
  if (id) return { id }
  return { refused: 'error' in outcome ? (outcome.error === 'too_many_pending' ? 'limit_reached' : outcome.error) : 'changed' }
}

/** What the answer says of test cases, one proposal for each. */
function proposalsOf(c: ToChange, answered: ReadonlyArray<{ place: number; text: string }>): TestProposal[] {
  const out = new Map<string, TestProposal>()
  let chars = 0
  for (const { place: at, text } of answered) {
    const place = c.places[at]!
    if (!place.test) continue
    chars += place.text.length + text.length
    if (chars > TEST_CHARS) break
    const test = c.tests[place.test.index]!
    const known: TestProposal = out.get(test.id) ?? { caseId: test.id, key: test.key, title: test.title, version: test.version, differences: [], changes: [], taken: false }
    known.changes.push({ part: place.test.part, step: place.test.step, was: place.text, now: text })
    known.differences = [...new Set([...known.differences, ...idsAt(c, place)])]
    out.set(test.id, known)
  }
  return [...out.values()].slice(0, 50)
}

/**
 * Writes down which suggestions belong to which difference; what belongs to none any more is withdrawn. `whyNot`: the code of why one
 * has nothing and is open again, null for one that stays as it was answered.
 */
async function keepSuggestions(env: AgentJobsEnv, job: AgentJobRow, made: readonly MadeSuggestion[], whyNot: (differenceId: string) => string | null, at: Date): Promise<void> {
  const kept = await env.db.withOrg(
    job.orgId,
    async (tx) => {
      const kept = new Set<string>()
      for (const row of await lockFollowing(tx, job.id)) {
        const problem = whyNot(row.id)
        if (problem !== null) {
          if (row.state === 'text_wrong') {
            await openAgain(tx, env.events, SYSTEM, row, 'suggestions', at, { problem })
            continue
          }
          // the answer that the code is wrong has its bug: its page says that nothing was suggested for the documents
        }
        for (const m of made) if (m.differences.includes(row.id)) kept.add(m.id)
        const own = made.filter((m) => m.differences.includes(row.id)).map((m) => m.id).slice(0, SUGGESTIONS_EACH)
        await tx.named('drift.differences.suggested')`
          update drift_differences set suggestion_ids = ${uuidArray(own)}::uuid[], ${changed(tx, at)} where org_id = ${tx.orgId} and id = ${row.id}`
        // somebody may have decided the first ones before they were known here, or finished the bug
        if (own.length > 0 || row.state === 'code_wrong') await askToSettle(tx, row.id, `made:${job.id}`, at.getTime())
      }
      return kept
    },
    { name: 'drift.differences.suggested' },
  )
  await withdrawAll(env, job, made.filter((m) => !kept.has(m.id)).map((m) => m.id))
}

/** Takes suggestions of a job back, as the agent that made them; one that somebody decided stays decided. */
export async function withdrawAll(env: Pick<AgentJobsEnv, 'suggestions'>, job: Pick<AgentJobRow, 'id' | 'orgId' | 'requestedBy'>, ids: readonly string[]): Promise<number> {
  let gone = 0
  if (!job.requestedBy) return gone
  for (const id of ids) {
    try {
      await withdrawSuggestion(env.suggestions, agentOf(job), job.orgId, id)
      gone++
    } catch (err) {
      if (!(err instanceof ApiError && ['already_decided', 'suggestion_outdated', 'not_found'].includes(err.code))) throw err
    }
  }
  return gone
}

// ---- a test case takes what was proposed ----

const refused = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })

/** A person takes over what the agent would change in one test case, as long as nobody changed that one since. Twice is once. */
export async function takeTest(tx: OrgTx, env: DifferenceWorkEnv, actor: SpecsActor, row: Pick<DifferenceRow, 'id' | 'changesJobId'>, caseId: string): Promise<void> {
  const [job] = row.changesJobId ? await tx.named('drift.differences.proposals_lock')<{ id: string; result: Record<string, unknown> | null }>`select id, result from agent_jobs where org_id = ${tx.orgId} and id = ${row.changesJobId} for no key update` : []
  const report = reportOf(job?.result ?? null)
  const proposal = report.tests?.find((t) => t.caseId === caseId && t.differences.includes(row.id))
  if (!job || !proposal) throw new ApiError('not_found')
  if (proposal.taken) return
  const test = await readCase(tx, caseId, { forUpdate: true })
  if (!test) throw new ApiError('not_found')
  if (test.version !== proposal.version) throw refused('changed', 'Somebody changed this test since. Open it and change it there.')
  const steps = test.steps.map((s) => ({ action: s.action, expected: s.expected }))
  const fields: { title?: string; description?: string; preconditions?: string } = {}
  for (const { part, step, now } of proposal.changes) {
    if (part === 'action' || part === 'expected') {
      if (steps[step ?? -1]) steps[step!]![part] = now
    } else fields[part] = now
  }
  await updateTestCase(tx, env.tests, actor, caseId, { version: test.version, ...fields, ...(proposal.changes.some((c) => c.step !== null) ? { steps } : {}) })
  await tx.named('drift.differences.proposal_taken')`
    update agent_jobs set result = ${{ ...job.result, tests: report.tests!.map((t) => (t === proposal ? { ...t, taken: true } : t)) }}::jsonb where org_id = ${tx.orgId} and id = ${job.id}`
}
