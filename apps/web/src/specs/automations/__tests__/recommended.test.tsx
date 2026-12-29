/**
 * AUTO-2.2: the Recommended automations in the web app, read directly (`model.ts`) and through the rendered views with
 * the real English strings:
 *
 * - the section on the Automations page: nothing while the app offers no entry; each entry's name, description,
 *   trigger (a code push names "the repository you choose") and skill; Add only for those who manage automations, once
 *   per project, or once per repository for a code push (the repositories left in a labelled picker; none connected,
 *   or every one used, said so); the automations made from it, with Update available; the status after an Add, and a
 *   failed Add under its entry (with a link to the automation the project has already);
 * - SYNC-1.2: Add on an entry with a first check asks first (what it reads in the repository chosen, the estimate,
 *   where a run stops; RPO-13: what a typical month costs once it is on), and the status links the first check's run;
 * - Update available in the project's list;
 * - the automation's page: the entry and version it came from, an entry no longer offered, Update available with
 *   Review the update (only for those who manage automations), what the new version changes and what stays, the
 *   warning for unsaved changes in the form, and the sentences of a refused update.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type Automation, type RecommendedAutomation } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { automationChips } from '../AutomationsHome'
import {
  addRecommendedProblem,
  entryNeedsKnowledgeFile,
  entryNeedsRepository,
  firstRunPlan,
  mayAdd,
  recommendedTriggerWords,
  loadKnowledgeFileOptions,
  repositoriesToAdd,
  updateChanges,
  updateRecommendedProblem,
} from '../model'
import { RecommendedSection, RecommendedUpdate, type RecommendedSectionProps, type RecommendedUpdateProps } from '../RecommendedParts'

const ORG_SLUG = 'acme-dev'
const PROJECT = '00000000-0000-4000-8000-000000000501'
const A1 = '00000000-0000-4000-8000-00000000a001'
const A2 = '00000000-0000-4000-8000-00000000a002'
const REPO1 = '00000000-0000-4000-8000-00000000e001'
const REPO2 = '00000000-0000-4000-8000-00000000e002'
const ANN = '00000000-0000-4000-8000-0000000000b1'
const T0 = '2026-12-03T09:00:00.000Z'
const SCRIPT = '<script>alert(1)</script>'

const tr = (key: string) => en(key)
const err = (status: number, code: string, details?: unknown) => new PlatformApiError({ status, code: code as PlatformApiError['code'], message: 'x', ...(details === undefined ? {} : { details }) })

const RESTRICTIONS = {
  maxCostUsdPerRun: 0.5,
  maxRunsPerDay: 10,
  cloudTaskPermissionMode: 'safe',
  mayChangeWorkItemStatus: false,
  mayOpenPullRequests: false,
  webhookAllowedHosts: [],
  allowedSourceSlugs: [],
} as const satisfies Automation['restrictions']

function entry(over: Partial<RecommendedAutomation> = {}): RecommendedAutomation {
  return {
    id: 'review-design',
    version: 1,
    name: 'Review design changes',
    description: 'After someone edits a design, checks it against the design writing rules.',
    skill: 'design-writing-rules',
    trigger: { type: 'document_edited', kinds: ['design'], quietMinutes: 10 },
    action: { type: 'agent_prompt', instructions: 'Read the edited design. Comment on each passage that breaks a rule.', tools: { comment_on_document: 'allow', suggest_spec_change: 'deny' }, skill: 'design-writing-rules' },
    restrictions: { ...RESTRICTIONS, webhookAllowedHosts: [], allowedSourceSlugs: [] },
    added: [],
    adminsOnly: false,
    ...over,
  } as RecommendedAutomation
}

const PUSH = (over: Partial<RecommendedAutomation> = {}) =>
  entry({ id: 'code-drift', name: 'Check code against the design', description: 'After a push, compares the code with the design.', skill: null, trigger: { type: 'code_push', branches: ['main'] }, action: { type: 'agent_prompt', instructions: 'Compare.', tools: {}, skill: null }, ...over })

function automation(over: Partial<Automation> = {}): Automation {
  return {
    id: A1,
    projectId: PROJECT,
    name: 'Review design changes',
    enabled: false,
    state: 'disabled',
    pausedReason: null,
    trigger: { type: 'document_edited', kinds: ['design'], quietMinutes: 10 },
    action: { type: 'agent_prompt', instructions: 'Read the edited design. Comment on each passage that breaks a rule.', tools: { comment_on_document: 'allow', suggest_spec_change: 'deny' }, skill: 'design-writing-rules' },
    restrictions: { ...RESTRICTIONS, webhookAllowedHosts: [], allowedSourceSlugs: [] },
    acceptedRestrictions: { ...RESTRICTIONS, webhookAllowedHosts: [], allowedSourceSlugs: [] },
    runAs: { userId: ANN, name: 'Ann Editor', acceptedAt: T0 },
    pendingRunAs: null,
    nextRunAt: null,
    lastRun: null,
    createdBy: { userId: ANN, name: 'Ann Editor' },
    createdAt: T0,
    updatedAt: T0,
    recommended: { entryId: 'review-design', version: 1, latestVersion: 2, updateAvailable: true },
    ...over,
  } as Automation
}

const REPOS = [
  { id: REPO1, fullName: 'acme/api' },
  { id: REPO2, fullName: 'acme/web' },
]

/** SYNC-1.2: Detect code drift as the API lists it: 3 design documents with code links into acme/api, none into acme/web. */
const DRIFT = (over: Partial<RecommendedAutomation> = {}) =>
  entry({
    id: 'detect-code-drift',
    name: 'Detect code drift',
    description: 'After a push to the default branch, compares the changed code with the documents that link it.',
    skill: 'detect-code-drift',
    trigger: { type: 'code_push', branches: [], linkedFilesOnly: true },
    action: { type: 'agent_prompt', instructions: 'Compare.', tools: { comment_on_document: 'allow', suggest_spec_change: 'deny' }, skill: 'detect-code-drift' },
    firstRun: {
      scope: 'design_documents_with_code_links',
      documents: 3,
      estimatedCostUsd: 0.15,
      maxCostUsd: 0.5,
      monthlyRuns: 20,
      monthlyCostUsd: 2,
      repositories: [
        { repositoryId: REPO1, documents: 3, estimatedCostUsd: 0.15, monthlyCostUsd: 2 },
        { repositoryId: REPO2, documents: 0, estimatedCostUsd: 0, monthlyCostUsd: 0 },
      ],
    },
    ...over,
  })

