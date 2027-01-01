/**
 * Whoever meets a limit reads what is full, how many there can be and what to do now. Every limit that the server names in a refusal
 * (`limit_reached`, `details.limit`) has words in the web app: in `refusal-words.ts`, or in the model of its own page. Another reason to
 * refuse is in `refusal-words.test.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { applyProblem } from '../agent/chat/model'
import { changeProblem } from '../change-requests/model'
import { commentProblem } from '../comments/model'
import { feedbackProblem } from '../feedback/model'
import { workItemProblem } from '../items/errors'
import { LIMIT_KEYS, limitWords, planWords, SIZE_KEYS } from '../refusal-words'
import { specsProblem } from '../specs-errors'
import { testsProblem } from '../tests/errors'
import { en } from './fixtures'

const ROOT = resolve(import.meta.dir, '../../../../..')
const SERVER = join(ROOT, 'apps/platform-api/src')
const WEB = join(ROOT, 'apps/web/src')

const textsOf = (folder: string): Array<[string, string]> =>
  [...new Glob('**/*.{ts,tsx}').scanSync(folder)].map((path) => path.replaceAll('\\', '/')).filter((path) => !path.includes('__tests__') && !path.startsWith('studio/')).map((path) => [path, readFileSync(join(folder, path), 'utf8')])

