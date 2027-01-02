/**
 * The checks routes (SPC-08 step 8): `GET /api/v1/orgs/:orgId/specs/:specId/checks` (`specs.checks.get`) and
 * `GET /api/v1/orgs/:orgId/documents/:documentId/checks` (`specs.document.checks`), `runSpecChecks` on the stored
 * Markdown with ART-23's credential check added, for people's Checks tab and for agents (SAG-01, HND-01); and
 * `GET /api/v1/orgs/:orgId/specs/:specId/traceability` (`specs.traceability.get`, step 7), the same run's
 * traceability: each criterion with the tasks that name it.
 *
 * - Rights: `specs.document.read` on the spec or the document; another organisation's id is 404.
 * - 60 calls a minute a person on each route (the 120 a minute of an MCP client or API token apply once these routes
 *   take tokens, with SAG-01 and HND-01).
 * - The project's agreed terms (DSI-4, `terms.ts`) are read for each call, so agents see the same hints about words as
 *   the web app's Checks tab.
 * - SCP-5: the criteria an active test case covers are read for each call too (`quality.ts`'s switch on), so a quality
 *   target without any proof is found here as it is in the web app.
 * - TRC-7: where the project wants a source for every requirement, the places of the requirements document that have one
 *   are read for each call, so a requirement without any is found here as in the web app.
 * - #2547: the sources whose passages can be read in two ways, as far as whoever asks may open them, so a place that chose one is found here too.
 * - SCP-11: the requirements that are "not now" are read for each call, so nobody is told that no task covers them.
 * - The result is kept per set of document revisions, terms, covered criteria, sourced places and requirements left out (`ChecksCache`): a revision is never
 *   checked twice with the same ones, and a changed document is simply a new key. Findings only, never text beyond what a finding quotes.
 * - The runs wait for a thread with no transaction open, so that many people at once leave the connections to everybody else (#1554), and
 *   whoever asks for the same documents meanwhile waits for the same run.
 * - DSI-1: a spec's API contracts are checked too, on threads of their own (`../contracts/check.ts`): their findings
 *   follow the documents'. One that takes too long gives a finding that says so instead of the 503.
 * - A run longer than 2 s is stopped (`runner.ts`): 503 `unavailable` with `Retry-After: 5`, nothing kept,
 *   `specs_checks_runs_stopped_total` counted and `specs.checks.stopped` logged with the document ids, the size and
 *   the time (the `SpecsChecksStopped` alert and its runbook, `docs/runbooks/specs-checks-stopped.md`).
 */
import type { OrgTx } from '@nexgile/db'
import { MAX_TRACE_CRITERIA, MAX_TRACE_TASKS_PER_CRITERION, TRACE_TASK_TITLE_MAX, type SPECS_CHECKS_ROUTES } from '@nexgile/platform-client'
import { MAX_SPEC_CHECK_FINDINGS, type SpecCheckDocumentKind, type SpecChecksOptions, type SpecChecksResult } from '@nexgile/spec-model/checks'
import { memberIdOf } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { contractFindingsOf, type ContractFindings } from '../contracts/check.ts'
import type { Query } from '../contracts/texts.ts'
import { fullDepthOn } from '../full-depth.ts'
import { actorOf, documentResource, specResource, traceProject } from '../http.ts'
import { scopeOn } from '../scope/flag.ts'
import { notNowOfSpec } from '../scope/not-now.ts'
import { getSpecRow } from '../store.ts'
import { aiChecksOn } from '../../testing/ai-sets/flag.ts'
import { testSetFacts } from '../../testing/ai-sets/store.ts'
import { criterionCounts } from '../../testing/store.ts'
import { qualityOn } from '../quality.ts'
import { coverageOn, sourcedPlaces } from '../source-coverage.ts'
import { projectWritingStandard } from '../templates.ts'
import { COMPANY_MAP_FLAG } from '../../company-map/flag.ts'
import { viewerOf } from '../../company-map/viewer.ts'
import { countingWords } from '../map-words/words.ts'
import { usableTerms } from '../terms.ts'
import { twoWaysOn } from '../two-ways.ts'
import { readerOf, sourceValuesOf } from '../requirement-sources.ts'
import { variantsOn } from '../variants/flag.ts'
import { projectVariants } from '../variants/store.ts'
import { ChecksCache, ChecksStopped, createChecksRunner, type ChecksRunner } from './runner.ts'

/** 60 calls a minute a person (Production readiness of SPC-08). */
export const CHECKS_RATE: readonly RateLimitRule[] = [{ key: 'user', limit: 60, windowSeconds: 60 }]