const FILE1 = '00000000-0000-4000-8000-00000000f001'
const FILE2 = '00000000-0000-4000-8000-00000000f002'
const FILES = [
  { id: FILE1, name: 'Architecture standards', origin: 'project' as const },
  { id: FILE2, name: `Company standards ${SCRIPT}`, origin: 'organisation' as const },
]
/** SYNC-5: Architecture standards, which checks designs against a knowledge file the person picks. */
const STANDARDS = (over: Partial<RecommendedAutomation> = {}) =>
  entry({ id: 'architecture-standards', name: 'Architecture standards', description: 'Checks each edited design against your standards.', skill: 'review-design', knowledgeFileRequired: true, ...over })

function section(over: Partial<RecommendedSectionProps> = {}) {
  const props: RecommendedSectionProps = {
    orgSlug: ORG_SLUG,
    projectKey: 'NEX',
    state: { status: 'ready', items: [entry(), PUSH()], canManage: true },
    canSetRisky: true,
    automations: [],
    repositories: REPOS,
    adding: null,
    problems: {},
    added: null,
    onAdd: () => undefined,
    onRetry: () => undefined,
    ...over,
  }
  return render(<RecommendedSection {...props} />)
}

/** The rendered markup of one entry. */
const cardOf = (html: string, id: string) => {
  const start = html.indexOf(`data-recommended="${id}"`)
  const end = html.indexOf('</li>', html.indexOf('data-recommended-trigger', start))
  return html.slice(start, html.indexOf('data-recommended="', start + 10) > 0 ? html.indexOf('data-recommended="', start + 10) : undefined).slice(0, Math.max(end - start, 0) + 2000)
}

// ── the model ───────────────────────────────────────────────────────────────

