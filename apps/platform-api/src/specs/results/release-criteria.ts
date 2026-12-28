/**
 * How many acceptance criteria a frozen release had, and how many of them had a passed test at that moment (SHL-5). It is worked out from
 * what the release holds (releases/freeze.ts): the versions of its requirements, its test cases with their last result, and what was
 * decided about its requirements. So it is the same today and in a year, whatever happened to the documents since.
 *
 * - A criterion has a passed test when an active test case that checks it passed last, and none that checks it failed last (`proofOf`
 *   of the connections says the same).
 * - Left out, as on the project's home: a requirement that is "not now", a criterion that is still the template's, and what a bug report says happens today.
 * - The two numbers are kept beside the release (`criteria_count`, `criteria_passed`), since reading them takes every text of it. They are worked out
 *   when somebody asks for them first, and by a job for the releases that nobody asked for.
 */
import { asPlatform, type Db, type OrgTx } from '@nexgile/db'
import { parseBugfix, parseRequirements } from '@nexgile/spec-model/grammar'
import { findTemplatePlaceholders } from '@nexgile/spec-model/placeholders'
import type { JobRegistry } from '../../jobs/registry.ts'
import { recordedAll } from '../releases/contents.ts'
import type { StoredDecision } from '../scope/decisions.ts'
import { uuidArray } from '../work-items/rules.ts'

export const RELEASE_CRITERIA_JOB = 'specs.release_criteria.catch_up'
const RELEASE_CRITERIA_EVERY_SECONDS = 600
/** Releases that one run of the job reads in one organisation. */
const IN_JOB = 200

export interface ReleaseText {
  documentId: string
  specId: string
  slug: string
  spec: string
  kind: 'requirements' | 'bugfix'
  markdown: string
}
/** A test case as the record of a release has it. */
export interface ReleaseCase {
  status?: string
  result?: string
  criteria?: ReadonlyArray<{ specId: string; criterion: string }> | null
}
export interface ReleaseCriterion {
  specId: string
  slug: string
  spec: string
  criterion: string
  text: string
  passed: boolean
}

const key = (specId: string, criterion: string) => `${specId} ${criterion}`

/** The criteria of a release in the order of its texts. Pure. */
export function criteriaOfRelease(texts: readonly ReleaseText[], cases: readonly ReleaseCase[], decisions: ReadonlyArray<Pick<StoredDecision, 'documentId' | 'anchor' | 'importance'>>): ReleaseCriterion[] {
  const results = new Map<string, Set<string>>()
  for (const c of cases) {
    if (c.status !== 'active' || c.result === undefined) continue
    for (const k of c.criteria ?? []) results.set(key(k.specId, k.criterion), (results.get(key(k.specId, k.criterion)) ?? new Set()).add(c.result))
  }
  // `2~2` marks the second requirement with the id 2: both are left out, as the home leaves them out
  const notNow = new Set(decisions.flatMap((d) => (d.importance === 'not_now' ? [key(d.documentId, d.anchor.split('~')[0]!)] : [])))
  const out: ReleaseCriterion[] = []
  for (const t of texts) {
    const seen = new Set<string>()
    for (const c of (t.kind === 'requirements' ? parseRequirements(t.markdown) : parseBugfix(t.markdown)).criteria ?? []) {
      if (c.kind === 'current' || seen.has(c.id) || findTemplatePlaceholders(c.text).length > 0) continue
      seen.add(c.id)
      if (notNow.has(key(t.documentId, c.id)) || notNow.has(key(t.documentId, c.id.replace(/\.\d+$/, '')))) continue
      const said = results.get(key(t.specId, c.id))
      out.push({ specId: t.specId, slug: t.slug, spec: t.spec, criterion: c.id, text: c.text, passed: said !== undefined && said.has('pass') && !said.has('fail') })
    }
  }
  return out
}

export async function readReleaseCriteria(tx: OrgTx, releaseId: string): Promise<ReleaseCriterion[]> {
  const texts = await tx.named('specs.results.release_texts')<ReleaseText>`
    select d.document_id as "documentId", d.spec_id as "specId", d.spec_slug as slug, d.spec_title as spec, d.kind, v.markdown
    from spec_release_documents d join spec_document_versions v on v.org_id = d.org_id and v.id = d.version_id
    where d.org_id = ${tx.orgId} and d.release_id = ${releaseId} and d.kind in ('requirements', 'bugfix') and d.spec_id is not null
    order by d.spec_slug collate "C", d.document_id`
  if (texts.length === 0) return []
  return criteriaOfRelease(texts, await recordedAll<ReleaseCase>(tx, releaseId, 'testCases'), await recordedAll<StoredDecision>(tx, releaseId, 'requirementScope'))
}

/** Works out the numbers of the releases that have none yet, the newest first, each in a transaction of its own. Answers how many. */
export async function catchUpReleaseCriteria(db: Pick<Db, 'withOrg'>, orgId: string, of: { projectIds?: readonly string[]; from?: Date; until?: number }, limit: number, signal?: AbortSignal): Promise<number> {
  return asPlatform(async () => {
    const waiting = await db.withOrg(
      orgId,
      (tx) => tx.named('specs.results.releases_behind')<{ id: string }>`
        select id from spec_releases where org_id = ${tx.orgId} and state = 'frozen' and kind = 'release' and deleted_at is null and criteria_count is null
          and (${of.projectIds === undefined}::boolean or project_id = any(${uuidArray(of.projectIds ?? [])}::uuid[])) and (${of.from ?? null}::timestamptz is null or frozen_at >= ${of.from ?? null}::timestamptz)
        order by frozen_at desc, id desc limit ${limit}`,
      { name: 'specs.results.releases_behind' },
    )
    let done = 0
    for (const { id } of waiting) {
      if (signal?.aborted || (of.until !== undefined && performance.now() > of.until)) break
      await db.withOrg(
        orgId,
        async (tx) => {
          const criteria = await readReleaseCriteria(tx, id)
          await tx.named('specs.results.release_criteria')`
            update spec_releases set criteria_count = ${criteria.length}, criteria_passed = ${criteria.filter((c) => c.passed).length} where org_id = ${tx.orgId} and id = ${id}`
        },
        { name: 'specs.results.release_criteria' },
      )
      done++
    }
    return done
  })
}

export function registerReleaseCriteriaJob(registry: JobRegistry): void {
  if (registry.has(RELEASE_CRITERIA_JOB)) return
  registry.register(RELEASE_CRITERIA_JOB, {
    samplePayload: {},
    schedule: { everySeconds: RELEASE_CRITERIA_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const orgs = await ctx.db.system(
        'specs.release_criteria',
        (tx) => tx.named('specs.release_criteria.orgs')<{ orgId: string }>`
          select distinct org_id as "orgId" from spec_releases where state = 'frozen' and kind = 'release' and deleted_at is null and criteria_count is null order by 1`,
        { name: 'specs.release_criteria.orgs' },
      )
      let releases = 0
      for (const { orgId } of orgs) {
        if (ctx.signal.aborted) break
        releases += await catchUpReleaseCriteria(ctx.db, orgId, {}, IN_JOB, ctx.signal)
      }
      if (releases > 0) ctx.log.info('Criteria of releases counted', { event: 'specs.release_criteria.caught_up', organisations: orgs.length, releases })
    },
  })
}