/** The kinds the checks read (a skill's front matter too, SSK-1; a feature and a system design document since DSI-4). */
const CHECKED: readonly string[] = ['requirements', 'bugfix', 'design', 'tasks', 'steering', 'product', 'system_design', 'skill', 'feature']

/** How long a stopped run's 503 asks the caller to wait. */
export const CHECKS_RETRY_AFTER_SECONDS = 5

interface CheckedDocument {
  id: string
  kind: SpecCheckDocumentKind
  revision: number
}

interface Checks {
  runner: ChecksRunner
  cache: ChecksCache
}

let shared: Checks | null = null

/** The process's runner and cache (its threads start on the first run). */
function checksOf(): Checks {
  shared ??= { runner: createChecksRunner(), cache: new ChecksCache() }
  return shared
}

/** Stops the process's checks threads (shutdown and tests). */
export function closeSpecsChecks(): void {
  shared?.runner.close()
  shared = null
}

async function specDocuments(tx: OrgTx, specId: string): Promise<CheckedDocument[]> {
  return tx.named('specs.checks.documents')<CheckedDocument>`
    select id, kind, revision::float8 as revision from spec_documents
    where org_id = ${tx.orgId} and spec_id = ${specId} and deleted_at is null and kind = any(${`{${CHECKED.join(',')}}`}::text[])
    order by kind`
}

async function markdownOf(tx: OrgTx, ids: string[]): Promise<Map<string, { markdown: string; revision: number }>> {
  const rows = await tx.named('specs.checks.markdown')<{ id: string; markdown: string; revision: number }>`
    select id, markdown, revision::float8 as revision from spec_documents where org_id = ${tx.orgId} and id = any(${`{${ids.join(',')}}`}::uuid[]) and deleted_at is null`
  return new Map(rows.map((r) => [r.id, { markdown: r.markdown, revision: r.revision }]))
}

/** The key of a result: the documents at their revisions, the options the grammar reads, the project's language, the terms, the criteria with a test case, the places with a source, the requirements that are "not now", the variants, the test sets of features that use AI, and whether the requirements of a feature, and days and amounts that can be two, are checked. */
export function checksKey(documents: readonly CheckedDocument[], options: Omit<SpecChecksOptions, 'secrets' | 'compareMeanings'>): string {
  const docs = [...documents].sort((a, b) => a.id.localeCompare(b.id)).map((d) => `${d.id}@${d.revision}`)
  const hash = (value: unknown) => new Bun.CryptoHasher('sha256').update(JSON.stringify(value)).digest('hex')
  const terms = options.terms?.length ? hash(options.terms) : ''
  const mapWords = options.mapWords?.length ? hash(options.mapWords) : ''
  // none known (`undefined`) and none covered (`[]`) are two answers
  const tested = options.tested ? (options.tested.length ? hash(options.tested) : 'none') : ''
  const sourced = options.sourced ? (options.sourced.length ? hash(options.sourced) : 'none') : ''
  const variants = options.variants?.length ? hash(options.variants) : ''
  const aiTestSets = options.aiTestSets ? hash(options.aiTestSets) : ''
  return `${docs.join(',')}|${options.name ?? ''}|${options.type ?? ''}|${options.language ?? ''}|${terms}|${mapWords}|${tested}|${sourced}|${options.notNow?.length ? hash(options.notNow) : ''}|${variants}|${aiTestSets}|${options.featureRequirements ? 'depth' : ''}|${options.twoWays ? 'two' : ''}|${options.sourceValues?.length ? hash(options.sourceValues) : ''}`
}

type GivenOptions = Omit<SpecChecksOptions, 'secrets' | 'compareMeanings' | 'terms' | 'mapWords' | 'language' | 'tested' | 'sourced' | 'notNow' | 'variants' | 'aiTestSets' | 'featureRequirements' | 'twoWays' | 'sourceValues'> & { specId?: string }

/**
 * SCP-5: the criteria an active test case covers, for the check of quality targets without a proof. None while the Tests
 * module is off (a named measurement is the only proof then); undefined, so nothing is said, while quality targets are off.
 */
async function testedCriteria(deps: AppDeps, tx: OrgTx, userId: string | undefined, specId: string | undefined): Promise<string[] | undefined> {
  if (!qualityOn(deps.flags, tx.orgId, userId)) return undefined
  if (!specId || !deps.flags.isEnabled('specs.tests', { orgId: tx.orgId, ...(userId ? { userId } : {}) })) return []
  return (await criterionCounts(tx, specId)).map((c) => c.criterionId)
}