describe('a Recommended entry in words', () => {
  test("a code push names the repository the person will choose; other triggers read as an automation's", () => {
    const push = recommendedTriggerWords(PUSH().trigger, 'en', tr)
    expect(en(push.key, push.values)).toBe('A push to main in the repository you choose')
    const edited = recommendedTriggerWords(entry().trigger, 'en', tr)
    expect(en(edited.key, edited.values)).toBe('A document is edited (Design), 10 quiet minutes later')
    expect(entryNeedsRepository(PUSH())).toBe(true)
    expect(entryNeedsRepository(entry())).toBe(false)
  })

  test("a code push may be added once per repository: the ones its automations use are left out", () => {
    const made = [{ id: A1, trigger: { type: 'code_push', repositoryId: REPO1, branches: ['main'] } }] as Array<Pick<Automation, 'id' | 'trigger'>>
    const added = PUSH({ added: [{ automationId: A1, name: 'Check code against the design', version: 1, updateAvailable: false, changesTrigger: false }] })
    expect(repositoriesToAdd(added, made, REPOS)).toEqual([REPOS[1]])
    // an automation the list does not have (deleted meanwhile) uses none
    expect(repositoriesToAdd(added, [], REPOS)).toEqual(REPOS)
    expect(repositoriesToAdd(entry(), made, REPOS)).toEqual([])
    expect(mayAdd(added, true, 1)).toBe(true)
    expect(mayAdd(added, true, 0)).toBe(false)
    expect(mayAdd(added, false, 1)).toBe(false)
    expect(mayAdd(entry(), true, 0)).toBe(true)
    expect(mayAdd(entry({ added: [{ automationId: A1, name: 'x', version: 1, updateAvailable: false, changesTrigger: false }] }), true, 0)).toBe(false)
  })

  test('SYNC-1.2: a push that must change a linked file says so; the first check for the repository chosen: its documents, at most 30 read, the estimate; none with nothing to read or no first run', () => {
    const words = recommendedTriggerWords(DRIFT().trigger, 'en', tr)
    expect(en(words.key, words.values)).toBe(en('specs.automations.trigger.codePushDefaultLinked', { repository: en('specs.automations.recommended.yourRepository') }))
    expect(firstRunPlan(DRIFT(), REPO1)).toEqual({ documents: 3, checked: 3, estimatedCostUsd: 0.15, maxCostUsd: 0.5, monthlyRuns: 20, monthlyCostUsd: 2 })
    expect(firstRunPlan(DRIFT(), REPO2)).toBeNull()
    expect(firstRunPlan(DRIFT(), null)).toBeNull()
    expect(firstRunPlan(DRIFT(), '00000000-0000-4000-8000-00000000e009')).toBeNull()
    const many = DRIFT({ firstRun: { scope: 'design_documents_with_code_links', documents: 45, estimatedCostUsd: 1.5, maxCostUsd: 2, monthlyRuns: 20, monthlyCostUsd: 2, repositories: [{ repositoryId: REPO1, documents: 45, estimatedCostUsd: 1.5, monthlyCostUsd: 2 }] } })
    expect(firstRunPlan(many, REPO1)).toEqual({ documents: 45, checked: 30, estimatedCostUsd: 1.5, maxCostUsd: 2, monthlyRuns: 20, monthlyCostUsd: 2 })
    expect(firstRunPlan(PUSH(), REPO1)).toBeNull()
    expect(firstRunPlan(entry({ firstRun: null }), null)).toBeNull()
    // an entry with a first run and no repository: the project's documents
    const projectWide = entry({ firstRun: { scope: 'design_documents_with_code_links', documents: 2, estimatedCostUsd: 0.1, maxCostUsd: 0.5, monthlyRuns: 20, monthlyCostUsd: 2, repositories: [] } })
    expect(firstRunPlan(projectWide, null)).toEqual({ documents: 2, checked: 2, estimatedCostUsd: 0.1, maxCostUsd: 0.5, monthlyRuns: 20, monthlyCostUsd: 2 })
  })

  test('LRN-1: an entry for Owners and Admins alone says so to an Editor, and has no Add; whoever may only read is told nothing of it', () => {
    const build = entry({ id: 'build-it', name: 'Build it', skill: null, adminsOnly: true, action: { type: 'cloud_task', prompt: 'Build it.', useTriggerWorkItem: true } })
    const shown = (canManage: boolean, canSetRisky: boolean, over: Partial<RecommendedAutomation> = {}) => section({ state: { status: 'ready', items: [{ ...build, ...over }], canManage }, canSetRisky })
    expect(shown(true, true)).toContain('data-recommended-add=""')
    expect(shown(true, true)).not.toContain('data-recommended-admins-only')
    expect(shown(true, false)).not.toContain('data-recommended-add=""')
    expect(shown(true, false)).toContain(en('specs.automations.recommended.adminsOnly'))
    // LRN-4: this one opens no pull request, it reads what everybody said
    expect(shown(true, false, { id: 'improve-skills' })).toContain(en('specs.automations.errors.adminsOnlyLearning'))
    expect(shown(true, false, { id: 'improve-skills' })).not.toContain(en('specs.automations.recommended.adminsOnly'))
    expect(shown(false, false)).not.toContain('data-recommended-admins-only')
    expect(shown(true, false, { added: [{ automationId: A1, name: 'Build it', version: 1, updateAvailable: false, changesTrigger: false }] })).not.toContain('data-recommended-admins-only')
    expect(shown(true, false, { adminsOnly: false })).toContain('data-recommended-add=""')
  })

  test('LRN-1: a new version of a cloud task whose prompt changed says that its instructions change', () => {
    const task = (prompt: string) => ({ type: 'cloud_task' as const, prompt, useTriggerWorkItem: true })
    expect(updateChanges(task('Build it.'), task('Build it well.'))).toMatchObject({ actionType: false, instructions: true, nothing: false })
    expect(updateChanges(task('Build it.'), task('Build it.'))).toMatchObject({ instructions: false, nothing: true })
  })

  test("a failed Add: already added (with the automation), no longer offered, the repository, the rest as an automation's", () => {
    expect(addRecommendedProblem(err(409, 'conflict', { reason: 'already_added', automationId: A1 }))).toEqual({ key: 'specs.automations.recommended.errors.alreadyAdded', automationId: A1 })
    expect(addRecommendedProblem(err(404, 'not_found'))).toEqual({ key: 'specs.automations.recommended.errors.notOffered', offered: false })
    expect(addRecommendedProblem(err(400, 'validation_failed', [{ path: 'body.repositoryId', message: 'is required' }]))).toEqual({ key: 'specs.automations.recommended.errors.repository', repository: true })
    expect(addRecommendedProblem(err(400, 'limit_reached', { max: 50 })).key).toBe('specs.automations.errors.limitReached')
    expect(addRecommendedProblem(err(503, 'feature_disabled')).key).toBe('specs.automations.errors.featureDisabled')
    expect(addRecommendedProblem(err(403, 'forbidden')).notAllowed).toBe(true)
  })

  test('SYNC-5: an entry that checks against a knowledge file asks for one; a refused file is said under its picker', () => {
    expect(entryNeedsKnowledgeFile(STANDARDS())).toBe(true)
    expect(entryNeedsKnowledgeFile(entry())).toBe(false)
    expect(entryNeedsKnowledgeFile(PUSH())).toBe(false)
    expect(addRecommendedProblem(err(400, 'validation_failed', [{ path: 'body.knowledgeFileId', message: 'is required' }]))).toEqual({ key: 'specs.automations.recommended.errors.knowledgeFile', knowledgeFile: true })
  })

  test('what an update changes: the instructions, the skill, each tool whose setting moves; nothing else', () => {
    const now = automation().action
    expect(updateChanges(now, now)).toEqual({ actionType: false, instructions: false, skill: null, tools: [], nothing: true })
    const next = { type: 'agent_prompt' as const, instructions: 'Read it twice.', tools: { comment_on_document: 'confirm' as const, add_comment: 'deny' as const }, skill: null }
    expect(updateChanges(now, next)).toEqual({
      actionType: false,
      instructions: true,
      skill: { from: 'design-writing-rules', to: null },
      // suggest_spec_change was Deny, its default (Confirm) now
      tools: [
        { tool: 'suggest_spec_change', from: 'deny', to: 'confirm' },
        { tool: 'comment_on_document', from: 'allow', to: 'confirm' },
        // DFT-2: it goes with the comments until a version names it
        { tool: 'report_difference', from: 'allow', to: 'confirm' },
        { tool: 'add_comment', from: 'confirm', to: 'deny' },
      ],
      nothing: false,
    })
    // someone made it a webhook since: it becomes an agent prompt again
    expect(updateChanges({ type: 'webhook', url: 'https://hooks.example.com/x', headers: [] } as unknown as Automation['action'], next)).toMatchObject({ actionType: true, instructions: true, nothing: false })
  })

  test('a refused update: each conflict asks to read again; a write the run-as person may not Allow says nothing changed', () => {
    expect(updateRecommendedProblem(err(409, 'conflict', { reason: 'version_changed', latestVersion: 3 }))).toEqual({ key: 'specs.automations.recommended.errors.versionChanged', values: { version: 3 }, reload: true })
    expect(updateRecommendedProblem(err(409, 'conflict', { reason: 'up_to_date', latestVersion: 2 }))).toEqual({ key: 'specs.automations.recommended.errors.upToDate', reload: true })
    expect(updateRecommendedProblem(err(409, 'conflict', { reason: 'not_offered' }))).toEqual({ key: 'specs.automations.recommended.errors.noLongerOffered', reload: true })
    expect(updateRecommendedProblem(err(409, 'conflict', { reason: 'not_recommended' }))).toEqual({ key: 'specs.automations.recommended.errors.notRecommended', reload: true })
    expect(updateRecommendedProblem(err(422, 'invalid_action', { reason: 'run_as_not_allowed', tool: 'comment_on_document', userId: ANN }))).toEqual({ key: 'specs.automations.recommended.errors.toolNotAllowed', values: { tool: 'comment_on_document' } })
    const other = updateRecommendedProblem(err(403, 'forbidden'))
    expect(other.notAllowed).toBe(true)
    expect('draftField' in other).toBe(false)
  })
})

