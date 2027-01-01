/**
 * Three facts of a document that the project's home counts (SHL-2), so that no text is loaded to count it (migration 0422):
 * `is_written`, `criterion_ids` and `facts_revision`, the revision of the text they were worked out from.
 *
 * - **Written** is a text of its own with nothing of the starter text left to fill in: the same two questions an approval
 *   (`isStarterLeft`) and the getting-started checklist (`hasOwnText`) ask. For a design it says only that somebody began
 *   it: a hint that is left in a long design does not make it no design.
 * - **The criteria** are those a test case can name (`criteriaTextOf` of the tests), without the ones that are still the
 *   template's. Ids only.
 * - They are worked out after each new revision (`onDocumentMaterialized('specs.document_facts')`). What a failure, a copy or
 *   a time before this left behind is caught up by whoever counts next (`catchUpDocumentFacts`) and by the job
 *   `specs.document_facts.catch_up`, every 10 minutes.
 * - **How complete it is** (DPH-6, EAS-1, migration 0586), of a requirements document and a feature: `depth/facts.ts` works it out in
 *   the same way, with a revision of its own (`depth_revision`). What is said about a case sets that to null, so that whoever counts next
 *   adds the page up again.
 * - They are the document's, the same for everybody, so they are written by the platform, whoever's change it was. Who may
 *   see which document is the question of whoever counts.
 */