/** The options of a project's checks: its agreed terms, the language of its documents (LNG-3), the tested criteria (SCP-5), the places with a source (TRC-7), what is "not now" (SCP-11), its variants (SCP-10), its test sets (DSI-7) and whether the requirements of a feature are checked (DPH-1) beside `options`. */
async function projectOptions(ctx: RequestContext, deps: AppDeps, tx: OrgTx, projectId: string, documents: readonly CheckedDocument[], { specId, ...options }: GivenOptions): Promise<Omit<SpecChecksOptions, 'secrets' | 'compareMeanings'>> {
  // USE-5: what the company map says, as far as whoever asks may see it. A guest of the project gets none of it here
  const byMap = deps.flags.isEnabled(COMPANY_MAP_FLAG, { orgId: tx.orgId }) && !ctx.org?.projectGuest ? viewerOf(ctx) : null
  const terms = await usableTerms(tx, { flagEnabled: (key, at) => deps.flags.isEnabled(key, at), now: deps.now }, projectId, byMap?.userId ?? undefined)
  const mapWords = byMap ? (await countingWords(tx, byMap, deps.now())).map(({ entry, title, also, avoid, meaning }) => ({ entry, title, also, avoid, meaning })) : []
  const { language, sourceRequired } = await projectWritingStandard(tx, projectId)
  const userId = memberIdOf(ctx.principal) ?? undefined
  const tested = await testedCriteria(deps, tx, userId, specId)
  const requirements = sourceRequired && coverageOn(deps.flags, tx.orgId, userId) ? documents.find((d) => d.kind === 'requirements') : undefined
  const sourced = requirements && [...((await sourcedPlaces(tx, [requirements.id])).get(requirements.id) ?? [])].sort()
  const notNow = specId && scopeOn(deps.flags, tx.orgId, userId) ? [...(await notNowOfSpec(tx, specId)).ids].sort() : []
  const variants = variantsOn(deps.flags, tx.orgId, userId) ? (await projectVariants(tx, projectId)).dimensions : []
  const aiTestSets = documents.some((d) => d.kind === 'requirements') && aiChecksOn(deps.flags, tx.orgId, userId) ? await testSetFacts(tx, projectId) : undefined
  const featureRequirements = documents.some((d) => d.kind === 'feature') && fullDepthOn(deps.flags, tx.orgId, userId)
  const twoWays = twoWaysOn(deps.flags, tx.orgId, userId)
  // what the sources say is for whoever may open them: an agent's token, and a person, get what their own rights show
  const sourceValues = twoWays && userId ? (await sourceValuesOf(tx, readerOf(ctx.principal), projectId, documents)).map(({ kind, ...one }) => ({ ...one, file: kind as SpecCheckDocumentKind })) : []
  return { ...options, language, ...(twoWays ? { twoWays } : {}), ...(sourceValues.length > 0 ? { sourceValues } : {}), ...(featureRequirements ? { featureRequirements } : {}), ...(aiTestSets ? { aiTestSets } : {}), ...(variants.length > 0 ? { variants } : {}), ...(terms.length > 0 ? { terms } : {}), ...(mapWords.length > 0 ? { mapWords } : {}), ...(tested ? { tested } : {}), ...(sourced ? { sourced } : {}), ...(notNow.length > 0 ? { notNow } : {}) }
}

interface Checked {
  documents: CheckedDocument[]
  result: SpecChecksResult
}

/** Documents to check, read already: `checked` runs their check, and nobody holds a connection meanwhile (#1554). */
export interface ChecksRead {
  checked(): Promise<Checked>
}