// ── the section on the Automations page ─────────────────────────────────────

describe('the Recommended section', () => {
  test('nothing while the catalogue is read or offers nothing; a failed read says so with Try again', () => {
    expect(section({ state: { status: 'loading' } })).toBe('')
    expect(section({ state: { status: 'ready', items: [], canManage: true } })).toBe('')
    const failed = section({ state: { status: 'error', problem: { key: 'specs.project.errors.network' } } })
    expect(failed).toContain('data-recommended-error')
    expect(textOf(failed)).toContain('Recommended')
    expect(textOf(failed)).toContain(en('specs.project.retry'))
  })

  test('each entry: its name as a heading, what it does, its trigger, the action and the skill; one Add each for an Editor', () => {
    const html = section()
    const text = textOf(html)
    expect(html).toMatch(/<h2 id="[^"]+-title"[^>]*>Recommended<\/h2>/)
    expect(text).toContain(en('specs.automations.recommended.intro'))
    expect(text).toContain('Review design changes')
    expect(text).toContain('After someone edits a design, checks it against the design writing rules.')
    expect(html).toContain('data-recommended-skill="">design-writing-rules</dd>')
    expect(text).toContain('A push to main in the repository you choose')
    expect(text).toContain('Agent with a prompt')
    expect(html.match(/data-recommended-add=""/g)).toHaveLength(2)
    // each card is named by its heading
    const labelled = [...html.matchAll(/<li [^>]*aria-labelledby="([^"]+)"[^>]*data-recommended="/g)].map((m) => m[1]!)
    expect(labelled).toHaveLength(2)
    for (const id of labelled) expect(html).toContain(`<h3 id="${id}"`)
    // and so is its Add: "Add Review design changes", not two times "Add"
    const adds = [...html.matchAll(/<button[^>]*data-recommended-add=""[^>]*>/g)].map(([button]) => /aria-labelledby="([^"]+)"/.exec(button)![1]!.split(' '))
    expect(adds.map(([, name]) => name)).toEqual(labelled)
    for (const [own] of adds) expect(html).toContain(`id="${own}"`)
  })

  test('SYNC-5: an entry that checks against a knowledge file: a labelled picker of the files, nothing chosen for the person, the organisation\'s marked, with its hint; Add', () => {
    const html = section({ state: { status: 'ready', items: [STANDARDS()], canManage: true }, knowledgeFiles: FILES })
    const card = cardOf(html, 'architecture-standards')
    const select = /<select[^>]*id="([^"]+)"[^>]*data-recommended-knowledge-file=""/.exec(card)
    expect(select).not.toBeNull()
    expect(card).toContain(`<label for="${select![1]}"`)
    expect(card).toContain('required=""')
    expect(card).toMatch(new RegExp(`<option value="" selected="">${en('specs.automations.recommended.knowledgeFileChoose')}</option>`))
    expect(card).toContain(`<option value="${FILE1}">Architecture standards</option>`)
    // a file's name is text: the script tag is escaped, never run
    expect(card).toContain(`<option value="${FILE2}">Company standards &lt;script&gt;alert(1)&lt;/script&gt; (organisation)</option>`)
    expect(card).not.toContain(SCRIPT)
    expect(textOf(card)).toContain(en('specs.automations.recommended.knowledgeFile'))
    expect(textOf(card)).toContain(en('specs.automations.recommended.knowledgeFileHint'))
    expect(card).toContain('data-recommended-add=""')
    expect(card).not.toContain('data-recommended-no-knowledge-file')
  })

  test('SYNC-5: no knowledge file yet: it says to add one first, with a link to the project\'s Knowledge, and offers no Add; nothing while the files are read; a Viewer sees no picker', () => {
    const none = cardOf(section({ state: { status: 'ready', items: [STANDARDS()], canManage: true }, knowledgeFiles: [] }), 'architecture-standards')
    expect(none).toContain('data-recommended-no-knowledge-file')
    expect(textOf(none)).toContain(en('specs.automations.recommended.noKnowledgeFile'))
    expect(none).toContain(`href="/o/${ORG_SLUG}/specs/NEX/knowledge"`)
    expect(none).not.toContain('data-recommended-add=""')
    expect(none).not.toContain('data-recommended-knowledge-file=""')
    // the server failed: whether there are any is not known, so nobody is told to add one
    const unknown = cardOf(section({ state: { status: 'ready', items: [STANDARDS()], canManage: true }, knowledgeFiles: null, knowledgeFailed: true }), 'architecture-standards')
    expect(textOf(unknown)).toContain(en('specs.automations.recommended.knowledgeFilesFailed'))
    expect(unknown).not.toContain('data-recommended-no-knowledge-file')
    expect(unknown).not.toContain('data-recommended-add=""')
    const reading = cardOf(section({ state: { status: 'ready', items: [STANDARDS()], canManage: true }, knowledgeFiles: null }), 'architecture-standards')
    expect(reading).not.toContain('data-recommended-no-knowledge-file')
    expect(reading).not.toContain('data-recommended-add=""')
    const viewer = cardOf(section({ state: { status: 'ready', items: [STANDARDS()], canManage: false }, knowledgeFiles: FILES }), 'architecture-standards')
    expect(viewer).not.toContain('data-recommended-knowledge-file=""')
    expect(viewer).not.toContain('data-recommended-no-knowledge-file')
    // added already: neither the picker nor the notice
    const added = cardOf(section({ state: { status: 'ready', items: [STANDARDS({ added: [{ automationId: A1, name: 'Architecture standards', version: 1, updateAvailable: false, changesTrigger: false }] })], canManage: true }, knowledgeFiles: [] }), 'architecture-standards')
    expect(added).not.toContain('data-recommended-no-knowledge-file')
    expect(added).not.toContain('data-recommended-knowledge-file=""')
  })

  test('SYNC-5: a refused file: the picker is marked invalid and points at the sentence under the entry', () => {
    const html = section({ state: { status: 'ready', items: [STANDARDS()], canManage: true }, knowledgeFiles: FILES, problems: { 'architecture-standards': { key: 'specs.automations.recommended.errors.knowledgeFile', knowledgeFile: true } } })
    const card = cardOf(html, 'architecture-standards')
    const select = /<select([^>]*)data-recommended-knowledge-file=""/.exec(card)![1]!
    expect(select).toContain('aria-invalid="true"')
    const describedBy = /aria-describedby="([^"]+)"/.exec(select)![1]!
    expect(card).toContain(`id="${describedBy}"`)
    expect(textOf(card)).toContain(en('specs.automations.recommended.errors.knowledgeFile'))
  })

  test('a code push: a labelled picker of the repositories left, the first chosen', () => {
    const html = section({ state: { status: 'ready', items: [PUSH()], canManage: true } })
    const select = html.match(/<select id="([^"]+)"[^>]*data-recommended-repository=""/)
    expect(select).not.toBeNull()
    expect(html).toContain(`<label for="${select![1]}"`)
    expect(html).toContain('>acme/api</option>')
    expect(html).toContain('>acme/web</option>')
    expect(html).toMatch(/<option value="[^"]+" selected="">acme\/api<\/option>/)
  })

  test("a code push with no repository connected, or added for each one: said, no Add; while the repositories are read: no Add yet", () => {
    const none = section({ state: { status: 'ready', items: [PUSH()], canManage: true }, repositories: [] })
    expect(textOf(none)).toContain(en('specs.automations.recommended.noRepository'))
    expect(none).not.toContain('data-recommended-add=""')
    const made = [
      { id: A1, trigger: { type: 'code_push', repositoryId: REPO1, branches: ['main'] } },
      { id: A2, trigger: { type: 'code_push', repositoryId: REPO2, branches: ['main'] } },
    ] as Array<Pick<Automation, 'id' | 'trigger'>>
    const both = PUSH({ added: [{ automationId: A1, name: 'Drift (api)', version: 1, updateAvailable: false, changesTrigger: false }, { automationId: A2, name: 'Drift (web)', version: 1, updateAvailable: false, changesTrigger: false }] })
    const every = section({ state: { status: 'ready', items: [both], canManage: true }, automations: made })
    expect(textOf(every)).toContain(en('specs.automations.recommended.everyRepository'))
    expect(every).not.toContain('data-recommended-add=""')
    const reading = section({ state: { status: 'ready', items: [PUSH()], canManage: true }, repositories: null })
    expect(reading).not.toContain('data-recommended-add=""')
    expect(reading).not.toContain('data-recommended-no-repository')
    // the server could not say which there are: nobody is told to connect one
    const failed = section({ state: { status: 'ready', items: [PUSH()], canManage: true }, repositories: 'failed' })
    expect(textOf(failed)).toContain(en('specs.automations.recommended.repositoriesFailed'))
    expect(failed).not.toContain('data-recommended-add=""')
    expect(failed).not.toContain('data-recommended-no-repository')
  })

  test('an entry the project has: its automations with their version and Update available, and no second Add', () => {
    const html = section({ state: { status: 'ready', items: [entry({ version: 2, added: [{ automationId: A1, name: `Mine ${SCRIPT}`, version: 1, updateAvailable: true, changesTrigger: false }] })], canManage: true } })
    expect(html).toContain(`href="/o/acme-dev/specs/NEX/automations/${A1}"`)
    expect(textOf(html)).toContain(`Added as Mine ${SCRIPT} version 1`)
    expect(html).not.toContain('<script>')
    expect(html).toContain('data-automation-update-available')
    expect(html).not.toContain('data-recommended-add=""')
  })

  test('a Viewer reads the entries without Add', () => {
    const html = section({ state: { status: 'ready', items: [entry(), PUSH()], canManage: false } })
    expect(textOf(html)).toContain(en('specs.automations.recommended.introRead'))
    expect(html).not.toContain('data-recommended-add=""')
    expect(html).not.toContain('data-recommended-repository')
    expect(html).not.toContain('data-recommended-no-repository')
  })

  test('while one Add is on its way: every Add waits, the one sent says Adding…', () => {
    const html = section({ adding: 'review-design' })
    expect(html.match(/<button[^>]*disabled=""[^>]*data-recommended-add=""/g)).toHaveLength(2)
    expect(textOf(cardOf(html, 'review-design'))).toContain(en('specs.automations.recommended.adding'))
  })

  test('after an Add: the status says it is off, with a link to turn it on', () => {
    const html = section({ added: { automationId: A1, name: 'Review design changes' } })
    expect(html).toMatch(/<p role="status"[^>]*data-recommended-added-status=""/)
    expect(textOf(html)).toContain('Added “Review design changes”. It is off until you turn it on. Open it to turn it on')
    expect(html).toContain(`href="/o/acme-dev/specs/NEX/automations/${A1}"`)
  })

  test('a failed Add under its entry, tied to its button; already added links the automation; the repository marks the picker', () => {
    const html = section({ problems: { 'review-design': { key: 'specs.automations.recommended.errors.alreadyAdded', automationId: A2 } } })
    const card = cardOf(html, 'review-design')
    expect(textOf(card)).toContain(`${en('specs.automations.recommended.errors.alreadyAdded')} ${en('specs.automations.recommended.openIt')}`)
    expect(card).toContain(`href="/o/acme-dev/specs/NEX/automations/${A2}"`)
    const problemId = card.match(/<div id="([^"]+)"[^>]*data-recommended-problem=/)![1]
    expect(card).toContain(`aria-describedby="${problemId}"`)
    const repo = section({ state: { status: 'ready', items: [PUSH()], canManage: true }, problems: { 'code-drift': { key: 'specs.automations.recommended.errors.repository', repository: true } } })
    expect(repo).toMatch(/<select[^>]*aria-invalid="true"[^>]*data-recommended-repository=""/)
  })

  test('an entry withdrawn while the page was open: its Add problem said above the list by name, also when no entry is left; nothing else of entries not listed', () => {
    const gone = { key: 'specs.automations.recommended.errors.notOffered', offered: false as const, name: `Gone ${SCRIPT}` }
    const html = section({ state: { status: 'ready', items: [PUSH()], canManage: true }, problems: { 'review-design': gone } })
    expect(html).toMatch(/<div tabindex="-1"[^>]*data-recommended-gone=""><div role="alert"/)
    expect(textOf(html)).toContain(en('specs.automations.recommended.errors.notOfferedNamed', { name: `Gone ${SCRIPT}` }))
    expect(html).not.toContain('<script>')
    expect(html).toContain('data-recommended="code-drift"')
    // the last entry withdrawn: the section stays to say so, with no empty list
    const alone = section({ state: { status: 'ready', items: [], canManage: true }, problems: { 'review-design': gone } })
    expect(alone).toContain('data-recommended-gone=""')
    expect(alone).not.toContain('data-recommended-list')
    // an entry still listed shows its own problem in its card, not above the list; another refusal of an entry no
    // longer listed (a failed request) is not said as withdrawn
    expect(section({ problems: { 'review-design': gone } })).not.toContain('data-recommended-gone')
    expect(section({ state: { status: 'ready', items: [], canManage: true }, problems: { 'review-design': { key: 'specs.project.errors.offline', name: 'Gone' } } })).toBe('')
  })
})

