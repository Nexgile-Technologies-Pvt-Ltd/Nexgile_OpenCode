/**
 * DBR-6: the map of a plan of batch jobs as a system design document (docs/specs/batch-jobs.md): what is to be looked at, a
 * table and a drawing for each chain, and the latest ends (`@nexgile/spec-model/job-map`).
 *
 * The document is made once. After that, what a new import or newer code says comes as suggestions in the sections of the map,
 * and what people wrote under other headings stays. A document that somebody deleted is made anew.
 */
import type { OrgTx } from '@nexgile/db'
import { SUGGESTION_LIMITS, type WrittenJobMap } from '@nexgile/platform-client'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { jobMapMarkdown, withNewJobMap, type JobMapInput } from '@nexgile/spec-model/job-map'
import type { PlannedJob } from '@nexgile/spec-model/job-plan'
import { MAX_PROJECT_DOC_BYTES, SYSTEM_DESIGN_FRONT_MATTER_KIND } from '@nexgile/spec-model/project-docs'
import { nextFreeSpecName, slugifySpecName } from '@nexgile/spec-model/spec-names'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { placeHunk, planSuggestions } from '../agent-jobs/block-diff.ts'
import { createProjectDoc, lockProject } from '../project-docs.ts'
import type { ConnectedCode } from '../code-uses/machine.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { createBlockSuggestion, type SuggestionsEnv } from '../suggestions.ts'
import { projectWritingStandard } from '../templates.ts'
import type { CandidatesDeps } from './ask.ts'
import { jobsOf, mapOf } from './jobs.ts'
import { askJobs, type AnsweredJobs } from './jobs-code.ts'
import { conflict, requireJobs } from './service.ts'
import type { TableRow } from './store.ts'

/** What the suggestions of a map say of themselves; the ones that wait are found by its beginning. */
const NOTE = 'Map of batch jobs: '
const noteOf = (table: Pick<TableRow, 'name' | 'takenOn'>) => Array.from(`${NOTE}${table.name}, exported on ${table.takenOn}`).slice(0, SUGGESTION_LIMITS.noteChars).join('')

export interface MapEnv {
  code: CandidatesDeps
  suggestions: SuggestionsEnv
  specs: SpecsContext
}

/** The plan as the person saw it. */
async function seenPlan(tx: OrgTx, projectId: string, tableId: string, version: number, lock = false): Promise<TableRow> {
  const table = await requireJobs(tx, projectId, tableId, lock)
  if (table.version !== version) throw conflict('changed_meanwhile', 'The plan was imported again meanwhile: look at what it says now first.', { version: table.version })
  return table
}

type Code = { repository: string; answer: AnsweredJobs } | null

function markdownOf(table: TableRow, jobs: readonly PlannedJob[], code: Code, title: string, language: SpecLanguage): string {
  const input: JobMapInput = { title, plan: { name: table.name, system: table.system, takenOn: table.takenOn }, jobs, code: code && { ...code.answer.code, repository: code.repository } }
  return jobMapMarkdown(input, language, code ? { plan: code.answer.comparison.plan, comparison: code.answer.comparison } : undefined)
}

async function freeName(tx: OrgTx, projectId: string, plan: string): Promise<string> {
  const taken = new Set((await tx.named('specs.config_tables.map_names')<{ name: string }>`select name from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and name is not null`).map((row) => row.name))
  return nextFreeSpecName(slugifySpecName(`batch jobs ${plan}`) || 'batch-jobs', (name) => taken.has(name))
}

const TITLES: Record<SpecLanguage, (plan: string) => string> = { en: (plan) => `Batch jobs: ${plan}`, de: (plan) => `Batch-Jobs: ${plan}`, fr: (plan) => `Jobs batch : ${plan}` }

const record = (tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, tableId: string, data: { document_id: string; created: boolean; suggestions: number; with_code: boolean }) =>
  recordSpecsEvent(tx, ctx, { projectId, verb: 'specs.config_table.map_written', objectType: 'config_table', objectId: tableId, ...eventActor(actor), data: { project_id: projectId, table_id: tableId, ...data }, ...(actor.meta ? { meta: actor.meta } : {}) })