/** Reads in `tx` what the check of these documents needs: their texts only when no result is kept and nobody else waits for one. */
async function readForChecks(ctx: RequestContext, deps: AppDeps, tx: OrgTx, projectId: string, documents: CheckedDocument[], given: GivenOptions): Promise<ChecksRead> {
  const { runner, cache } = checksOf()
  const options = await projectOptions(ctx, deps, tx, projectId, documents, given)
  const fault = testFault(ctx)
  const going = cache.going(checksKey(documents, options))
  deps.metrics.specsChecksCache.inc({ result: going ? 'hit' : 'miss' })
  if (going) return { checked: async () => ({ documents, result: await going }) }

  const texts = documents.length ? await markdownOf(tx, documents.map((d) => d.id)) : new Map()
  // a document saved between the two reads: check the text read, under its own revision
  const checked = documents.filter((d) => texts.has(d.id)).map((d) => ({ ...d, revision: texts.get(d.id)!.revision }))
  const files = checked.map((d) => ({ kind: d.kind, markdown: texts.get(d.id)!.markdown as string }))
  const run = async (): Promise<SpecChecksResult> => {
    const bytes = files.reduce((sum, f) => sum + Buffer.byteLength(f.markdown, 'utf8'), 0)
    try {
      const result = await runner.run(files, options, fault)
      const counted = new Map<string, number>()
      for (const f of result.findings) counted.set(f.code, (counted.get(f.code) ?? 0) + 1)
      // once per revision: a result kept or shared is not counted again
      for (const [code, count] of counted) deps.metrics.specsChecksFindings.inc({ code }, count)
      return result
    } catch (error) {
      if (error instanceof ChecksStopped) {
        deps.metrics.specsChecksStopped.inc()
        ctx.log.warn('Spec checks stopped', { event: 'specs.checks.stopped', document_ids: checked.map((d) => d.id).join(','), size_bytes: bytes, duration_ms: error.durationMs })
      } else {
        ctx.log.warn('Spec checks unavailable', { event: 'specs.checks.unavailable', document_ids: checked.map((d) => d.id).join(','), reason: (error as { reason?: string }).reason ?? 'failed' })
      }
      throw new ApiError('unavailable', 'The checks took too long or could not run. Try again shortly.', {
        headers: { 'Retry-After': String(CHECKS_RETRY_AFTER_SECONDS) },
        details: { reason: error instanceof ChecksStopped ? 'checks_stopped' : 'checks_unavailable', retryAfterSeconds: CHECKS_RETRY_AFTER_SECONDS },
      })
    }
  }
  return { checked: async () => ({ documents: checked, result: await (fault ? run() : cache.once(checksKey(checked, options), run)) }) }
}

/**
 * ACC-3: a spec's traceability from the same cached run as its Checks tab, for the project home's `uncovered_criteria`
 * prompt. Read in `tx`; the answer is made when the transaction is closed. It is null when the run cannot be had now
 * (stopped or unavailable: the home leaves the prompt out).
 */
export async function readSpecTraceability(ctx: RequestContext, deps: AppDeps, tx: OrgTx, spec: SpecToCheck): Promise<() => Promise<SpecChecksResult['traceability'] | null>> {
  const read = await readForChecks(ctx, deps, tx, spec.projectId, await specDocuments(tx, spec.id), { specId: spec.id, name: spec.slug, type: spec.type })
  return async () => {
    try {
      return (await read.checked()).result.traceability
    } catch (error) {
      if (error instanceof ApiError && error.code === 'unavailable') return null
      throw error
    }
  }
}

const NO_CONTRACTS: ContractFindings = { documents: [], findings: [], omitted: 0 }
/** The answer for a document of a kind that no check reads. */
const NOTHING_CHECKED: SpecChecksResult = { diagnostics: [], earsIssues: [], analysis: null, bugfix: null, placeholders: [], frontMatter: [], traceability: null, languages: [], findings: [], omitted: 0 }

function answer(documents: CheckedDocument[], result: SpecChecksResult, contracts: ContractFindings = NO_CONTRACTS) {
  const findings = contracts.findings.length > 0 ? [...result.findings, ...contracts.findings] : result.findings
  return {
    documents: [...documents.map((d) => ({ id: d.id, kind: d.kind, revision: d.revision })), ...contracts.documents.map((d) => ({ id: d.id, kind: 'contract' as const, revision: d.revision }))],
    findings: findings.slice(0, MAX_SPEC_CHECK_FINDINGS),
    omitted: result.omitted + contracts.omitted + Math.max(0, findings.length - MAX_SPEC_CHECK_FINDINGS),
    diagnostics: result.diagnostics,
    earsIssues: result.earsIssues,
    analysis: result.analysis,
    bugfix: result.bugfix,
    languages: result.languages,
  }
}

/** The traceability answer: at most {@link MAX_TRACE_CRITERIA} criteria, each with at most 50 tasks, titles cut. */
export function traceAnswer(documents: CheckedDocument[], result: Pick<SpecChecksResult, 'traceability'>) {
  const trace = result.traceability
  const criteria = (trace?.criteria ?? []).slice(0, MAX_TRACE_CRITERIA).map((c) => ({
    id: c.id.slice(0, 128),
    file: c.file,
    line: c.line,
    tasks: c.tasks.slice(0, MAX_TRACE_TASKS_PER_CRITERION).map((t) => ({ id: t.id.slice(0, 128), title: t.title.slice(0, TRACE_TASK_TITLE_MAX), state: t.state, line: t.line })),
    omittedTasks: Math.max(0, c.tasks.length - MAX_TRACE_TASKS_PER_CRITERION),
    ...(c.notNow ? { notNow: c.notNow } : {}),
  }))
  return {
    documents: documents.map((d) => ({ id: d.id, kind: d.kind, revision: d.revision })),
    hasCriteria: trace !== null && trace !== undefined,
    total: trace?.criteria.length ?? 0,
    covered: trace?.covered ?? 0,
    tasks: trace?.tasks ?? 0,
    criteria,
    omitted: Math.max(0, (trace?.criteria.length ?? 0) - MAX_TRACE_CRITERIA),
  }
}