/** The names of the limits, and where the server refuses with them. */
function limitsOfServer(): Map<string, string> {
  const found = new Map<string, string>()
  for (const [path, text] of textsOf(SERVER)) {
    for (const [, name] of text.matchAll(/limitReached\(\s*[\w.]+,\s*'([a-z_]+)'/g)) found.set(name!, path)
    for (const [, name] of text.matchAll(/'limit_reached'(?:(?!ApiError|refuse\()[^]){0,300}?limit: '([a-z_]+)'/g)) found.set(name!, path)
  }
  const store = readFileSync(join(SERVER, 'specs/store.ts'), 'utf8')
  const named = store.slice(store.indexOf('export type SpecsLimitName'), store.indexOf('export type LimitObserver'))
  for (const [, name] of named.matchAll(/\| '([a-z_]+)'/g)) if (!found.has(name!)) found.set(name!, 'specs/store.ts')
  return found
}

/** Pages with one limit alone: their model has the words of `limit_reached`, without the limit's name. */
const ONE_LIMIT: Readonly<Record<string, readonly string[]>> = {
  'account/own-secrets/model.ts': ['personal_secrets', 'personal_secrets_bytes'],
  'budgets/groups-model.ts': ['group_budgets'],
  'cloud/data/words.ts': ['data_connections'],
  'cloud/previews/share-model.ts': ['previews_per_workspace'],
  'cloud/security/problems.ts': ['findings_per_take'],
  'company-map/quality/problem.ts': ['company_map_questions'],
  'company-map/sources/words.ts': ['company_sources'],
  'roles/model.ts': ['own_roles'],
  'rule-sets/model.ts': ['rule_sets'],
  'settings/pages/publish-model.ts': ['publish_targets'],
  'settings/pages/repository-templates-model.ts': ['repository_templates_per_org'],
  'specs/api-callers/model.ts': ['api_caller_logs'],
  'specs/areas/model.ts': ['area_members_per_project'],
  'specs/agent/chat/share.ts': ['shared_chats_per_item'],
  'specs/automations/model.ts': ['automations_per_project'],
  'specs/change-requests/model.ts': ['change_requests'],
  'specs/components/CodeFolders.tsx': ['code_folders'],
  'specs/config-tables/model.ts': ['config_tables_per_project'],
  'specs/deputies/model.ts': ['deputies_per_person'],
  'specs/feedback/case-model.ts': ['decisions_per_theme_case'],
  'specs/feedback/connect/model.ts': ['feedback_senders_per_project'],
  'specs/feedback/desk/live-model.ts': ['lives_per_theme'],
  'specs/feedback/desk/model.ts': ['answers_per_theme'],
  'specs/feedback/model.ts': ['attachments_per_feedback_item'],
  'specs/figma/model.ts': ['figma_files_per_project'],
  'specs/guests/model.ts': ['guests_per_document'],
  'specs/items/context-model.ts': ['context_links_per_item'],
  'settings/pages/cloud-sign-in/problems.ts': ['cloud_sign_ins'],
  'settings/pages/connection-model.ts': ['knowledge_connections'],
  'specs/knowledge/label-model.ts': ['knowledge_labels'],
  'specs/knowledge/sharing-model.ts': ['knowledge_source_projects'],
  'specs/measurements/model.ts': ['measurement_imports'],
  'specs/migration/model.ts': ['rehearsals_per_spec'],
  'specs/new-repository/model.ts': ['repository_creations_per_project'],
  'specs/old-system-files/model.ts': ['old_system_file_rules'],
  'specs/parity/closing/model.ts': ['closing_points'],
  'specs/parity/runs/model.ts': ['parity_run_rules'],
  'specs/platform-upgrades/model.ts': ['platform_upgrades'],
  'specs/quality/entries-problem.ts': ['quality_entries_per_org'],
  'specs/question-sets/model.ts': ['question_sets', 'question_set_people', 'question_sets_proposed'],
  'specs/recovery/model.ts': ['recovery_areas'],
  'specs/repo/model.ts': ['export_contract_bytes', 'specs_per_export'],
  'specs/security/model.ts': ['people_per_finding'],
  'specs/sources/model.ts': ['requirement_sources'],
  'specs/standards/model.ts': ['exceptions_per_project'],
  'specs/terms/terms-model.ts': ['terms_per_org', 'terms_per_project'],
  'specs/topics/model.ts': ['own_topics_per_org'],
  'specs/trackers/model.ts': ['trackers_per_project'],
  'specs/unused-code/model.ts': ['usage_lists_per_project'],
  'specs/uploads/model.ts': ['code_imports_per_project', 'code_import_versions'],
}
/** Only an agent or a program meets these, and reads the server's own sentence; or the page never lets it come so far. */
const NOT_FOR_PEOPLE: readonly string[] = [
  'attachments_per_message', 'automation_note_changes', 'automation_notes', 'bugs_per_turn', 'company_map_streams', 'differences_per_run', 'event_streams_per_project', 'images_per_document', 'knowledge_links', 'learning_patterns', 'open_points_proposed', 'per_night',
  'proposals_per_message', 'run_reads', 'storage_quota', 'waiting', 'wireframe_versions',
]
/** What the server can do before its page is there. As soon as the web app calls one of these routes, its limits need words. */
const NO_PAGE_YET: ReadonlyArray<{ routes: readonly string[]; names: readonly string[] }> = [
  { routes: ['companyMapGraph.texts'], names: ['company_map_texts'] },
  { routes: ['companySources.join'], names: ['company_source_ways'] },
]
/** Words that a page of Studio and one of the company map share. */
const IN_STUDIO: Readonly<Record<string, string>> = { company_map_entries: 'studio/ontology/map-words.ts' }

const full = (limit: string, max: unknown = 5000) => ({ status: 422, code: 'limit_reached', message: `The limit ${limit} is reached.`, details: { limit, max } })
const words = (problem: { key: string; values?: Record<string, string | number> } | null) => (problem ? en(problem.key, problem.values) : null)

describe('the words of a limit', () => {
  const limits = limitsOfServer()
  const web = new Map(textsOf(WEB))

  test('every limit of the server has words for the person who meets it', () => {
    expect(limits.size).toBeGreaterThan(100)
    const said = new Set([...Object.values(ONE_LIMIT).flat(), ...NOT_FOR_PEOPLE])
    const all = [...web.values()].join('\n')
    for (const { routes, names } of NO_PAGE_YET) if (!routes.some((route) => all.includes(`'${route}`))) for (const name of names) said.add(name)
    for (const [name, path] of Object.entries(IN_STUDIO)) if (readFileSync(join(WEB, path), 'utf8').includes(`'${name}'`)) said.add(name)
    const missing = [...limits].filter(([name]) => !said.has(name) && !new RegExp(`['\\s]${name}(?:'|:)`).test(all)).map(([name, path]) => `${name} (${path})`)
    expect(missing).toEqual([])
  })

  test('the lists name nothing that is gone', () => {
    for (const [path, names] of Object.entries(ONE_LIMIT)) {
      expect([path, web.get(path)?.includes('limit_reached')]).toEqual([path, true])
      for (const name of names) expect([name, limits.has(name)]).toEqual([name, true])
    }
    expect([...NOT_FOR_PEOPLE, ...Object.keys(LIMIT_KEYS), ...Object.keys(SIZE_KEYS)].filter((name) => !limits.has(name))).toEqual([])
  })

  test('each is said with its number and what to do, on every page that meets it: also on one with words for its own limits', () => {
    for (const [limit, key] of Object.entries(LIMIT_KEYS)) {
      const refused = full(limit, 2000)
      for (const problem of [specsProblem, applyProblem, workItemProblem]) expect([limit, problem.name, problem(refused)]).toEqual([limit, problem.name, { key, values: { max: '2,000' } }])
      expect(en(key, { max: '2,000' }), limit).toMatch(/^[A-Z].* 2,000 .*\. .*\.$/)
    }
    for (const [limit, key] of Object.entries(SIZE_KEYS)) {
      expect(specsProblem(full(limit, 1_048_576))).toEqual({ key, values: { size: '1,024' } })
      expect(en(key, { size: '1,024' }), limit).toMatch(/^[A-Z].* at most 1,024 KB\. .*\.$/)
    }
    for (const problem of [feedbackProblem, changeProblem, testsProblem, commentProblem]) {
      expect([problem.name, words(problem(full('work_items_per_project')) as Parameters<typeof words>[0])]).toEqual([problem.name, en(LIMIT_KEYS.work_items_per_project!, { max: '5,000' })])
    }
  })

  test('another refusal, an unknown limit or one without its number has no sentence with a gap', () => {
    expect(limitWords({ ...full('work_items_per_project'), code: 'conflict' })).toBeNull()
    for (const limit of ['title_chars', 'toString', '']) expect(limitWords(full(limit))).toBeNull()
    expect(limitWords(full('work_items_per_project', null))).toBeNull()
    expect(limitWords(new Error('offline'))).toBeNull()
    expect(specsProblem(full('specs_per_project', null)).key).toBe('specs.project.errors.limitReached')
    expect(specsProblem(full('something_new')).key).toBe('specs.project.errors.limitReached')
    expect(workItemProblem(full('something_new')).key).toBe('specs.workItems.errors.limitReached')
  })

  test('what the plan does not allow is no fault of the page: storage, the agent and the rest', () => {
    const over = (limitKey?: string) => ({ status: 402, code: 'quota_exceeded', message: 'Over', details: { limitKey, limit: 1, used: 1, resetsAt: null } })
    expect(planWords(over('storage.bytes.max'))).toEqual({ key: 'specs.refusals.limits.storage' })
    expect(planWords(over('specs.agent.daily_cost'))).toEqual({ key: 'specs.agent.errors.dailyCost' })
    const held = (limitKey: string, more: object = {}) => ({ ...over(limitKey), details: { ...over(limitKey).details, held: true, ...more } })
    expect(planWords(held('specs.agent.daily_cost'))).toEqual({ key: 'specs.agent.errors.dailyCostHeld' })
    expect(planWords(held('specs.agent.daily_cost', { raisable: true }))).toEqual({ key: 'specs.agent.errors.dailyCostHeldRaisable' })
    expect(planWords(held('storage.bytes.max'))).toEqual({ key: 'specs.refusals.limits.storage' })
    for (const key of ['specs.agent.errors.dailyCostHeld', 'specs.agent.errors.dailyCostHeldRaisable']) {
      expect(en(key)).toContain('Try again in a few minutes')
      expect(en(key)).not.toMatch(/midnight|tomorrow|reached/)
    }
    for (const other of ['workspaces.max', 'toString', undefined]) expect(planWords(over(other))).toEqual({ key: 'specs.refusals.limits.plan' })
    expect(planWords(full('work_items_per_project'))).toBeNull()
    for (const problem of [specsProblem, commentProblem]) expect(problem(over('storage.bytes.max')).key).toBe('specs.refusals.limits.storage')
    expect(specsProblem({ status: 402, message: 'Over' }).key).toBe('specs.refusals.limits.plan')
  })

  test('nobody is sent to an admin: the numbers are the same for everybody', () => {
    for (const key of ['specs.project.errors.limitReached', ...Object.values(LIMIT_KEYS)]) expect(en(key, { max: '5' })).not.toMatch(/admin/i)
  })
})
