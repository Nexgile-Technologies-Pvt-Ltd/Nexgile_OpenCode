/**
 * SOU-3: the agent job `same_value` (docs/specs/value-changes.md). The program found every place that still has the old value; a quick model
 * reads them beside the sentence that changed and says of each whether it is about the same thing, with its reason.
 *
 * Before it is asked, the runner looks through the whole code of the project's repositories: what no requirement rests on yet is found there.
 * Only the work of a change creates these jobs (work.ts), as the person who decided the change. The model gets its prompt and nothing else
 * (`noFiles`): what a sentence asks for is not done. Its answer says what a place means. It never writes into a page: a person looks at the
 * places and says which change.
 */
import { wholeProject, type OrgTx } from '@nexgile/db'
import { VALUE_CHANGE_LIMITS } from '@nexgile/platform-client'
import { EARS_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { buildValueMeaningPrompt, parseValueMeaningReply, VALUE_MEANING_LIMITS, type MeaningPlace } from '@nexgile/spec-model/value-meaning'
import { CODE_READING_LIMITS, type CodeReadingSearchRequest, type CodeReadingSearchResult } from '@nexgile/shared/protocol'
import { searchHits } from '../../code-index/reading.ts'
import { quickModelOf } from '../agent-chat/models.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind, type RunnerQuestions } from '../agent-jobs/service.ts'
import { authorizeSpecs } from '../authz.ts'
import type { ProjectRepository } from '../design-docs/code-rules.ts'
import { projectRepositories } from '../design-docs/project-repositories.ts'
import { projectWritingStandard } from '../templates.ts'
import type { ValueChangesEnv } from './env.ts'
import { codePlaces, codeQuery, finderOf } from './find.ts'
import { changeOfJob, insertPlaces, isAsked, nowOf, placeRows, readChange, readPlaces, writeChange, writePlaces, type ChangeRow, type FoundPlace, type PlaceRow } from './store.ts'

export const SAME_VALUE_KIND = 'same_value'
/** Lines of code that are asked about: more of them say that the number is no limit. */
const CODE_MAX = 40
const SEARCH_WAIT_MS = 5_000

interface SameValueReport extends Record<string, unknown> {
  kind: typeof SAME_VALUE_KIND
  changeId: string
  counts: { places: number; answered?: number }
}
interface Asked {
  changeId: string
  /** The places by their keys in the prompt. */
  places: Map<string, PlaceRow>
}

const PAGE_NAMES: Readonly<Record<string, string>> = { feature: 'Feature', requirements: 'Requirements', bugfix: 'Bug report', design: 'Design', tasks: 'Tasks', product: 'Product page', steering: 'Steering page', system_design: 'Design', contract: 'API contract' }
/** Where a place is, for the model. */
export function placeName(p: Pick<PlaceRow, 'foundOn' | 'pageKind' | 'name' | 'ref' | 'heading' | 'path' | 'line' | 'field'>): string {
  const page = `${PAGE_NAMES[p.pageKind ?? ''] ?? 'Page'} "${p.name}"${p.ref ? `, ${p.ref}` : ''}${p.heading ? `, under "${p.heading}"` : ''}`
  switch (p.foundOn) {
    case 'page':
      return page
    case 'title':
      return `Name of the page "${p.name}"`
    case 'test':
      return `Test case ${p.name}${p.field?.startsWith('steps.') ? `, step ${Number(p.field.split('.')[1]) + 1}, ${p.field.endsWith('expected') ? 'what should happen' : 'what to do'}` : ''}`
    case 'data':
      return `Test data "${p.name}", rule${p.ref ? ` ${p.ref}` : ''}`
    case 'item':
      return `Work item ${p.name}`
    case 'term':
      return `Meaning of the term "${p.name}"`
    case 'comment':
      return `Comment on ${page}`
    case 'drawing':
      return `Drawing "${p.name}"`
    case 'code':
      return `Code, ${p.path}, line ${p.line}`
    case 'release':
      return `Release ${p.name}`
  }
}

export function sameValueKind(envOf: () => ValueChangesEnv): AgentJobKind {
  return {
    kind: SAME_VALUE_KIND,
    automatable: false,

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (input.source !== 'automation' || !input.valueChange) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, { ...actor, source: 'person' }, 'document.suggest', { projectId: input.projectId })
      const { changeId, places } = input.valueChange
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: SAME_VALUE_KIND, changeId, counts: { places } } satisfies SameValueReport }
    },

    async buildRequest(tx, job, { modelWords }) {
      const env = envOf()
      const { orgId, projectId, requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      if (!env.flagEnabled({ orgId, userId: requestedBy })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const change = await wholeProject(tx, () => changeOfJob(tx, job.id))
      if (!change || change.state !== 'open') throw new AgentJobTargetGone('change_over')
      const { language } = await projectWritingStandard(tx, projectId)
      const repositories = change.codeLooked ? [] : (await projectRepositories(tx, projectId)).filter((r) => !r.removed)
      const context: Asked = { changeId: change.id, places: new Map() }
      const model = await quickModelOf(tx, projectId, modelWords)
      return {
        prompt: '',
        context,
        noFiles: true,
        ...(model ? { model } : {}),
        async collect(runner) {
          const code = await placesInCode(env, runner, { orgId, projectId, userId: requestedBy, jobId: job.id }, change, repositories)
          const now = await env.whole(orgId, 'specs.value_changes.ask', async (tx) => {
            const held = await readChange(tx, change.id, { lock: true })
            if (!held || held.state !== 'open') return null
            if (code) await keepCode(tx, held, code)
            return { change: held, places: await readPlaces(tx, held.id), origins: await namesOf(tx, held) }
          })
          if (!now) return { error: 'target_gone', detail: 'change_over', status: 'canceled' }
          const asked = now.places.filter(isAsked).slice(0, VALUE_MEANING_LIMITS.places)
          if (asked.length === 0) return { suggestionCount: 0, skippedCount: 0 }
          context.places = new Map(asked.map((p, i) => [`P${i + 1}`, p]))
          const { was, now: next, kind, origins } = now.change
          return buildValueMeaningPrompt({
            kind,
            was,
            now: next,
            origins: origins.slice(-3).map((o) => ({ name: [now.origins.get(o.documentId) ?? 'A page', o.ref].filter(Boolean).join(', '), was: o.was, now: o.now })),
            places: [...context.places].map(([key, p]): MeaningPlace => ({ key, name: placeName(p), sentence: p.sentence, written: p.written, hint: p.fit === 'same' ? null : p.fit })),
            language: EARS_LANGUAGES[language].englishName,
          })
        },
      }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const asked = raw as Asked
      if (!env.flagEnabled({ orgId: job.orgId, ...(job.requestedBy ? { userId: job.requestedBy } : {}) })) return { error: 'feature_disabled', status: 'canceled' }
      const answer = parseValueMeaningReply(result.reply, [...asked.places.keys()])
      if (!answer || answer.size === 0) return { error: 'no_verdict', detail: 'no_same_value_block' }
      await env.whole(job.orgId, 'specs.value_changes.keep_answer', async (tx) => {
        const change = await readChange(tx, asked.changeId, { lock: true })
        if (!change || change.agentJobId !== job.id) return
        const now = new Map((await readPlaces(tx, change.id)).map((p) => [p.id, p]))
        const said = [...asked.places].flatMap(([key, then]): PlaceRow[] => {
          const p = now.get(then.id)
          const meaning = answer.get(key)
          // somebody wrote another sentence there meanwhile, or said it already
          if (!p || !meaning || !isAsked(p) || p.sentence !== then.sentence) return []
          return [{ ...p, means: meaning.same === null ? 'unsure' : meaning.same ? 'same' : 'other', why: meaning.why || null, judgedBy: 'agent' }]
        })
        await writePlaces(tx, said, await nowOf(tx))
      })
      await saveReport(jobs, job, (r) => ({ ...r, counts: { places: asked.places.size, answered: answer.size } }))
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}

/** The pages where it changed, by what people call them. */
async function namesOf(tx: OrgTx, change: ChangeRow): Promise<Map<string, string>> {
  const rows = await tx.named('specs.value_changes.origin_names')<{ id: string; title: string }>`
    select d.id, coalesce(s.title, d.title) as title from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = any(string_to_array(${change.origins.map((o) => o.documentId).join(',')}, ',')::uuid[])`
  return new Map(rows.map((r) => [r.id, r.title]))
}

/** The lines of code that have it, in the repositories that this person may read; null when nobody could look. */
async function placesInCode(env: ValueChangesEnv, runner: RunnerQuestions, who: { orgId: string; projectId: string; userId: string; jobId: string }, change: ChangeRow, repositories: readonly ProjectRepository[]): Promise<FoundPlace[] | null> {
  if (change.codeLooked) return null
  const query = codeQuery(change)
  if (query === null || repositories.length === 0) return []
  const scope = await env.personScope(who)
  const names = new Map(repositories.filter((r) => !scope || scope.readable.has(r.id) || scope.readable.has(r.gitRepositoryId)).map((r) => [r.gitRepositoryId.toLowerCase(), r]))
  if (names.size === 0) return []
  const request: CodeReadingSearchRequest = { query, repositoryIds: [...names.values()].slice(0, CODE_READING_LIMITS.searchRepositories).map((r) => r.gitRepositoryId), session: `job:${who.jobId}`, waitMs: SEARCH_WAIT_MS }
  let answer: CodeReadingSearchResult
  try {
    answer = (await runner.ask('codeReading:search', request, SEARCH_WAIT_MS + CODE_READING_LIMITS.searchMs * 1.5 + 1_000)) as CodeReadingSearchResult
  } catch (err) {
    env.logger.info('Changed value: the code was not looked through', { event: 'specs.value_changes.code_not_searched', change_id: change.id, err })
    return null
  }
  const hits = searchHits(answer?.hits, (id) => names.get(id)?.gitRepositoryId)
  // a passage begins with the line before the one that was found
  const rows = hits.flatMap((h) => (h.text === null ? [] : [{ repositoryId: names.get(h.repositoryId.toLowerCase())!.id, repository: names.get(h.repositoryId.toLowerCase())!.fullName, path: h.path, line: Math.max(h.startLine, h.line - 1), lines: h.text }]))
  return codePlaces(rows, finderOf(change.facts)).slice(0, CODE_MAX)
}

/** Adds the lines that are not a place yet. */
async function keepCode(tx: OrgTx, change: ChangeRow, code: readonly FoundPlace[]): Promise<void> {
  const at = await nowOf(tx)
  const there = await readPlaces(tx, change.id)
  const keyOf = (p: Pick<PlaceRow, 'path' | 'line' | 'name'>) => JSON.stringify([p.name.toLowerCase(), p.path, p.line])
  const known = new Set(there.filter((p) => p.foundOn === 'code').map(keyOf))
  const more = code.filter((p) => !known.has(keyOf(p))).slice(0, Math.max(0, VALUE_CHANGE_LIMITS.places - there.length))
  await insertPlaces(tx, placeRows(change, more, (there.at(-1)?.place ?? 0) + 1), at)
  change.codeLooked = true
  await writeChange(tx, change, at)
}