describe('SYNC-1.2: the first check Add may start', () => {
  const drift = (over: Partial<RecommendedSectionProps> = {}) => section({ state: { status: 'ready', items: [DRIFT()], canManage: true }, ...over })

  test('the entry reads its trigger in words; Add is there, with no question until it is pressed', () => {
    const html = drift()
    expect(textOf(html)).toContain(en('specs.automations.trigger.codePushDefaultLinked', { repository: en('specs.automations.recommended.yourRepository') }))
    expect(html).toContain('data-recommended-add=""')
    expect(html).not.toContain('data-recommended-first-run=')
  })

  test('Add pressed: what it reads in the repository chosen, the estimate and where a run stops; three choices; Add gone, the picker held', () => {
    const html = drift({ confirming: { entryId: 'detect-code-drift', repositoryId: REPO1 } })
    expect(html).toMatch(/<div role="group" aria-labelledby="([^"]+)"[^>]*data-recommended-first-run="3"><h4 id="\1" tabindex="-1"/)
    const text = textOf(html)
    expect(text).toContain(en('specs.automations.recommended.firstRun.title'))
    expect(text).toContain(en('specs.automations.recommended.firstRun.what', { count: 3, repository: 'acme/api' }))
    expect(text).toContain('It reads the 3 design documents whose code links point into acme/api')
    expect(text).toContain('Estimated cost: $0.15. A run stops at $0.50.')
    // RPO-13: and what it costs once it is on
    expect(text).toContain('Once it is on, a month with 20 pushes that change a linked file costs about $2.00.')
    expect(html).not.toContain('data-recommended-first-run-limit')
    expect(text).toContain(en('specs.automations.recommended.firstRun.confirm'))
    expect(text).toContain(en('specs.automations.recommended.firstRun.skip'))
    expect(html).toContain('data-recommended-first-run-cancel=""')
    expect(html).not.toContain('data-recommended-add=""')
    expect(html).toMatch(/<select[^>]*disabled=""[^>]*data-recommended-repository=""/)
  })

  test('where nobody entered a price for the model, the question makes up no cost', () => {
    const text = textOf(section({ state: { status: 'ready', items: [DRIFT()], canManage: true }, isUnpriced: true, confirming: { entryId: DRIFT().id, repositoryId: REPO1 } }))
    expect(text).toContain('What this costs is not known')
    expect(text).not.toContain('Estimated cost')
    expect(text).not.toContain('costs about')
  })

  test('one document reads in the singular; past 30 it says the rest are named as not checked; while it is sent every button waits', () => {
    const one = DRIFT({ firstRun: { scope: 'design_documents_with_code_links', documents: 1, estimatedCostUsd: 0.05, maxCostUsd: 0.5, monthlyRuns: 20, monthlyCostUsd: 1, repositories: [{ repositoryId: REPO1, documents: 1, estimatedCostUsd: 0.05, monthlyCostUsd: 1 }] } })
    expect(textOf(section({ state: { status: 'ready', items: [one], canManage: true }, confirming: { entryId: one.id, repositoryId: REPO1 } }))).toContain(
      'It reads the design document whose code links point into acme/api',
    )
    const many = DRIFT({ firstRun: { scope: 'design_documents_with_code_links', documents: 45, estimatedCostUsd: 1.5, maxCostUsd: 2, monthlyRuns: 20, monthlyCostUsd: 2, repositories: [{ repositoryId: REPO1, documents: 45, estimatedCostUsd: 1.5, monthlyCostUsd: 2 }] } })
    const html = section({ state: { status: 'ready', items: [many], canManage: true }, confirming: { entryId: many.id, repositoryId: REPO1 } })
    expect(textOf(html)).toContain(en('specs.automations.recommended.firstRun.limit', { checked: 30 }))
    expect(textOf(html)).toContain('Estimated cost: $1.50. A run stops at $2.00.')
    const sending = section({ state: { status: 'ready', items: [many], canManage: true }, confirming: { entryId: many.id, repositoryId: REPO1 }, adding: many.id })
    expect(sending.match(/<button[^>]*disabled=""[^>]*data-recommended-first-run-(confirm|skip|cancel)=""/g)).toHaveLength(3)
    expect(textOf(sending)).toContain(en('specs.automations.recommended.adding'))
  })

  test('nothing to read in the repository chosen, or a Viewer: no question; another entry asked about leaves this one alone', () => {
    expect(drift({ confirming: { entryId: 'detect-code-drift', repositoryId: REPO2 } })).not.toContain('data-recommended-first-run=')
    expect(section({ state: { status: 'ready', items: [DRIFT()], canManage: false }, confirming: { entryId: 'detect-code-drift', repositoryId: REPO1 } })).not.toContain('data-recommended-first-run=')
    const both = section({ state: { status: 'ready', items: [entry(), DRIFT()], canManage: true }, confirming: { entryId: 'detect-code-drift', repositoryId: REPO1 } })
    expect(textOf(cardOf(both, 'review-design'))).not.toContain(en('specs.automations.recommended.firstRun.title'))
    expect(cardOf(both, 'review-design')).toContain('data-recommended-add=""')
  })

  test('after Add: the first check started or skipped links its run; asked with nothing to read says none started; not asked says nothing of it', () => {
    const RUN = '00000000-0000-4000-8000-00000000c001'
    const started = section({ added: { automationId: A1, name: 'Detect code drift', firstRun: { runId: RUN, skipped: false } } })
    expect(textOf(started)).toContain(`${en('specs.automations.recommended.firstRun.started')} ${en('specs.automations.recommended.firstRun.open')}`)
    expect(started).toContain(`href="/o/acme-dev/specs/NEX/automations/runs/${RUN}"`)
    const skipped = section({ added: { automationId: A1, name: 'Detect code drift', firstRun: { runId: RUN, skipped: true } } })
    expect(skipped).toContain('data-recommended-first-run-status="skipped"')
    expect(textOf(skipped)).toContain(en('specs.automations.recommended.firstRun.skipped'))
    const none = section({ added: { automationId: A1, name: 'Detect code drift', firstRun: null } })
    expect(textOf(none)).toContain(en('specs.automations.recommended.firstRun.nothing'))
    expect(none).not.toContain('data-recommended-first-run-open')
    const plain = section({ added: { automationId: A1, name: 'Detect code drift' } })
    expect(plain).not.toContain('data-recommended-first-run-status')
  })
})