/** `repo`: one that the person may read; null: the plan alone. */
export async function writeJobMap(env: MapEnv, actor: SpecsChangeActor & { userId: string }, of: { orgId: string; projectId: string; tableId: string; version: number }, repo: ConnectedCode | null): Promise<WrittenJobMap> {
  const { orgId, projectId, tableId, version } = of
  const { userId } = actor
  const jobs = await env.code.db.withOrg(orgId, async (tx) => jobsOf(tx, await seenPlan(tx, projectId, tableId, version)), { userId, name: 'specs.config_tables.map_plan' })
  let code: Code = null
  if (repo) {
    const answer = await askJobs(env.code, { orgId, projectId, userId }, repo, jobs)
    if (answer.state !== 'answered') throw conflict('code_not_answered', 'The code of this repository does not answer now: try again, or write the map without it.', { state: answer.state })
    code = { repository: repo.fullName, answer }
  }

  const made = await env.code.db.withOrg(
    orgId,
    async (tx): Promise<{ done: WrittenJobMap } | { document: NonNullable<Awaited<ReturnType<typeof mapOf>>>; markdown: string; reply: string; note: string }> => {
      // the project before the table, as for whoever imports it: a new map is a document of the project
      await lockProject(tx, projectId)
      const table = await seenPlan(tx, projectId, tableId, version, true)
      const { language } = await projectWritingStandard(tx, projectId)
      const there = await mapOf(tx, table)
      if (!there) {
        const title = Array.from(TITLES[language](table.name)).slice(0, env.specs.limits.maxTitleChars).join('')
        const markdown = markdownOf(table, jobs, code, title, language)
        // a long document: the agent reads it when somebody asks for it, whatever the project's own template says
        const compose = () => `---\ninclusion: manual\nkind: ${SYSTEM_DESIGN_FRONT_MATTER_KIND}\nscope: overview\n---\n\n${markdown}`
        const doc = await createProjectDoc(tx, env.specs, actor, projectId, { kind: 'system_design', scope: 'overview', name: await freeName(tx, projectId, table.name), title, compose })
        await tx.named('specs.config_tables.set_map')`update config_tables set document_id = ${doc.id} where org_id = ${tx.orgId} and id = ${tableId}`
        await record(tx, env.specs, actor, projectId, tableId, { document_id: doc.id, created: true, suggestions: 0, with_code: code !== null })
        return { done: { document: { id: doc.id, name: doc.name ?? '', title: doc.title }, created: true, suggestions: 0 } }
      }
      const [now] = await tx.named('specs.config_tables.map_text')<{ markdown: string; approved: boolean; waiting: number }>`
        select d.markdown, d.lock = 'approved' as approved, (select count(*)::int from spec_suggestions s where s.org_id = d.org_id and s.document_id = d.id and s.status = 'pending' and s.note like ${`${NOTE}%`}) as waiting
        from spec_documents d where d.org_id = ${tx.orgId} and d.id = ${there.id}`
      if (now!.approved) throw conflict('document_locked', 'The map is approved: open it for editing again first.')
      if (now!.waiting > 0) throw conflict('suggestions_open', 'The map has suggestions from here that nobody decided yet: accept them or turn them down first.', { suggestions: now!.waiting, documentId: there.id })
      const markdown = markdownOf(table, jobs, code, there.title, language)
      const reply = withNewJobMap(now!.markdown, markdown)
      if (Buffer.byteLength(reply, 'utf8') > MAX_PROJECT_DOC_BYTES) throw limitReached(env.specs, 'document_bytes', MAX_PROJECT_DOC_BYTES)
      return { document: there, markdown: now!.markdown, reply, note: noteOf(table) }
    },
    { userId, name: 'specs.config_tables.map' },
  )
  if ('done' in made) return made.done

  const { document, note } = made
  const plan = planSuggestions({ base: made.markdown, reply: made.reply, kind: 'system_design' })
  if (plan.suggestions.length === 0) throw conflict('nothing_new', 'The map says all of it already.')
  const own = new Set<string>()
  let stopped: ApiError | null = null
  for (const planned of plan.suggestions) {
    try {
      const result = await createBlockSuggestion(env.suggestions, actor, orgId, document.id, {
        note,
        place: (doc) => {
          const at = placeHunk(doc, plan.baseKeys, planned.hunk, own)
          return at ? { ...at, markdown: planned.markdown } : null
        },
      })
      if (!('skipped' in result)) own.add(result.row.id)
    } catch (err) {
      if (!(err instanceof ApiError) || own.size === 0) throw err
      // what was suggested stays, and the rest is offered again once it is decided
      stopped = err
      break
    }
  }
  if (own.size === 0) throw stopped ?? conflict('document_changed', 'Somebody changes the map just now: try again.')
  await env.code.db.withOrg(orgId, (tx) => record(tx, env.specs, actor, projectId, tableId, { document_id: document.id, created: false, suggestions: own.size, with_code: code !== null }), { userId, name: 'specs.config_tables.map_written' })
  return { document, created: false, suggestions: own.size }
}