import { asPlatform, asUpkeep, type Db, type OrgTx } from '@nexgile/db'
import { buildBugfixDesignTemplate } from '@nexgile/spec-model/bugfix'
import { SPEC_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { builtInFeatureTemplate, renderedFeatureBytes, renderFeatureTemplate } from '@nexgile/spec-model/feature-template'
import { newFeatureMarkdown } from '@nexgile/spec-model/features'
import { buildDesignTemplate, type DesignLevel } from '@nexgile/spec-model/flows'
import { parseBugfix, parseRequirements } from '@nexgile/spec-model/grammar'
import { findTemplatePlaceholders } from '@nexgile/spec-model/placeholders'
import { MAX_PROJECT_DOC_BYTES, newDesignDocMarkdown, type DesignScope } from '@nexgile/spec-model/project-docs'
import { buildStarterDocument, SPEC_STARTERS } from '@nexgile/spec-model/starter-documents'
import { isStarterLeft } from '@nexgile/spec-model/starter-left'
import { hasOwnText } from '@nexgile/spec-model/starter-text'
import { designTemplateType, specTemplateType, type TemplateType } from '@nexgile/spec-model/templates'
import type { JobRegistry } from '../jobs/registry.ts'
import type { Logger } from '../observability/logger.ts'
import { offDocumentMaterialized, onDocumentMaterialized } from './collab/materialize.ts'
import { caseRowsOf, depthFactsOf, lettersOf, writeDepth, type DepthFacts } from './depth/facts.ts'
import { projectTemplateTexts, projectWritingStandard, writtenFeatureTemplate, type SavedStandard } from './templates.ts'

export const DOCUMENT_FACTS_HANDLER = 'specs.document_facts'
export const DOCUMENT_FACTS_JOB = 'specs.document_facts.catch_up'
export const DOCUMENT_FACTS_EVERY_SECONDS = 600

/** The kinds that have facts (the partial index of migration 0418 names the same). */
export type FactKind = 'requirements' | 'bugfix' | 'design' | 'system_design' | 'feature'
const FACT_KINDS: ReadonlySet<string> = new Set<FactKind>(['requirements', 'bugfix', 'design', 'system_design', 'feature'])

/** A document whose facts are behind its text; `d` is `spec_documents`. Each half is the condition of an index (0423, 0587). */
export const factsBehind = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`(
  (d.deleted_at is null and d.kind in ('requirements', 'bugfix', 'design', 'system_design', 'feature') and d.facts_revision is distinct from d.revision)
  or (d.deleted_at is null and d.kind in ('requirements', 'feature') and d.depth_revision is distinct from d.revision))`

/** Whether a document of the project is behind: whoever counts what the facts say catches up first. */
export const hasFactsBehind = async (tx: OrgTx, projectId: string): Promise<boolean> =>
  (await tx.named('specs.document_facts.is_behind')`select 1 from spec_documents d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and ${factsBehind(tx)} limit 1`).length > 0

/** Criteria kept of one document. A longer list is no list that somebody tests one by one. */
export const MAX_CRITERIA = 5_000
/** Texts read in one transaction, which keeps their rows' locks short. */
const TEXTS_AT_ONCE = 20
/** Documents that one request catches up at most: about a second of work. The job does the rest. */
const CATCH_UP_IN_REQUEST = 600
/** Documents that one run of the job catches up in one organisation, so that a large one does not hold up the others. */
const CATCH_UP_IN_JOB = 5_000
/** The time after which others get their turn between two texts. */
const TURN_MS = 10

type SpecType = 'feature' | 'bugfix'

/** The project's own templates and standard, which the starter texts are made with. */
export interface StarterSettings {
  templates: ReadonlyMap<TemplateType, string>
  standard: SavedStandard
}

const TEMPLATES: readonly TemplateType[] = [
  'spec-requirements', 'spec-bugfix', 'spec-migration-requirements', 'spec-ai-requirements', 'spec-design', 'spec-design-high-level', 'spec-design-low-level', 'spec-bugfix-design',
  'spec-migration-design', 'system-design-overview', 'system-design-service', 'system-design-module', 'system-design-decision',
  'system-design-feature',
]

export async function starterSettingsOf(tx: OrgTx, projectId: string): Promise<StarterSettings> {
  const templates = await projectTemplateTexts(tx, projectId, TEMPLATES)
  // DPH-2: a feature's page may have started with the organisation's text
  const feature = await writtenFeatureTemplate(tx, projectId)
  if (feature) templates.set('feature', feature.markdown)
  return { templates, standard: await projectWritingStandard(tx, projectId) }
}

/**
 * The texts a spec's requirements or bug report may have begun with: the built-in one, with the project's writing standard,
 * and the project's own template; in every language, since the project's may have been another one when the spec was made
 * (LNG-3).
 */
export function requirementStarters(kind: 'requirements' | 'bugfix', title: string, type: SpecType, { templates, standard }: StarterSettings): string[] {
  const template = templates.get(kind === 'requirements' ? 'spec-requirements' : 'spec-bugfix')
  const starters = SPEC_LANGUAGES.flatMap((language) => [
    buildStarterDocument(kind, title, undefined, type, undefined, undefined, { language }),
    ...(kind === 'requirements' ? [buildStarterDocument('requirements', title, undefined, type, undefined, undefined, { standard, language })] : []),
  ])
  if (template !== undefined) for (const language of SPEC_LANGUAGES) starters.push(buildStarterDocument(kind, title, undefined, type, undefined, template, { language }))
  if (kind === 'requirements') {
    // RPL-2, DSI-7: a spec that moves data, or uses AI, starts with a text of its own
    for (const starter of SPEC_STARTERS) {
      const own = templates.get(specTemplateType('requirements', type, undefined, starter))
      for (const language of SPEC_LANGUAGES) {
        if (own !== undefined) starters.push(buildStarterDocument('requirements', title, undefined, type, undefined, own, { standard, language, starter }))
        starters.push(buildStarterDocument('requirements', title, undefined, type, undefined, undefined, { standard, language, starter }))
      }
    }
  }
  return starters
}

/** The texts a spec's design may have begun with: headings alone, the two levels, a bug fix design, a data migration's, the project's own. */
function designStarters(title: string, type: SpecType, { templates }: StarterSettings): string[] {
  const own = (['spec-design', 'spec-design-high-level', 'spec-design-low-level', 'spec-bugfix-design', 'spec-migration-design'] as const).flatMap((t) => templates.get(t) ?? [])
  return SPEC_LANGUAGES.flatMap((language) => [
    buildStarterDocument('design', title, undefined, 'feature', undefined, undefined, { language }),
    buildDesignTemplate(title, 'high-level', language),
    buildDesignTemplate(title, 'low-level', language),
    buildBugfixDesignTemplate(title, language),
    ...SPEC_STARTERS.map((starter) => buildStarterDocument('design', title, undefined, 'feature', undefined, undefined, { language, starter })),
    ...own.map((template) => buildStarterDocument('design', title, undefined, type, undefined, template, { language })),
  ])
}

/** What a page of a feature may have begun with: our sections of before, our template (DPH-2), and the project's or its organisation's. */
function featureStarters({ title, markdown }: Pick<FactSource, 'title' | 'markdown'>, { templates }: StarterSettings): string[] {
  const prefix = lettersOf(markdown)
  const own = templates.get('feature')
  return [
    ...SPEC_LANGUAGES.map((language) => newFeatureMarkdown(title, language)),
    ...[...SPEC_LANGUAGES.map(builtInFeatureTemplate), ...(own === undefined || renderedFeatureBytes(own, { title }) > MAX_PROJECT_DOC_BYTES ? [] : [own])].map((template) => renderFeatureTemplate(template, { title, ...(prefix ? { prefix } : {}) })),
  ]
}

export interface FactSource {
  kind: FactKind
  title: string
  markdown: string
  /** The spec's type and design level; null for a document of the project. */
  specType: SpecType | null
  designLevel: DesignLevel | null
  /** A system design's scope, its category's starting text, and the day it was made, which a decision starts with. */
  scope: DesignScope | null
  category: { name: string; startingText: string } | null
  createdAt: Date
}

export interface DocumentFacts {
  isWritten: boolean
  criterionIds: string[]
}

function startersOf(d: FactSource, settings: StarterSettings): string[] {
  const type = d.specType ?? 'feature'
  switch (d.kind) {
    case 'requirements':
    case 'bugfix':
      return requirementStarters(d.kind, d.title, type, settings)
    case 'design':
      return designStarters(d.title, type, settings)
    case 'feature':
      return featureStarters(d, settings)
    case 'system_design': {
      const scope = d.scope ?? 'overview'
      const today = d.createdAt.toISOString().slice(0, 10)
      const templateType = designTemplateType(scope)
      const own = templateType === null ? undefined : settings.templates.get(templateType)
      return [
        ...SPEC_LANGUAGES.map((language) => newDesignDocMarkdown(scope, d.title, { today, language, ...(d.category ? { category: d.category } : {}) })),
        ...(own === undefined ? [] : [newDesignDocMarkdown(scope, d.title, { today, projectTemplate: own })]),
      ]
    }
  }
}

/** Nobody wrote a word of their own in it. One with words of its own that still has places to fill in is not written either (`isWritten`), but somebody began it. */
export const isUntouched = (d: FactSource, settings: StarterSettings): boolean => !hasOwnText(d.markdown, startersOf(d, settings))

/** The facts of one text. Pure. */
export function factsOf(d: FactSource, settings: StarterSettings): DocumentFacts {
  const own = hasOwnText(d.markdown, startersOf(d, settings))
  if (d.kind !== 'requirements' && d.kind !== 'bugfix') return { isWritten: own && (d.kind !== 'feature' || findTemplatePlaceholders(d.markdown).length === 0), criterionIds: [] }
  const left = isStarterLeft(d.kind, d.markdown, { type: d.specType ?? 'feature', ...(d.designLevel ? { designLevel: d.designLevel } : {}) })
  const file = d.kind === 'requirements' ? parseRequirements(d.markdown) : parseBugfix(d.markdown)
  const ids = new Set<string>()
  for (const c of file.criteria ?? []) {
    if (ids.size >= MAX_CRITERIA) break
    // what a bug report says happens today is no criterion to meet: the checks leave it out too
    if (c.kind !== 'current' && findTemplatePlaceholders(c.text).length === 0) ids.add(c.id)
  }
  return { isWritten: own && !left, criterionIds: [...ids] }
}

interface BehindRow extends Omit<FactSource, 'category'> {
  id: string
  projectId: string
  revision: string
  categoryName: string | null
  startingText: string | null
  /** Its own facts, or how complete it is: what is right already stays as it is. */
  factsBehind: boolean
  depthBehind: boolean
}

/** One transaction of it: how many documents were behind and are not any more. */
export async function catchUpFacts(tx: OrgTx, of: { projectId?: string; documentId?: string }): Promise<number> {
  // the twenty are chosen first: joined to all that is behind, PostgreSQL compared each text with each spec, half a million times for 500 new specs
  const rows = await tx.named('specs.document_facts.behind')<BehindRow>`
    with d as materialized (
      select d.id, d.org_id, d.project_id, d.spec_id, d.design_category_id, d.revision, d.kind, d.title, d.markdown, d.created_at, d.design_scope, d.facts_revision, d.depth_revision
      from spec_documents d
      where d.org_id = ${tx.orgId} ${of.projectId ? tx.fragment`and d.project_id = ${of.projectId}` : tx.fragment``} ${of.documentId ? tx.fragment`and d.id = ${of.documentId}` : tx.fragment``} and ${factsBehind(tx)}
      order by d.id limit ${TEXTS_AT_ONCE}
      for no key update of d
    )
    select d.id, d.project_id as "projectId", d.revision::text as revision, d.kind, d.markdown, d.created_at as "createdAt", d.design_scope as scope,
      coalesce(s.title, d.title) as title, s.type as "specType", s.workflow ->> 'designLevel' as "designLevel", c.name as "categoryName", c.starting_text as "startingText",
      d.facts_revision is distinct from d.revision as "factsBehind", d.depth_revision is distinct from d.revision as "depthBehind"
    from d
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    left join spec_design_categories c on c.org_id = d.org_id and c.id = d.design_category_id
    order by d.id`
  const settings = new Map<string, StarterSettings>()
  const caseRows = await caseRowsOf(tx, rows.filter((r) => r.depthBehind))
  const depths: Array<{ id: string; revision: string; facts: DepthFacts }> = []
  const written: Array<{ id: string; revision: string } & DocumentFacts> = []
  let since = performance.now()
  for (const row of rows) {
    if (performance.now() - since > TURN_MS) {
      await Bun.sleep(0)
      since = performance.now()
    }
    const depth = row.depthBehind ? depthFactsOf(row, caseRows.get(row.id)) : null
    if (depth) depths.push({ id: row.id, revision: row.revision, facts: depth })
    if (!row.factsBehind) continue
    let own = settings.get(row.projectId)
    if (!own) settings.set(row.projectId, (own = await starterSettingsOf(tx, row.projectId)))
    written.push({ id: row.id, revision: row.revision, ...factsOf({ ...row, category: row.categoryName === null ? null : { name: row.categoryName, startingText: row.startingText ?? '' } }, own) })
  }
  await writeDepth(tx, depths)
  if (written.length > 0) {
    await tx.named('specs.document_facts.write')`
      update spec_documents d set facts_revision = x.revision, is_written = x."isWritten",
        criterion_ids = (select coalesce(array_agg(c.id order by c.at), '{}') from jsonb_array_elements_text(x."criterionIds") with ordinality c(id, at))
      from jsonb_to_recordset(${JSON.stringify(written)}::text::jsonb) as x(id uuid, revision bigint, "isWritten" boolean, "criterionIds" jsonb)
      where d.org_id = ${tx.orgId} and d.id = x.id`
  }
  return rows.length
}

/** Works out the facts that are behind, of a project, one document or a whole organisation; at most `limit` documents. Answers how many. */
export async function catchUpDocumentFacts(db: Pick<Db, 'withOrg'>, orgId: string, of: { projectId?: string; documentId?: string }, limit: number): Promise<number> {
  let done = 0
  while (done < limit) {
    let some = 0
    await asPlatform(() => db.withOrg(orgId, (tx) => asUpkeep(tx, async () => { some = await catchUpFacts(tx, of) }), { name: 'specs.document_facts.catch_up' }))
    done += some
    if (some < TEXTS_AT_ONCE) break
  }
  return done
}

interface Pass {
  done: Promise<unknown>
  /** What begins after it, for everybody who came while it worked. */
  next?: Pass
}
/** The pass that works now, by database, organisation and project. */
const working = new WeakMap<object, Map<string, Pass>>()

/**
 * The same for a request that is about to count a project. A page asks for its numbers in several requests at once: together they work
 * out each text once, while one beside the other they would wait for each other's locks. Who comes while a pass works waits for it and
 * then for one more, which knows what was written meanwhile and finds nothing as a rule.
 */
export async function catchUpInRequest(db: Pick<Db, 'withOrg'>, orgId: string, projectId: string): Promise<void> {
  let passes = working.get(db)
  if (!passes) working.set(db, (passes = new Map()))
  const all = passes
  const key = `${orgId}/${projectId}`
  const begin = (after?: Promise<unknown>): Pass => {
    const run = async () => {
      all.set(key, pass)
      try {
        await catchUpDocumentFacts(db, orgId, { projectId }, CATCH_UP_IN_REQUEST)
      } finally {
        if (!pass.next) all.delete(key)
      }
    }
    const pass: Pass = { done: Promise.resolve() }
    pass.done = after ? after.then(run, run) : run()
    return pass
  }
  const now = all.get(key)
  await (now ? (now.next ??= begin(now.done)) : begin()).done
}

export interface DocumentFactsEnv {
  db: Pick<Db, 'withOrg'>
  logger: Pick<Logger, 'warn'>
}

/** Registers the hook of new revisions (main.ts, where the co-editing rooms run). Returns a function that removes it. */
export function startDocumentFacts(env: DocumentFactsEnv): () => void {
  onDocumentMaterialized(DOCUMENT_FACTS_HANDLER, async (e) => {
    if (!FACT_KINDS.has(e.kind)) return
    await catchUpDocumentFacts(env.db, e.orgId, { documentId: e.documentId }, 1)
  })
  return () => offDocumentMaterialized(DOCUMENT_FACTS_HANDLER)
}

/** Catches up every organisation that has a document behind, one after the other. */
export async function catchUpEveryOrganisation(db: Db, signal?: AbortSignal): Promise<{ organisations: number; documents: number }> {
  const orgs = await db.system(
    'specs.document_facts',
    (tx) => tx.named('specs.document_facts.orgs')<{ orgId: string }>`select distinct d.org_id as "orgId" from spec_documents d where ${factsBehind(tx)} order by 1`,
    { name: 'specs.document_facts.orgs' },
  )
  const out = { organisations: 0, documents: 0 }
  for (const { orgId } of orgs) {
    if (signal?.aborted) break
    out.organisations++
    out.documents += await catchUpDocumentFacts(db, orgId, {}, CATCH_UP_IN_JOB)
  }
  return out
}

export function registerDocumentFactsJob(registry: JobRegistry): void {
  if (registry.has(DOCUMENT_FACTS_JOB)) return
  registry.register(DOCUMENT_FACTS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: DOCUMENT_FACTS_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const { organisations, documents } = await catchUpEveryOrganisation(ctx.db, ctx.signal)
      if (documents > 0) ctx.log.info('Facts of documents caught up', { event: 'specs.document_facts.caught_up', organisations, documents })
    },
  })
}