describe("Update available in the project's list", () => {
  test('beside an automation whose entry has a newer version; not beside the others', () => {
    const list = (items: Automation[]) => render(<>{items.map((a) => automationChips(a, null))}</>)
    expect(list([automation()])).toContain('data-automation-update-available')
    expect(textOf(list([automation()]))).toContain('Update available')
    expect(list([automation({ recommended: { entryId: 'review-design', version: 2, latestVersion: 2, updateAvailable: false } })])).not.toContain('data-automation-update-available')
    expect(list([automation({ recommended: null })])).not.toContain('data-automation-update-available')
  })
})

// ── the automation's page ───────────────────────────────────────────────────

function update(over: Partial<RecommendedUpdateProps> = {}) {
  const props: RecommendedUpdateProps = {
    automation: automation(),
    entry: { status: 'ready', entry: entry({ version: 2, action: { type: 'agent_prompt', instructions: `Read it twice. ${SCRIPT}`, tools: { comment_on_document: 'confirm' }, skill: 'design-writing-rules' } }) },
    canManage: true,
    reviewing: false,
    busy: false,
    dirty: false,
    problem: null,
    onReview: () => undefined,
    onCancel: () => undefined,
    onUpdate: () => undefined,
    onRetry: () => undefined,
    ...over,
  }
  return render(<RecommendedUpdate {...props} />)
}