/** Tests only: `x-nexgile-test-checks-fault: throw|hang` makes the run throw or never end (`NODE_ENV=test`). */
function testFault(ctx: RequestContext): { fault?: 'throw' | 'hang' } | undefined {
  if (process.env.NODE_ENV !== 'test') return undefined
  const fault = ctx.headers.get('x-nexgile-test-checks-fault')
  return fault === 'throw' || fault === 'hang' ? { fault } : undefined
}

type R = typeof SPECS_CHECKS_ROUTES

interface SpecToCheck {
  id: string
  projectId: string
  slug: string
  type: SpecChecksOptions['type']
}

export function checksHandlers(deps: AppDeps): Handlers<R> {
  const queryOf = (ctx: RequestContext, orgId: string): Query => (run) => deps.db.withOrg(orgId, run, { userId: actorOf(ctx).userId, name: 'specs.checks.read' })
  const contractsOf = (ctx: RequestContext, query: Query, spec: SpecToCheck) =>
    contractFindingsOf({ now: deps.now, logger: ctx.log, stopped: deps.metrics.specsChecksStopped, counted: deps.metrics.specsChecksFindings }, query, spec)

  const readSpec = async (ctx: RequestContext, tx: OrgTx, specId: string): Promise<{ spec: SpecToCheck; read: ChecksRead }> => {
    const spec = await getSpecRow(tx, specId)
    if (!spec) throw new ApiError('not_found')
    traceProject(ctx, spec.projectId)
    return { spec, read: await readForChecks(ctx, deps, tx, spec.projectId, await specDocuments(tx, spec.id), { specId: spec.id, name: spec.slug, type: spec.type }) }
  }
  const checkSpec = async (ctx: RequestContext, query: Query, { spec, read }: { spec: SpecToCheck; read: ChecksRead }) => {
    const { documents, result } = await read.checked()
    return answer(documents, result, await contractsOf(ctx, query, spec))
  }

  return {
    'specs.checks.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: CHECKS_RATE,
      audit: null,
      async handle(ctx, { params }) {
        const query = queryOf(ctx, params.orgId)
        return checkSpec(ctx, query, await query((tx) => readSpec(ctx, tx, params.specId)))
      },
    },

    'specs.traceability.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: CHECKS_RATE,
      audit: null,
      async handle(ctx, { params }) {
        // the same run as the spec's checks, so a cached result answers both
        const { read } = await queryOf(ctx, params.orgId)((tx) => readSpec(ctx, tx, params.specId))
        const { documents, result } = await read.checked()
        return traceAnswer(documents, result)
      },
    },

    'specs.document.checks': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: CHECKS_RATE,
      audit: null,
      async handle(ctx, { params }) {
        const query = queryOf(ctx, params.orgId)
        const found = await query(async (tx) => {
          const [doc] = await tx.named('specs.checks.document')<{ id: string; kind: string; revision: number; specId: string | null; projectId: string }>`
            select d.id, d.kind, d.revision::float8 as revision, d.spec_id as "specId", d.project_id as "projectId" from spec_documents d
            where d.org_id = ${tx.orgId} and d.id = ${params.documentId} and d.deleted_at is null
              and (d.spec_id is null or exists (select 1 from specs s where s.id = d.spec_id and s.deleted_at is null))`
          if (!doc) throw new ApiError('not_found')
          traceProject(ctx, doc.projectId)
          // a spec's document is checked with its spec's other documents, as the Checks tab checks it
          if (doc.specId) return { ofSpec: await readSpec(ctx, tx, doc.specId) }
          if (!CHECKED.includes(doc.kind)) return null
          return { alone: await readForChecks(ctx, deps, tx, doc.projectId, [{ id: doc.id, kind: doc.kind as SpecCheckDocumentKind, revision: doc.revision }], {}) }
        })
        if (found === null) return answer([], NOTHING_CHECKED)
        if (found.ofSpec) return checkSpec(ctx, query, found.ofSpec)
        const { documents, result } = await found.alone.checked()
        return answer(documents, result)
      },
    },
  }
}