describe("the automation's Recommended entry and its update", () => {
  test('an automation made from scratch shows nothing', () => {
    expect(update({ automation: automation({ recommended: null }) })).toBe('')
  })

  test('the entry and version it came from; Update available with Review the update for an Editor', () => {
    const html = update()
    const text = textOf(html)
    expect(text).toContain('Added from the recommended automation “Review design changes”, version 1.')
    expect(html).toContain('data-automation-update="2"')
    expect(text).toContain('Update available')
    expect(text).toContain('Version 2 of its recommended automation is out.')
    expect(html).toContain('data-automation-update-review-open')
    expect(html).not.toContain('data-automation-update-review=')
  })

  test('a Viewer sees that an update is out, without Review', () => {
    const html = update({ canManage: false, reviewing: true })
    expect(html).toContain('data-automation-update="2"')
    expect(html).not.toContain('data-automation-update-review')
  })

  test('the review: what changes (the new instructions as text), what stays, Update to version 2 and Cancel', () => {
    const html = update({ reviewing: true })
    const text = textOf(html)
    expect(html).toContain('data-automation-update-review="2"')
    expect(text).toContain('What version 2 changes')
    expect(text).toContain(en('specs.automations.recommended.changeInstructions'))
    expect(html).toContain('<summary')
    expect(text).toContain(`Read it twice. ${SCRIPT}`)
    expect(html).not.toContain('<script>')
    expect(html).toContain('data-update-tool="comment_on_document"')
    expect(text).toMatch(/Comment on documents \(comment_on_document\) ?: Allow → Confirm/)
    // suggest_spec_change was Deny; the new version leaves it out, so Confirm, its default
    expect(text).toMatch(/Suggest changes to documents \(suggest_spec_change\) ?: Deny → Confirm/)
    expect(html).not.toContain('data-update-change="skill"')
    expect(text).toContain(en('specs.automations.recommended.stays'))
    expect(text).toContain('Update to version 2')
    expect(html).toContain('data-automation-update-cancel')
    expect(html).not.toContain('data-automation-update-review-open')
    expect(html).not.toContain('data-automation-update-dirty')
  })

  test('the review when only the version changes, and when the skill does', () => {
    const same = update({ reviewing: true, entry: { status: 'ready', entry: entry({ version: 2 }) } })
    expect(textOf(same)).toContain(en('specs.automations.recommended.changeNothing'))
    expect(same).not.toContain('data-update-change="instructions')
    const skill = update({ reviewing: true, entry: { status: 'ready', entry: entry({ version: 2, action: { ...entry().action, skill: null } as RecommendedAutomation['action'] }) } })
    expect(textOf(skill)).toContain('The skill: design-writing-rules → none')
    expect(textOf(skill)).toContain(en('specs.automations.recommended.sameInstructions'))
  })

  test('CWK-6: a new version that starts at something else says so, when nobody changed what starts this one', () => {
    const trigger = { type: 'work_item_labeled' as const, labels: ['build it'] }
    const of = (changesTrigger: boolean, more: Partial<RecommendedAutomation> = {}) =>
      update({ reviewing: true, entry: { status: 'ready', entry: entry({ version: 2, trigger, added: [{ automationId: automation().id, name: 'Build it', version: 1, updateAvailable: true, changesTrigger }], ...more }) } })
    expect(textOf(of(true))).toContain('What starts it becomes: A work item gets the label “build it”.')
    expect(textOf(of(true))).toContain(en('specs.automations.recommended.staysOther'))
    expect(textOf(of(true))).not.toContain(en('specs.automations.recommended.stays'))
    // nothing else changes: that is still a change
    expect(of(true)).not.toContain('data-update-change="nothing"')
    expect(of(false)).not.toContain('data-update-change="trigger"')
    expect(textOf(of(false))).toContain(en('specs.automations.recommended.stays'))
  })

  test('unsaved changes in the form are named before the update replaces them', () => {
    expect(textOf(update({ reviewing: true, dirty: true }))).toContain(en('specs.automations.recommended.dirty'))
  })

  test('while the update is sent: both buttons wait, Updating…; a refusal shows in the review', () => {
    const html = update({ reviewing: true, busy: true, problem: { key: 'specs.automations.recommended.errors.toolNotAllowed', values: { tool: 'comment_on_document' } } })
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-automation-update-confirm=""/)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-automation-update-cancel=""/)
    expect(textOf(html)).toContain(en('specs.automations.recommended.updating'))
    expect(textOf(html)).toContain(en('specs.automations.recommended.errors.toolNotAllowed', { tool: 'comment_on_document' }))
  })

  test('the catalogue read again: a version newer than the automation knew is the one offered; up to date shows no notice', () => {
    const newer = update({ reviewing: true, entry: { status: 'ready', entry: entry({ version: 3 }) } })
    expect(newer).toContain('data-automation-update="3"')
    expect(textOf(newer)).toContain('Update to version 3')
    const current = update({ automation: automation({ recommended: { entryId: 'review-design', version: 2, latestVersion: 2, updateAvailable: false } }), entry: { status: 'ready', entry: entry({ version: 2 }) }, problem: { key: 'specs.automations.recommended.errors.upToDate' } })
    expect(current).not.toContain('data-automation-update=')
    expect(textOf(current)).toContain(en('specs.automations.recommended.errors.upToDate'))
  })

  test('an entry the app no longer offers: said, no update', () => {
    const html = update({ automation: automation({ recommended: { entryId: 'review-design', version: 1, latestVersion: null, updateAvailable: false } }), entry: { status: 'ready', entry: null } })
    expect(textOf(html)).toContain('Added from a recommended automation, version 1.')
    expect(textOf(html)).toContain(en('specs.automations.recommended.noLongerOffered'))
    expect(html).not.toContain('data-automation-update=')
  })

  test('while the catalogue is read, the automation says what it knows; a failed read says so with Try again', () => {
    const loading = update({ entry: { status: 'loading' }, reviewing: true })
    expect(loading).toContain('data-automation-update="2"')
    expect(textOf(loading)).toContain('Added from a recommended automation, version 1.')
    expect(textOf(loading)).toContain(en('specs.automations.loading'))
    const failed = update({ entry: { status: 'error', problem: { key: 'specs.project.errors.network' } } })
    expect(textOf(failed)).toContain(en('specs.project.retry'))
  })
})

test('the files to check against: a list that is switched off is an empty one, a server that failed is not', async () => {
  const file = { id: 'f1', name: 'Standards', status: 'ready', projectId: 'p1' }
  const read = async (own: unknown, org: unknown) => {
    let isUnknown = false
    const client = { call: async (route: string) => { const out = route === 'specs.knowledge.project.list' ? own : org; if (out instanceof Error) throw out; return { items: out } } }
    const files = await loadKnowledgeFileOptions(client as never, 'o1', 'p1', () => (isUnknown = true))
    return [files?.length ?? null, isUnknown]
  }
  const failed = Object.assign(new Error('internal'), { status: 500, code: 'internal' })
  const off = Object.assign(new Error('feature_disabled'), { status: 403, code: 'feature_disabled' })
  expect(await read([file], [])).toEqual([1, false])
  expect(await read([], [])).toEqual([0, false])
  expect(await read(off, off)).toEqual([null, false])
  expect(await read(failed, [])).toEqual([0, true])
  expect(await read(failed, failed)).toEqual([null, true])
  expect(await read([file], failed)).toEqual([1, false])
})
