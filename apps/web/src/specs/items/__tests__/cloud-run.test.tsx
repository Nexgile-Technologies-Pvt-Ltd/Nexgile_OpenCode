/**
 * HND-02 step 8: Run in cloud on a work item, rendered with `react-dom/server` and the real English strings. The button
 * reads View run while a run is active and is disabled with its reason for a closed item or someone who may not change
 * it; the dialog's fields each have a label, its first choice is the person's default workspace, its budget check and
 * refusals read as words with the way on (View run, Take over, Start anyway); the run panel announces its status
 * politely, says "Status is now set by people", shows Stop only to the person who asked and to project Admins, and
 * lists earlier runs.
 */
import { describe, expect, test } from 'bun:test'
import { CLOUD_RUN_WAITING_LIMIT_KEY, type CloudRun, type CloudRunOptions, type ModelWord, type ProjectModelWords, type WorkItemAssumption, type WorkItemOddity } from '@nexgile/platform-client'
import { workItemStopReasonWords } from '@nexgile/shared/threads/work-items'
import { ALLOWED, en, render, textOf } from '../../__tests__/fixtures'
import { afterCreatePath, newWorkspaceRequest, requestedRepository } from '../../../cloud/agents/new-workspace'
import { returnToFromQuery } from '../../../shell/return-to'
import { newWorkspacePath } from '../../../cloud/agents/agents-model'
import {
  activeRunOf,
  awaitsPullRequest,
  canStop,
  choiceFor,
  costValues,
  createProblem,
  createWorkspaceHref,
  firstChoice,
  forgetRun,
  isAboutFolded,
  keepRun,
  keptRun,
  openThreadHref,
  parseBudget,
  runButtonState,
  runEndKey,
  runInCloudHref,
  runInCloudRequest,
  runInWorkspaceHref,
  runStatusKey,
  workspaceAfterRepository,
  workspacesFor,
  threadGoesOn,
} from '../cloud-run-model'
import { CloudRunPanelView } from '../CloudRunPanel'
import { RunInCloudButton } from '../RunInCloudButton'
import { runSentences, runWords } from '../model'
import { createBody, fieldsOf, initialFields, type RunFields } from '../RunInCloudDialog'
import { RunInCloudFields } from '../RunInCloudFields'
import { confirmIn, KEPT_FOR_MS, tabStorage, workspaceMaker } from '../../new-workspace'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { ME, OTHER } from './fixtures'

const noop = () => {}
const CLIENT = { call: () => { throw new Error('not here') } } as unknown as SpecsClient
const now = Date.parse('2026-12-03T12:00:00.000Z')
const WS_A = '00000000-0000-4000-8000-00000000aa01'
const WS_B = '00000000-0000-4000-8000-00000000aa02'
const REPO_1 = '00000000-0000-4000-8000-00000000bb01'
const REPO_2 = '00000000-0000-4000-8000-00000000bb02'
const RUN_ID = '00000000-0000-4000-8000-00000000cc01'

function options(overrides: Partial<CloudRunOptions> = {}): CloudRunOptions {
  return {
    workspaces: [
      { id: WS_A, name: 'Alpha box', state: 'running', repositories: [REPO_1] },
      { id: WS_B, name: 'Beta box', state: 'stopped', repositories: [REPO_1, REPO_2] },
    ],
    defaultWorkspaceId: WS_B,
    repositories: [{ id: REPO_1, fullName: 'acme-dev/specs-demo', defaultBranch: 'main' }, { id: REPO_2, fullName: 'acme-dev/other', defaultBranch: 'trunk' }],
    defaultRepositoryId: null,
    defaultBudgetUsd: 5,
    maxBudgetUsd: 50,
    openPullRequestDefault: true,
    waitsForOpen: [],
    activeRunId: null,
    ...overrides,
  }
}

function run(overrides: Partial<CloudRun> = {}): CloudRun {
  return {
    id: RUN_ID,
    workItemId: '00000000-0000-4000-8000-00000000dd01',
    itemKey: 'NEX-3',
    taskTitle: null, story: null, itemKeys: ['NEX-12'], waitsFor: [], heldBy: null,
    projectId: '00000000-0000-4000-8000-000000000501',
    workspaceId: WS_A,
    workspaceName: 'Alpha box',
    mayOpen: true,
    repositoryId: REPO_1,
    repository: 'acme-dev/specs-demo',
    baseBranch: null,
    requestedBy: ME,
    requestedByName: 'Dana Owner',
    source: 'person',
    automationRunId: null,
    budgetUsd: 5,
    mode: 'code',
    status: 'running',
    statusSync: 'on',
    threadState: 'working',
    threadId: 'thread-1',
    runnerProjectId: 'proj-1',
    branch: 'nex-3-create-the-user-model',
    prUrl: null,
    spentUsd: 0.42,
    seesCosts: true,
    model: 'recommended',
    replacedModels: [],
    startedByLabel: null,
    round: 1, steps: [], tries: [], left: null, changes: [], mayAskForChange: false,
    errorCode: null,
    errorMessage: null,
    createdAt: '2026-12-03T11:50:00.000Z',
    startedAt: '2026-12-03T11:51:00.000Z',
    finishedAt: null,
    updatedAt: '2026-12-03T11:55:00.000Z',
    ...overrides,
  }
}

/** Every `<label for>` names a control, and every select and input with an id has a label. */
function labelled(html: string): { unlabelled: string[]; dangling: string[] } {
  const fors = new Set([...html.matchAll(/<label[^>]*for="([^"]+)"/g)].map(m => m[1]!))
  const ids = new Set([...html.matchAll(/<(?:select|input|textarea|p)[^>]*id="([^"]+)"/g)].map(m => m[1]!))
  const controls = [...html.matchAll(/<(select|input|textarea)[^>]*id="([^"]+)"/g)].map(m => m[2]!)
  return { unlabelled: controls.filter(id => !fors.has(id)), dangling: [...fors].filter(id => !ids.has(id)) }
}

type FormOverrides = { options?: CloudRunOptions; values?: Partial<RunFields>; budgetProblem?: { key: string; values?: Record<string, string | number> } | null; assumptions?: WorkItemAssumption[]; oddities?: WorkItemOddity[]; itemModel?: ModelWord; modelWords?: ProjectModelWords | null }
function form(overrides: FormOverrides = {}, showFolded = false): string {
  const opts = overrides.options ?? options()
  const props = {
    orgSlug: 'acme-dev',
    projectKey: 'NEX',
    itemKey: 'NEX-3',
    options: opts,
    values: { ...initialFields(opts), ...overrides.values },
    budgetProblem: overrides.budgetProblem ?? null,
    busy: false,
    onChange: noop,
    ...(overrides.assumptions ? { assumptions: overrides.assumptions } : {}),
    ...(overrides.oddities ? { oddities: overrides.oddities } : {}),
    ...(overrides.itemModel ? { itemModel: overrides.itemModel } : {}),
    ...(overrides.modelWords ? { modelWords: overrides.modelWords } : {}),
  }
  return render(<RunInCloudFields {...props} showFolded={showFolded} />)
}

function panel(runs: CloudRun[], overrides: { me?: string; allowed?: readonly string[]; stopping?: boolean; onOlder?: () => void } = {}): string {
  return render(<CloudRunPanelView client={CLIENT} orgId="org" orgSlug="acme-dev" projectKey="NEX" runs={runs} me={overrides.me ?? ME} allowed={overrides.allowed ?? ALLOWED.editor} now={now} stopping={overrides.stopping} onOlder={overrides.onOlder} onStop={noop} />)
}

describe('the Run in cloud button', () => {
  test('reads View run while a run is active, for anyone who sees the item', () => {
    expect(runButtonState({ status: 'in_progress', canWrite: false, activeRunId: RUN_ID })).toEqual({ kind: 'view', disabled: false, reasonKey: null })
    const html = render(<RunInCloudButton state={runButtonState({ status: 'in_progress', canWrite: true, activeRunId: RUN_ID })} onRun={noop} onView={noop} />)
    expect(html).toContain('data-run-in-cloud="view"')
    expect(textOf(html)).toBe(en('specs.cloudRun.button.view'))
  })

  test('is disabled with its reason for a Done or Canceled item and for someone who may not change it', () => {
    for (const status of ['done', 'canceled'] as const) expect(runButtonState({ status, canWrite: true, activeRunId: null })).toEqual({ kind: 'run', disabled: true, reasonKey: 'specs.cloudRun.button.closed' })
    expect(runButtonState({ status: 'ready', canWrite: false, activeRunId: null }).reasonKey).toBe('specs.cloudRun.button.noRights')
    const html = render(<RunInCloudButton state={runButtonState({ status: 'done', canWrite: true, activeRunId: null })} onRun={noop} onView={noop} />)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-describedby="([^"]+)"/)
    const described = /aria-describedby="([^"]+)"/.exec(html)![1]
    expect(html).toContain(`id="${described}"`)
    expect(textOf(html)).toContain(en('specs.cloudRun.button.closed'))
  })

  test('is enabled for an editor on an open item', () => {
    const state = runButtonState({ status: 'ready', canWrite: true, activeRunId: null })
    expect(state).toEqual({ kind: 'run', disabled: false, reasonKey: null })
    const html = render(<RunInCloudButton state={state} onRun={noop} onView={noop} />)
    expect(html).not.toContain('disabled=""')
    expect(textOf(html)).toContain(en('specs.cloudRun.button.hint'))
    expect(html).toContain('bg-accent-solid')
    // in review the pull request is what to open; running it again stays possible
    const review = render(<RunInCloudButton state={runButtonState({ status: 'in_review', canWrite: true, activeRunId: null })} onRun={noop} onView={noop} />)
    expect(review).not.toContain('bg-accent-solid')
    expect(review).not.toContain('disabled=""')
  })
})

describe('the dialog', () => {
  test('its first choice is the default workspace and the first project repository it holds; a new workspace wins', () => {
    expect(firstChoice(options())).toEqual({ workspaceId: WS_B, repositoryId: REPO_1 })
    expect(firstChoice(options({ defaultWorkspaceId: null }))).toEqual({ workspaceId: WS_A, repositoryId: REPO_1 })
    expect(firstChoice(options({ workspaces: [], defaultWorkspaceId: null }))).toEqual({ workspaceId: '', repositoryId: REPO_1 })
    expect(firstChoice(options({ workspaces: [], defaultWorkspaceId: null, repositories: [] }))).toEqual({ workspaceId: '', repositoryId: '' })
    expect(choiceFor(options(), WS_A)).toEqual({ workspaceId: WS_A, repositoryId: REPO_1 })
    // an id the options do not list (not the person's, or no project repository) is ignored
    expect(choiceFor(options(), '00000000-0000-4000-8000-00000000ffff')).toEqual({ workspaceId: WS_B, repositoryId: REPO_1 })
    expect(initialFields(options())).toEqual({ workspaceId: WS_B, repositoryId: REPO_1, baseBranch: '', budget: '5', mode: 'code', openPullRequest: true })
  })

  test('the repository where the work of the spec went so far comes first, in a workspace that holds it', () => {
    expect(firstChoice(options({ defaultRepositoryId: REPO_2 }))).toEqual({ workspaceId: WS_B, repositoryId: REPO_2 })
    expect(firstChoice(options({ defaultRepositoryId: REPO_2, defaultWorkspaceId: WS_A }))).toEqual({ workspaceId: WS_B, repositoryId: REPO_2 })
    // no workspace holds it any more; a workspace the person just made for the run, which does not hold it
    expect(firstChoice(options({ defaultRepositoryId: REPO_2, workspaces: [options().workspaces[0]!], defaultWorkspaceId: WS_A }))).toEqual({ workspaceId: WS_A, repositoryId: REPO_1 })
    expect(choiceFor(options({ defaultRepositoryId: REPO_2 }), WS_A)).toEqual({ workspaceId: WS_A, repositoryId: REPO_1 })
    expect(choiceFor(options({ defaultRepositoryId: REPO_1 }), WS_A)).toEqual({ workspaceId: WS_A, repositoryId: REPO_1 })
  })

  test('a repository change keeps the workspace when it holds it, else picks one that does', () => {
    expect(workspacesFor(options(), REPO_2).map(w => w.id)).toEqual([WS_B])
    expect(workspaceAfterRepository(options(), REPO_2, WS_A)).toBe(WS_B)
    expect(workspaceAfterRepository(options(), REPO_1, WS_A)).toBe(WS_A)
    expect(workspaceAfterRepository(options({ workspaces: [] }), REPO_2, WS_A)).toBe('')
  })

  test('the budget is a number above 0 and at most the maximum', () => {
    for (const bad of ['', ' ', '0', '0.004', '-1', 'abc', '50.01', '1e1', '0x10', 'Infinity']) expect(parseBudget(bad, 50)).toEqual({ problem: { key: 'specs.cloudRun.errors.budgetInvalid', values: { max: 50 } } })
    for (const five of ['5', '５']) expect(parseBudget(five, 50)).toEqual({ value: 5 })
    expect(parseBudget(' 2,5 ', 50)).toEqual({ value: 2.5 })
    expect(parseBudget('50', 50)).toEqual({ value: 50 })
    // a thousand and a half, or one and a half: nobody is asked to guess (#2524)
    for (const [two, small] of [['1,500', '1,5'], ['1.500', '1.5']] as const) expect(parseBudget(two, 50)).toEqual({ problem: { key: 'common.number.twoWays', values: { typed: two, large: '1500', small } } })
    expect(parseBudget('1.2345', 50)).toEqual({ value: 1.23 })
  })

  test('CWK-7: the model: first what the item says, sent only when somebody chose one here, and no choice where all words mean the same', () => {
    const now = (model: string) => ({ model, insteadOf: null })
    const modelWords: ProjectModelWords = { canChoose: true, isSet: true, words: { recommended: now('gpt-5.5'), strong: now('gpt-5.5-pro'), quick: now('gpt-5.5-mini') } }
    const chosen = (html: string) => /data-model-word-choice="([^"]*)"/.exec(html)?.[1]
    expect(chosen(form({ modelWords }))).toBe('recommended')
    expect(chosen(form({ modelWords, itemModel: 'quick' }))).toBe('quick')
    const html = form({ modelWords, itemModel: 'quick', values: { model: 'strong' } })
    expect(chosen(html)).toBe('strong')
    expect(textOf(html)).toContain('For hard work: thinks longest and costs most.')
    expect(textOf(html)).not.toContain('gpt')
    expect(labelled(html)).toEqual({ unlabelled: [], dangling: [] })
    for (const none of [null, { ...modelWords, canChoose: false }]) expect(form({ modelWords: none })).not.toContain('data-run-field="model"')
    expect(createBody(initialFields(options()), 5)).not.toHaveProperty('model')
    expect(createBody({ ...initialFields(options()), model: 'recommended' }, 5)).toMatchObject({ model: 'recommended' })
  })

  test('the body leaves an empty base branch out and carries Take over and Start anyway when agreed', () => {
    const fields = { ...initialFields(options()), baseBranch: '  ' }
    expect(createBody(fields, 5)).toEqual({ workspaceId: WS_B, repositoryId: REPO_1, budgetUsd: 5, mode: 'code', openPullRequest: true })
    expect(createBody({ ...fields, baseBranch: ' release/1 ', mode: 'chat', openPullRequest: false }, 2.5, { takeOver: true, force: true })).toEqual({
      workspaceId: WS_B,
      repositoryId: REPO_1,
      baseBranch: 'release/1',
      budgetUsd: 2.5,
      mode: 'chat',
      openPullRequest: false,
      takeOver: true,
      force: true,
    })
  })

  test('every field has a label; the workspace list holds the repository, and a stopped one says so', () => {
    const html = form()
    expect(labelled(html)).toEqual({ unlabelled: [], dangling: [] })
    const text = textOf(html)
    for (const key of ['dialog.repository', 'dialog.workspace', 'dialog.openPullRequest', 'simple.branch', 'simple.limit', 'simple.may', 'simple.mayWrite', 'simple.mayRead']) expect(text).toContain(en(`specs.cloudRun.${key}`))
    expect(html).toMatch(new RegExp(`<option value="${WS_B}" selected="">`))
    expect(text).toContain(en('specs.cloudRun.dialog.workspaceOption', { name: 'Beta box', state: en('cloud.workspace.state.stopped') }))
    expect(html).toMatch(/<input type="checkbox"[^>]*data-run-field="openPullRequest" checked=""\/>/)
    expect(html).toMatch(/<input[^>]*data-run-mode="code" checked=""/)
    expect(html).not.toMatch(/<input[^>]*data-run-mode="chat" checked=""/)
    expect(text).toContain(en('specs.cloudRun.simple.limitHint', { max: 50 }))
    // the other repository is held by Beta only
    const other = form({ values: { repositoryId: REPO_2, workspaceId: WS_B } })
    expect(other).not.toContain(`<option value="${WS_A}"`)
  })

  test('Read only offers no pull request and asks for none, whatever the box said before', () => {
    const html = form({ values: { mode: 'chat', openPullRequest: true } })
    expect(html).toMatch(/<input[^>]*data-run-mode="chat" checked=""/)
    expect(html).not.toContain('data-run-field="openPullRequest"')
    expect(textOf(html)).toContain(en('specs.cloudRun.simple.branchRead', { branch: 'main' }))
    expect(createBody({ ...initialFields(options()), mode: 'chat', openPullRequest: true }, 5)).toMatchObject({ mode: 'chat', openPullRequest: false })
    // back to Code: the box is as the person left it
    expect(form({ values: { mode: 'code', openPullRequest: true } })).toMatch(/data-run-field="openPullRequest" checked=""/)
  })

  test('without a workspace holding the repository it says so; Create a workspace comes back to the dialog', () => {
    const html = form({ options: options({ workspaces: [], defaultWorkspaceId: null }) })
    expect(textOf(html)).toContain(en('specs.plan.build.newWorkspace'))
    expect([...html.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1])).toEqual([REPO_1, REPO_2, ''])
    const href = createWorkspaceHref('acme-dev', 'NEX', 'NEX-3', 'acme-dev/specs-demo')
    expect(href).toBe('/o/acme-dev/agents/new?repository=acme-dev%2Fspecs-demo&returnTo=%2Fo%2Facme-dev%2Fspecs%2FNEX%2Fitems%2FNEX-3%3FrunInCloud%3D1')
    expect(html).toContain(`href="${href.replace(/&/g, '&amp;')}"`)
    // WEB-04's page reads it back: the repository, and where Create goes with the new workspace
    const request = newWorkspaceRequest(href.slice(href.indexOf('?')))
    expect(request).toEqual({ repository: 'acme-dev/specs-demo', returnTo: '/o/acme-dev/specs/NEX/items/NEX-3?runInCloud=1' })
    const workspacePage = afterCreatePath(request.returnTo, WS_A, `/o/acme-dev/agents/w/${WS_A}`)
    expect(workspacePage.startsWith(`/o/acme-dev/agents/w/${WS_A}?returnTo=`)).toBe(true)
    const back = returnToFromQuery(workspacePage.slice(workspacePage.indexOf('?')))
    expect(back).toBe(`/o/acme-dev/specs/NEX/items/NEX-3?runInCloud=1&workspace=${WS_A}`)
    expect(runInCloudRequest(back.slice(back.indexOf('?')))).toEqual({ open: true, workspaceId: WS_A })
  })

  test('a project without a connected repository points to its settings', () => {
    const html = form({ options: options({ repositories: [], workspaces: [], defaultWorkspaceId: null }) })
    expect(textOf(html)).toContain(en('specs.cloudRun.dialog.noRepositories'))
    expect(html).toContain('href="/o/acme-dev/specs/NEX/settings/repositories"')
    expect(html).not.toContain('data-run-field')
  })

  test('open items it waits for are listed as text; a budget problem marks the field', () => {
    const html = form({ options: options({ waitsForOpen: [{ key: 'NEX-1', title: '<img src=x onerror=alert(1)>', status: 'in_progress' }] }), budgetProblem: { key: 'specs.cloudRun.errors.budgetInvalid', values: { max: 50 } } })
    expect(html).toContain('data-run-waits-for=""')
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain('NEX-1')
    expect(html).toMatch(/<input[^>]*aria-invalid="true"[^>]*data-run-field="budget"/)
    expect(textOf(html)).toContain(en('specs.cloudRun.errors.budgetInvalid', { max: 50 }))
  })

  test('REG-4: what the item rests on that nobody confirmed is listed, the first 20 with a link each', () => {
    const one = (number: number, state: WorkItemAssumption['state'] = 'open'): WorkItemAssumption => ({ number, key: `OP-${number}`, title: `<b>Question</b> ${number}?`, state })
    const html = form({ assumptions: [one(1), one(2, 'wrong')] })
    expect(html).toContain('data-run-assumptions="2"')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/open-points/OP-1"')
    expect(html).not.toContain('<b>Question')
    expect(textOf(html)).toContain(en('specs.cloudRun.dialog.assumptions'))
    const many = form({ assumptions: Array.from({ length: 23 }, (_, i) => one(i + 1)) })
    expect(textOf(many)).toContain(en('specs.cloudRun.dialog.assumptionsMore', { count: 3 }))
    expect(many).not.toContain('OP-21')
    expect(form()).not.toContain('data-run-assumptions')
  })

  test('IMP-7: what looks wrong in its code and may be relied on is listed with a link each, also of another project', () => {
    const html = form({ oddities: [{ number: 12, key: 'OP-12', title: '<b>The order export</b>', verdict: 'keep', project: null }, { number: 12, key: 'OP-12', title: 'Rounding', verdict: 'fix', project: 'PAY' }, { number: 3, key: 'OP-3', title: 'A case for one customer', verdict: null, project: null }] })
    expect(html).toContain('data-run-oddities="3"')
    expect(textOf(html)).toContain('The agent is told to leave them as they are:')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/open-points/OP-12"')
    // a key counts in its own project
    expect(html).toContain('href="/o/acme-dev/specs/PAY/open-points/OP-12"')
    for (const words of ['PAY OP-12', 'Kept on purpose', 'To be fixed', 'Not decided yet']) expect(textOf(html)).toContain(words)
    expect(html).not.toContain('<b>The order')
    expect(form()).not.toContain('data-run-oddities')
  })

  test('IMP-7: what the item itself fixes is not among what the agent is told to leave as it is', () => {
    const fixed = { number: 7, key: 'OP-7', title: 'A wrong password is answered with status 200', verdict: 'fix' as const, project: null, fixedHere: true as const }
    const only = textOf(form({ oddities: [fixed] }))
    expect(only).toContain(en('specs.oddities.item.fixes'))
    expect(only).toContain('Fixed by this item')
    expect(only).not.toContain('leave them as they are')
    const both = form({ oddities: [fixed, { number: 12, key: 'OP-12', title: 'The order export', verdict: 'keep', project: null }] })
    expect(both).toContain('data-run-fixes="1"')
    expect(both).toContain('data-run-oddities="1"')
  })

  test('IMP-7: nor is one whose rule a criterion of the item changes', () => {
    const changed = { number: 2, key: 'OP-2', title: 'Half a rupee is rounded up', verdict: null, project: null, changedHere: true as const }
    const only = form({ oddities: [changed] })
    expect(only).toContain('data-run-changes="1"')
    expect(textOf(only)).toContain(en('specs.oddities.item.changes'))
    expect(textOf(only)).toContain('Changed by this item')
    expect(textOf(only)).not.toContain('leave them as they are')
    expect(only).not.toContain('data-run-oddities')
    const both = form({ oddities: [changed, { number: 12, key: 'OP-12', title: 'The order export', verdict: 'keep', project: null }] })
    expect([both.includes('data-run-changes="1"'), both.includes('data-run-oddities="1"')]).toEqual([true, true])
  })

  test('refusals read as words with the way on', () => {
    expect(createProblem({ status: 409, code: 'run_active', details: { runId: RUN_ID } })).toEqual({ key: 'specs.cloudRun.errors.runActive', next: 'view', runId: RUN_ID })
    expect(createProblem({ status: 409, code: 'run_active' })).toEqual({ key: 'specs.cloudRun.errors.runActive', next: 'view' })
    expect(createProblem({ status: 409, code: 'assigned_to_other', details: { assigneeName: 'Dana Owner' } })).toEqual({ key: 'specs.cloudRun.errors.assignedToOther', values: { name: 'Dana Owner' }, next: 'takeOver' })
    expect(createProblem({ status: 409, code: 'assigned_to_other', details: { assigneeName: null } })).toEqual({ key: 'specs.cloudRun.errors.assignedToSomeone', next: 'takeOver' })
    expect(createProblem({ status: 409, code: 'waits_for_open', details: { keys: ['NEX-1', 'NEX-2', 3] } })).toEqual({ key: 'specs.cloudRun.errors.waitsForOpen', values: { keys: 'NEX-1, NEX-2' }, next: 'force' })
    expect(createProblem({ status: 409, code: 'item_closed' }).key).toBe('specs.cloudRun.errors.itemClosed')
    expect(createProblem({ status: 422, code: 'budget_invalid', details: { max: 50 } })).toEqual({ key: 'specs.cloudRun.errors.budgetInvalid', values: { max: 50 } })
    expect(createProblem({ status: 403, code: 'feature_disabled' }).key).toBe('specs.cloudRun.errors.featureDisabled')
    expect(createProblem({ status: 402, code: 'quota_exceeded', details: { limitKey: CLOUD_RUN_WAITING_LIMIT_KEY, limit: 500, used: 500 } })).toEqual({ key: 'specs.cloudRun.errors.waitingRuns', values: { limit: 500 } })
    expect(createProblem({ status: 402, code: 'quota_exceeded' }).key).toBe('specs.cloudRun.errors.quotaExceeded')
    expect(createProblem({ status: 429, code: 'rate_limited' }).key).toBe('specs.cloudRun.errors.rateLimited')
    expect(createProblem({ status: 429 }).key).toBe('specs.cloudRun.errors.rateLimited')
    expect(createProblem({ status: 429, code: 'rate_limited', retryAfterSeconds: 61 })).toEqual({ key: 'specs.cloudRun.errors.rateLimitedFor', values: { minutes: 2 } })
    expect(createProblem({ status: 429, retryAfterSeconds: 1 })).toEqual({ key: 'specs.cloudRun.errors.rateLimitedFor', values: { minutes: 1 } })
    expect(createProblem({ status: 403, code: 'forbidden' })).toEqual({ key: 'specs.cloudRun.errors.workspaceForbidden', notAllowed: true })
    expect(createProblem({ status: 404, code: 'not_found' })).toEqual({ key: 'specs.cloudRun.errors.workspaceNotFound', gone: true })
    expect(createProblem({ status: 400, code: 'validation_failed' }).key).toBe('specs.cloudRun.errors.repositoryNotInWorkspace')
    expect(createProblem({ status: 400, code: 'validation_failed', details: [{ path: 'body.repositoryId', message: 'x' }] }).key).toBe('specs.cloudRun.errors.repositoryNotInWorkspace')
    // a branch name Git would refuse is said to be that, not blamed on the workspace
    expect(createProblem({ status: 400, code: 'validation_failed', details: [{ path: 'body.baseBranch', message: 'is not a branch name Git accepts' }] }).key).toBe('specs.cloudRun.errors.branchInvalid')
    // a signed-out answer is the session's: nothing is shown
    expect(createProblem({ status: 401, code: 'unauthenticated' }).silent).toBe(true)
    for (const key of ['runActive', 'assignedToOther', 'assignedToSomeone', 'waitsForOpen', 'itemClosed', 'budgetInvalid', 'featureDisabled', 'waitingRuns', 'quotaExceeded', 'rateLimited', 'workspaceForbidden', 'workspaceNotFound', 'repositoryNotInWorkspace', 'branchInvalid']) {
      expect(en(`specs.cloudRun.errors.${key}`)).not.toBe(`specs.cloudRun.errors.${key}`)
    }
  })

  const noWorkspace = { workspaces: [], defaultWorkspaceId: null }
  const oneRepository = { repositories: [options().repositories[0]!] }
  /** The words that stand there before anybody unfolds anything. */
  const atFirst = (html: string) => textOf(html.replace(/<details[\s\S]*<\/details>/, ''))

  test('a model without a price: no field for a limit that would stop nothing, but that the run has none, for the word that is chosen now', () => {
    const [promise, truth] = [en('specs.cloudRun.simple.limitHint', { max: 50 }), en('specs.cloudRun.simple.limitWithoutPrice')]
    const opts = options({ ...oneRepository, withoutPrice: ['strong'] })
    const says = (overrides: FormOverrides) => {
      const html = form({ options: opts, ...overrides })
      const text = textOf(html)
      expect(html.includes('data-run-field="budget"')).toBe(!text.includes(truth))
      return { promises: text.includes(promise), warns: text.includes(truth) }
    }
    expect(says({})).toEqual({ promises: true, warns: false })
    expect(says({ itemModel: 'strong' })).toEqual({ promises: false, warns: true })
    expect(says({ itemModel: 'strong', values: { model: 'quick' } })).toEqual({ promises: true, warns: false })
    expect(says({ values: { model: 'strong' } })).toEqual({ promises: false, warns: true })
    // a limit that was refused stays where it can be put right
    expect(says({ values: { model: 'strong' }, budgetProblem: { key: 'specs.cloudRun.errors.budgetInvalid', values: { max: 50 } } })).toEqual({ promises: true, warns: false })
  })

  test('one repository and the limit stand there; workspace, branch and what it may do are folded away', () => {
    const html = form({ options: options(oneRepository) })
    const text = atFirst(html)
    expect(text).toContain('acme-dev/specs-demo')
    expect(text).toContain(en('specs.cloudRun.simple.limit'))
    expect(text).toContain(en('specs.cloudRun.simple.limitHint', { max: 50 }))
    expect(text).not.toContain(en('specs.cloudRun.simple.limitWithoutPrice'))
    for (const word of ['orkspace', 'ranch', 'hread', 'Mode', 'pull request']) expect(text).not.toContain(word)
    expect(html).toMatch(/<details[^>]*data-run-more=""/)
    expect(html).not.toMatch(/<details[^>]*open=""/)
    expect(html).toContain(`<input type="hidden" data-run-field="repository" value="${REPO_1}"/>`)
    expect(html).not.toContain('data-run-new-workspace')
    expect(labelled(html)).toEqual({ unlabelled: [], dangling: [] })
    // what is folded: everything of the old dialog, in plainer words
    const all = textOf(html)
    for (const key of ['branch', 'may', 'mayWrite', 'mayRead', 'more']) expect(all).toContain(en(`specs.cloudRun.simple.${key}`))
    expect(all).toContain(en('specs.cloudRun.simple.branchHint', { branch: 'main' }))
    expect(all).toContain(en('specs.cloudRun.dialog.openPullRequest'))
    expect(html).toMatch(new RegExp(`<option value="${WS_B}" selected="">`))
    expect(html).toContain(`<option value="">${en('specs.plan.build.aNewWorkspace')}</option>`)
    expect(html).not.toContain('data-run-create-workspace')
  })

  test('several repositories are a choice that everybody sees', () => {
    const html = form({ values: { repositoryId: REPO_2 } }).replace(/<details[\s\S]*<\/details>/, '')
    expect(html).toMatch(/<select[^>]*data-run-field="repository"/)
    expect(html).toContain(`<option value="${REPO_2}" selected="">acme-dev/other</option>`)
  })

  test('without a workspace the agent gets one of its own, and who wants another one can set it up', () => {
    const html = form({ options: options({ ...oneRepository, ...noWorkspace }) })
    expect(atFirst(html)).toContain(en('specs.plan.build.newWorkspace'))
    expect(textOf(html)).not.toContain(en('specs.cloudRun.dialog.noWorkspace', { repository: 'acme-dev/specs-demo' }))
    expect(html).toMatch(/<option value="" selected="">/)
    expect(html).toContain('data-run-create-workspace=""')
    expect(html).toContain(`href="${createWorkspaceHref('acme-dev', 'NEX', 'NEX-3', 'acme-dev/specs-demo').replace(/&/g, '&amp;')}"`)
    expect(labelled(html)).toEqual({ unlabelled: [], dangling: [] })
    // somebody who has one can still ask for a new one
    expect(atFirst(form({ values: { workspaceId: '' } }))).toContain(en('specs.plan.build.newWorkspace'))
  })

  test('without a repository there is only the way to connect one', () => {
    const html = form({ options: options({ ...noWorkspace, repositories: [] }) })
    expect(textOf(html)).toBe(`${en('specs.cloudRun.dialog.noRepositories')} ${en('specs.cloudRun.dialog.repositorySettings')}`)
    expect(html).toContain('href="/o/acme-dev/specs/NEX/settings/repositories"')
  })

  test('an archived repository is named, because it is not offered: beside those that are, and in place of "No repository is connected"', () => {
    const among = form({ options: options({ archivedRepositories: ['acme-dev/old'] }) })
    expect(textOf(among)).toContain('acme-dev/old is archived on its Git host, so no work can go there.')
    expect(among).toContain('data-run-field="repository"')
    const alone = textOf(form({ options: options({ ...noWorkspace, repositories: [], archivedRepositories: ['acme-dev/old', 'acme-dev/older'] }) }))
    expect(alone).toBe(`acme-dev/old and acme-dev/older are archived on their Git host, so no work can go there. ${en('specs.cloudRun.dialog.repositorySettings')}`)
    expect(createProblem({ code: 'conflict', status: 409, details: { reason: 'repository_archived' } }).key).toBe('specs.repo.errors.repositoryArchived')
    expect(runEndKey({ status: 'failed', errorCode: 'repository_archived' })).toBe('specs.cloudRun.errors.repositoryArchived')
  })

  test('only reading asks for no pull request', () => {
    const html = form({ values: { mode: 'chat' } }, true)
    expect(html).toMatch(/<details[^>]*open=""/)
    expect(html).not.toContain('data-run-field="openPullRequest"')
    expect(textOf(html)).toContain(en('specs.cloudRun.simple.branchRead', { branch: 'main' }))
  })

  test('what it waits for is not folded away, and a wrong limit marks its field', () => {
    const html = form({ options: options({ waitsForOpen: [{ key: 'NEX-1', title: '<img src=x onerror=alert(1)>', status: 'in_progress' }] }), budgetProblem: { key: 'specs.cloudRun.errors.budgetInvalid', values: { max: 50 } } }, true)
    expect(atFirst(html)).toContain('NEX-1')
    expect(html).not.toContain('<img')
    expect(html).toMatch(/<input[^>]*aria-invalid="true"[^>]*data-run-field="budget"/)
  })

  test('a refusal about a folded choice opens it, another one does not', () => {
    const refused = (code: string, path = 'body.repositoryId') => isAboutFolded(createProblem({ code, status: 400, details: [{ path }] }))
    expect(['forbidden', 'not_found', 'validation_failed'].map(code => refused(code))).toEqual([true, true, true])
    expect(refused('validation_failed', 'body.baseBranch')).toBe(true)
    expect(['item_closed', 'budget_invalid', 'quota_exceeded', 'rate_limited', 'feature_disabled', 'waits_for_open'].map(code => refused(code))).toEqual([false, false, false, false, false, false])
    expect(isAboutFolded(null)).toBe(false)
  })

  test('the sentences above it say what this run does', () => {
    const item: Parameters<typeof runWords>[0] = { key: 'NEX-3' }
    const say = (choice: { mode: 'code' | 'chat'; openPullRequest: boolean } | null, of = item) => runSentences(runWords(of), choice).map(one => en(one.key, one.values as Record<string, string>)).join(' ')
    const usual = 'An agent writes the code in the cloud, so you can close your computer. At the end there is a pull request titled "NEX-3: …". Only a person merges it. The item moves to In progress and In review by itself.'
    expect(say(null)).toBe(usual)
    expect(say({ mode: 'code', openPullRequest: true })).toBe(usual)
    expect(say({ mode: 'code', openPullRequest: false })).toBe('An agent writes the code in the cloud, so you can close your computer. The code stays in a branch of its own, and no pull request is opened. The item moves to In progress by itself.')
    expect(say({ mode: 'chat', openPullRequest: true })).toBe(en('specs.cloudRun.simple.reads'))
    const ticket = { kind: 'jira', key: 'SHOP-12', sets: ['status'] } as unknown as NonNullable<Parameters<typeof runWords>[0]['ticket']>
    expect(say(null, { key: 'NEX-3', ticket })).toEndWith('Jira sets the status of this item, so the agent does not move it: change it in SHOP-12.')
  })

  test('while a new workspace gets ready, what was chosen is kept for this item, this workspace and one hour', () => {
    const kept = new Map<string, string>()
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }
    const fields: RunFields = { workspaceId: WS_A, repositoryId: REPO_1, baseBranch: 'release/1', budget: '2.5', mode: 'code', openPullRequest: false, model: 'strong' }
    const body = createBody(fields, 2.5, { force: true })
    expect(keptRun(storage, 'NEX-3', WS_A, 0)).toBeNull()
    keepRun(storage, { itemKey: 'NEX-3', body }, 1000)
    expect(keptRun(storage, 'NEX-3', WS_A, 2000)).toEqual({ itemKey: 'NEX-3', body })
    expect(fieldsOf(body)).toEqual(fields)
    expect(fieldsOf(createBody({ ...initialFields(options()), workspaceId: WS_A }, 5))).toEqual({ ...initialFields(options()), workspaceId: WS_A })
    expect(keptRun(storage, 'NEX-4', WS_A, 2000)).toBeNull()
    expect(keptRun(storage, 'NEX-3', WS_B, 2000)).toBeNull()
    expect(keptRun(storage, 'NEX-3', WS_A, 1000 + KEPT_FOR_MS)).not.toBeNull()
    expect(keptRun(storage, 'NEX-3', WS_A, 1001 + KEPT_FOR_MS)).toBeNull()
    forgetRun(storage)
    expect(keptRun(storage, 'NEX-3', WS_A, 2000)).toBeNull()
    for (const broken of ['{', '1', '[]', '{"itemKey":"NEX-3"}', `{"itemKey":"NEX-3","body":{"workspaceId":"${WS_A}"},"at":1}`]) {
      storage.setItem('nexgile.run-in-cloud', broken)
      expect(keptRun(storage, 'NEX-3', WS_A, 2000)).toBeNull()
    }
  })

  test('a browser that keeps nothing, or has no room left, does not stop the start halfway: the person presses once more', () => {
    const run = { itemKey: 'NEX-3', body: { repositoryId: REPO_1, workspaceId: WS_A } } as Parameters<typeof keepRun>[1]
    expect(() => keepRun(null, run, 1000)).not.toThrow()
    expect(() => keepRun({ setItem: () => { throw new DOMException('no room', 'QuotaExceededError') } }, run, 1000)).not.toThrow()
    expect(keptRun(null, 'NEX-3', WS_A, 1000)).toBeNull()
    expect(() => forgetRun(null)).not.toThrow()
    // no window here, as in a browser whose storage is blocked: asking for it throws
    expect(tabStorage()).toBeNull()
  })

  test('the page of the new workspace leads back to the item, whose dialog goes on', () => {
    const there = confirmIn('acme-dev', WS_A, runInWorkspaceHref('acme-dev', 'NEX', 'NEX-3', WS_A))
    expect(there.startsWith(`/o/acme-dev/agents/w/${WS_A}?returnTo=`)).toBe(true)
    const back = returnToFromQuery(there.slice(there.indexOf('?')))
    expect(back.startsWith('/o/acme-dev/specs/NEX/items/NEX-3?')).toBe(true)
    expect(runInCloudRequest(back.slice(back.indexOf('?')))).toEqual({ open: true, workspaceId: WS_A })
  })

  test('a workspace that was asked for again after a lost answer is the same one', async () => {
    const asked: { body: unknown; key: string | undefined }[] = []
    let answers = 0
    const call = async (_name: string, { body }: { body: unknown }, { idempotencyKey }: { idempotencyKey?: string }) => {
      asked.push({ body, key: idempotencyKey })
      if (answers++ === 0) throw new Error('lost')
      return { workspace: { id: WS_A } }
    }
    const make = workspaceMaker({ call } as unknown as Parameters<typeof workspaceMaker>[0], 'org')
    const repository = { id: REPO_1, fullName: 'acme-dev/specs-demo' }
    await expect(make(repository)).rejects.toThrow('lost')
    expect(await make(repository)).toBe(WS_A)
    await make({ id: REPO_2, fullName: 'acme-dev/other' })
    expect(asked[0]!.body).toMatchObject({ name: 'specs-demo', repositoryIds: [REPO_1], resourceClass: 'small' })
    expect(asked[1]).toEqual(asked[0]!)
    expect(asked[2]!.key).not.toBe(asked[0]!.key)
  })
})

describe('the run panel', () => {
  test('shows status (announced politely), workspace, branch, cost and the way to the thread', () => {
    const html = panel([run()])
    expect(html).toMatch(/<span aria-live="polite"[^>]*data-run-status-text="">Running<\/span>/)
    const text = textOf(html)
    expect(text).toContain('Alpha box')
    expect(text).toContain('nex-3-create-the-user-model')
    expect(text).toContain(en('specs.cloudRun.panel.costValue', { spent: '$0.42', budget: '$5.00' }))
    expect(text).toContain('Dana Owner')
    expect(html).toContain(`href="/o/acme-dev/agents/w/${WS_A}?route=projects%2Fproject%2Fproj-1&amp;thread=thread-1"`)
    expect(html).toContain('data-run-open-thread=""')
    // the heading takes the focus for View run
    expect(html).toMatch(/<h2[^>]*tabindex="-1"/)
    expect(render(<CloudRunPanelView client={CLIENT} orgId="org" orgSlug="acme-dev" projectKey="NEX" runs={[]} me={ME} allowed={[]} now={now} onStop={noop} />)).toBe('')
  })

  test('a run whose thread waits for its turn in the workspace is queued, not running, and says why', () => {
    const waiting = panel([run({ threadState: 'queued', spentUsd: 0 })])
    expect(waiting).toMatch(/data-run-status-text="">Queued<\/span>/)
    expect(textOf(waiting)).toContain(en('specs.cloudRun.panel.waitsForTurn'))
    // in its first seconds it is queued, and nobody knows yet that another one has to end first
    const began = panel([run({ threadState: 'queued', spentUsd: 0, startedAt: new Date(now - 3_000).toISOString() })])
    expect(began).toMatch(/data-run-status-text="">Queued<\/span>/)
    expect(began).not.toContain('data-run-waits')
    expect(panel([run()])).not.toContain('data-run-waits')
    // a run that ended while its thread waited says how it ended
    expect(panel([run({ status: 'stopped', threadState: 'queued', errorCode: 'stopped_by_person' })])).toMatch(/data-run-status-text="">Stopped<\/span>/)
  })

  test('a run for which a limit of the organisation leaves no room says that it waits, for what, and can be stopped', () => {
    const runs = panel([run({ status: 'queued', threadState: null, heldBy: 'active_runs' })])
    expect(runs).toMatch(/data-run-status-text="">Waits for its turn<\/span>/)
    expect(textOf(runs)).toContain('This one starts by itself when another one ends.')
    expect(runs).toContain('data-run-stop')
    expect(textOf(panel([run({ status: 'queued', threadState: null, heldBy: 'daily_budget' })]))).toContain("The next day's budget begins at midnight UTC.")
    // one that waits for other work says that first
    expect(runStatusKey(run({ status: 'queued', threadState: null, waitsFor: ['NEX-11'], heldBy: null }))).toBe('specs.cloudRun.status.waiting')
    expect(panel([run({ status: 'running' })])).not.toContain('data-run-held')
  })

  test('a run of a whole story says which one, leads to its tasks, and says what it waits for', () => {
    const story = { id: '2', title: 'The basket follows the customer' }
    const waiting = panel([run({ status: 'queued', threadState: null, story, itemKeys: ['NEX-12', 'NEX-13'], waitsFor: ['NEX-11'] })])
    expect(waiting).toMatch(/data-run-status-text="">Waits for other work<\/span>/)
    expect(textOf(waiting)).toContain('It starts by itself when NEX-11 is done')
    expect(textOf(panel([run({ status: 'queued', threadState: null, story, itemKeys: ['NEX-12'], waitsFor: ['NEX-10', 'NEX-11'] })]))).toContain('It starts by itself when NEX-10 and NEX-11 are done')
    expect(textOf(waiting)).toContain('The basket follows the customer')
    expect(waiting).toContain('href="/o/acme-dev/specs/NEX/items/NEX-13"')
    expect(waiting).toContain('data-run-stop')
    const works = panel([run({ story, waitsFor: [] })])
    expect(works).toContain('data-run-story="2"')
    expect(works).not.toContain('data-run-waits-for-work')
    expect(panel([run()])).not.toContain('data-run-story')
  })

  test('a run that only read says where its answer is, not that a pull request is missing', () => {
    const read = panel([run({ mode: 'chat', status: 'finished', prUrl: null, errorMessage: 'It is there already.', finishedAt: '2026-12-03T10:00:00.000Z' })])
    expect(textOf(read)).toContain(en('specs.cloudRun.panel.answered'))
    expect(read).not.toContain('data-run-no-pr')
    // it makes no branch and no pull request, so none is "None yet"
    expect(read).not.toContain('data-run-branch')
    expect(textOf(read)).not.toContain(en('specs.cloudRun.panel.pullRequest'))
    expect(panel([run({ mode: 'code', status: 'finished', prUrl: null, errorMessage: 'Nothing to do.', finishedAt: '2026-12-03T10:00:00.000Z' })])).not.toContain('data-run-answered')
    expect(panel([run({ mode: 'chat', status: 'running' })])).not.toContain('data-run-answered')
  })

  test('an item in review leads to the pull request of its run; one that is done does not', () => {
    const runs = [run({ status: 'finished', prUrl: 'https://github.com/acme/app/pull/12' })]
    const view = (inReview: boolean) => render(<CloudRunPanelView client={CLIENT} orgId="org" orgSlug="acme-dev" projectKey="NEX" runs={runs} me={ME} inReview={inReview} allowed={[]} now={now} onStop={noop} />)
    expect(view(true)).toMatch(/<a href="https:\/\/github.com\/acme\/app\/pull\/12"[^>]*data-run-review=""[^>]*>Review the pull request</)
    expect(view(false)).not.toContain('data-run-review')
  })

  test('a run that waits for the person says so and leads to its thread first; one that works does not', () => {
    const waiting = panel([run({ status: 'needs_you', finishedAt: null })])
    expect(textOf(waiting)).toContain(en('specs.cloudRun.panel.needsYou'))
    expect(waiting).toMatch(/<a[^>]*class="[^"]*bg-accent-solid[^"]*"[^>]*data-run-open-thread=""/)
    const running = panel([run({ status: 'running', finishedAt: null })])
    expect(running).not.toContain('data-run-asks')
    expect(running).not.toMatch(/bg-accent-solid[^>]*data-run-open-thread/)
    // no thread to answer in: nothing to press for
    expect(panel([run({ status: 'needs_you', threadId: null })])).not.toContain('data-run-asks')
  })

  test('a finished run whose thread got more to do says that it works again, and asks when it waits for the person', () => {
    const finished = (threadState: string, over: object = {}) => run({ status: 'finished', threadState, prUrl: 'https://github.com/acme/app/pull/12', finishedAt: '2026-12-03T10:00:00.000Z', ...over })
    const view = (r: CloudRun) => render(<CloudRunPanelView client={CLIENT} orgId="org" orgSlug="acme-dev" projectKey="NEX" runs={[r]} me={ME} inReview allowed={[]} now={now} onStop={noop} />)
    for (const state of ['working', 'queued']) {
      const html = view(finished(state))
      expect(textOf(html)).toContain(en('specs.cloudRun.panel.worksAgain'))
      expect(html).toMatch(/data-run-status-text="">Finished<\/span>/)
      expect(html).toMatch(/<a[^>]*bg-accent-solid[^>]*data-run-review=""/)
    }
    // the question comes first, before the pull request
    const asking = view(finished('needs_you'))
    expect(textOf(asking)).toContain(en('specs.cloudRun.panel.needsYou'))
    expect(asking).toMatch(/<a[^>]*bg-accent-solid[^>]*data-run-open-thread=""/)
    expect(asking).not.toMatch(/<a[^>]*bg-accent-solid[^>]*data-run-review=""/)
    // who cannot open the workspace is not asked
    expect(view(finished('needs_you', { mayOpen: false }))).not.toContain('data-run-asks')
    for (const state of ['finished', 'resolved', 'stopped', 'failed']) {
      const html = view(finished(state))
      expect([state, html.includes('data-run-works-again'), html.includes('data-run-asks')]).toEqual([state, false, false])
    }
    // pressed Stop: the thread's own word comes a moment later
    expect(threadGoesOn({ status: 'stopped', threadState: 'working' })).toBeNull()
  })

  test('a run refused for an untrusted repository leads to the workspace that trusts it, and back to the dialog', () => {
    const html = panel([run({ status: 'refused', errorCode: 'folder_not_trusted', errorMessage: 'The folder of "specs-demo" is not trusted.', finishedAt: '2026-12-03T11:59:00.000Z' })])
    const href = /href="([^"]+)"[^>]*data-run-trust=""/.exec(html)?.[1]?.replace(/&amp;/g, '&') ?? ''
    expect(href.startsWith(`/o/acme-dev/agents/w/${WS_A}?returnTo=`)).toBe(true)
    expect(returnToFromQuery(href.slice(href.indexOf('?')))).toBe(`/o/acme-dev/specs/NEX/items/NEX-3?runInCloud=1&workspace=${WS_A}`)
    expect(textOf(html)).toContain(en('specs.cloudRun.panel.trustHint'))
    expect(panel([run({ status: 'refused', errorCode: 'paused' })])).not.toContain('data-run-trust')
    expect(panel([run({ status: 'refused', errorCode: 'folder_not_trusted', workspaceName: null })])).not.toContain('data-run-trust')
  })

  test('a run refused because its threads are paused leads to the workspace that resumes them', () => {
    const html = panel([run({ status: 'refused', errorCode: 'paused', errorMessage: '"specs-demo" is paused.', threadId: null, finishedAt: '2026-12-03T11:59:00.000Z' })])
    expect(html).toMatch(new RegExp(`href="/o/acme-dev/agents/w/${WS_A}"[^>]*data-run-resume=""`))
    expect(textOf(html)).toContain(en('specs.cloudRun.panel.resumeHint'))
    // not for another end, and not where the workspace is gone
    expect(panel([run({ status: 'refused', errorCode: 'folder_not_trusted' })])).not.toContain('data-run-resume')
    expect(panel([run({ status: 'refused', errorCode: 'paused', workspaceName: null })])).not.toContain('data-run-resume')
  })

  test('Stop shows to the person who asked and to an Admin or owner of the project, not to another editor', () => {
    expect(panel([run()])).toContain('data-run-stop=""')
    expect(panel([run()], { me: OTHER, allowed: ALLOWED.editor })).not.toContain('data-run-stop')
    expect(panel([run()], { me: OTHER, allowed: ALLOWED.admin })).toContain('data-run-stop=""')
    expect(panel([run({ status: 'finished', finishedAt: '2026-12-03T11:59:00.000Z' })])).not.toContain('data-run-stop')
    expect(textOf(panel([run()], { stopping: true }))).toContain(en('specs.cloudRun.panel.stopping'))
    expect(canStop(run({ status: 'queued' }), ME, [])).toBe(true)
    expect(canStop(run({ requestedBy: null }), ME, ['members.manage'])).toBe(true)
    expect(canStop(run({ requestedBy: null }), ME, ['workItem.write'])).toBe(false)
  })

  test('says "Status is now set by people" once someone changed the status during the run', () => {
    const html = panel([run({ statusSync: 'off' })])
    expect(textOf(html)).toContain('Status is now set by people')
    expect(panel([run()])).not.toContain('data-run-status-by-people')
  })

  test('a run that ended on an error says why, with its masked message as text; Stopped at its budget', () => {
    // the workspace says the same words as the panel: once is enough
    const atBudget = textOf(panel([run({ status: 'stopped', errorCode: 'budget_reached', errorMessage: 'Stopped at its budget.', finishedAt: '2026-12-03T11:59:00.000Z' })]))
    expect(atBudget.split('Stopped at its budget.')).toHaveLength(2)
    const byPerson = panel([run({ status: 'stopped', errorCode: 'stopped_by_person', errorMessage: workItemStopReasonWords('person'), finishedAt: '2026-12-03T11:59:00.000Z' })])
    expect(textOf(byPerson).split(en('specs.cloudRun.errors.stoppedByPerson'))).toHaveLength(2)
    expect(byPerson.match(/data-run-end="stopped_by_person"[^>]*>(.*?)<\/div>/)![1]!.match(/<p/g)).toHaveLength(1)
    const failed = panel([run({ status: 'failed', errorCode: 'thread_failed', errorMessage: 'Tests failed <img src=x>', finishedAt: '2026-12-03T11:59:00.000Z' })])
    expect(textOf(failed)).toContain(en('specs.cloudRun.errors.threadFailed'))
    expect(failed).toContain('Tests failed &lt;img src=x&gt;')
    expect(failed).not.toContain('<img')
    expect(textOf(panel([run({ status: 'stopped', errorCode: 'budget_reached', finishedAt: '2026-12-03T11:59:00.000Z' })]))).toContain('Stopped at its budget')
    expect(runEndKey({ status: 'refused', errorCode: 'something_new' })).toBe('specs.cloudRun.errors.other')
    expect(runEndKey({ status: 'refused', errorCode: 'constructor' })).toBe('specs.cloudRun.errors.other')
    expect(runEndKey({ status: 'finished', errorCode: null })).toBeNull()
    expect(runEndKey({ status: 'stopped', errorCode: 'stopped_by_person' })).toBe('specs.cloudRun.errors.stoppedByPerson')
  })

  test('a finished run shows its pull request, or its summary when it opened none', () => {
    const withPr = panel([run({ status: 'finished', prUrl: 'https://github.com/acme-dev/specs-demo/pull/12', finishedAt: '2026-12-03T11:59:00.000Z' })])
    expect(withPr).toContain('href="https://github.com/acme-dev/specs-demo/pull/12"')
    expect(withPr).toContain('rel="noopener noreferrer"')
    expect(textOf(withPr)).toContain('#12')
    const noPr = panel([run({ status: 'finished', errorMessage: '**Nothing** to change in `src/a.ts`.\n\n| File | Line |\n|---|---|\n| a.ts | 3 |', finishedAt: '2026-12-03T11:58:00.000Z' })])
    expect(textOf(noPr)).toContain(en('specs.cloudRun.panel.noPullRequest'))
    // the agent writes Markdown: drawn as in the chat, not with its marks
    expect(textOf(noPr)).toContain('Nothing to change in src/a.ts')
    expect(noPr).toContain('<td')
    expect(textOf(noPr)).not.toContain('|')
    expect(noPr).not.toContain('data-run-pr-pending')
  })

  test('a run that just finished says its pull request is looked for, not that there is none', () => {
    const justNow = run({ status: 'finished', errorMessage: 'Opened PR #12.', finishedAt: '2026-12-03T11:59:30.000Z' })
    const html = panel([justNow])
    expect(html).toContain('data-run-pr-pending')
    expect(textOf(html)).toContain(en('specs.cloudRun.panel.pullRequestPending'))
    expect(html).not.toContain('data-run-no-pr')
    expect(awaitsPullRequest(justNow, now)).toBe(true)
    expect(awaitsPullRequest(justNow, now + 60_000)).toBe(false)
    expect(awaitsPullRequest({ ...justNow, prUrl: 'https://github.com/acme-dev/specs-demo/pull/12' }, now)).toBe(false)
    expect(awaitsPullRequest({ ...justNow, mode: 'chat' }, now)).toBe(false)
    expect(awaitsPullRequest({ ...justNow, status: 'stopped' }, now)).toBe(false)
  })

  test('earlier runs are listed, and a deleted workspace or person is named so', () => {
    const older = run({ id: '00000000-0000-4000-8000-00000000cc02', status: 'stopped', errorCode: 'stopped_by_person', requestedBy: null, requestedByName: null, finishedAt: '2026-12-02T11:59:00.000Z', createdAt: '2026-12-02T11:00:00.000Z' })
    const html = panel([run({ workspaceName: null, threadId: 'thread-2' }), older])
    expect(html).toContain('data-run-history=""')
    expect(html).toContain(`data-run-history-row="${older.id}"`)
    // QAL (#1865): only the newest were read: a button reads the others, and the heading does not call them all
    expect(html).not.toContain('data-run-history-older')
    const part = panel([run({}), older], { onOlder: () => undefined })
    expect(part).toContain('data-run-history-older')
    expect(textOf(part)).toContain(en('specs.cloudRun.panel.older'))
    expect(textOf(part)).toContain(en('specs.cloudRun.panel.history', { runs: '1+' }))
    const text = textOf(html)
    expect(text).toContain(en('specs.cloudRun.panel.history', { runs: 1 }))
    expect(text).toContain(en('specs.cloudRun.panel.workspaceGone'))
    expect(text).toContain(en('specs.cloudRun.panel.deletedUser'))
    // the workspace is gone: no way to its thread
    expect(html).not.toContain('data-run-open-thread')
    expect(textOf(panel([run({ source: 'automation', requestedBy: null, requestedByName: null, automationRunId: '00000000-0000-4000-8000-00000000ee01' })]))).toContain(en('specs.cloudRun.panel.automation'))
  })

  test('somebody who cannot open the workspace is offered no way into it', () => {
    const others = { mayOpen: false } as const
    for (const [mark, of] of [
      ['data-run-open-thread', { status: 'running' }],
      ['data-run-open-thread', { status: 'needs_you' }],
      ['data-run-trust', { status: 'refused', threadId: null, errorCode: 'folder_not_trusted', errorMessage: 'Nobody trusts the repository.' }],
      ['data-run-resume', { status: 'refused', threadId: null, errorCode: 'paused', errorMessage: 'The threads are paused.' }],
    ] as Array<[string, Partial<CloudRun>]>) {
      expect({ mark, status: of.status, shown: panel([run(of)]).includes(mark) }).toEqual({ mark, status: of.status, shown: true })
      const html = panel([run({ ...of, ...others })], { me: 'someone-else', allowed: ALLOWED.viewer })
      expect(html).not.toContain(mark)
      // what happened is still said
      if (of.errorMessage) expect(textOf(html)).toContain(of.errorMessage)
    }
  })

  test('CWK-2: what a run costs is shown only to who may see it, also in the earlier runs', () => {
    const runs = (seesCosts: boolean) => [run({ seesCosts, spentUsd: seesCosts ? 0.42 : null }), run({ id: 'b', status: 'finished', seesCosts, spentUsd: seesCosts ? 1.5 : null })]
    expect(textOf(panel(runs(true)))).toContain('0.42')
    expect(textOf(panel(runs(true)))).toContain('1.50')
    const hidden = panel(runs(false))
    expect(hidden).not.toContain('data-run-cost')
    expect(textOf(hidden)).not.toContain('5.00')
  })

  test('a finished run of a model without a price says that its cost is not known; an earlier one names no amount', () => {
    const free = run({ status: 'finished', seesCosts: true, spentUsd: 0 })
    expect(textOf(panel([free, { ...free, id: 'b' }]))).toContain(en('specs.cloudRun.panel.noPrice'))
    expect(textOf(panel([free, { ...free, id: 'b' }]))).not.toContain('0.00')
    // at work, nothing says yet that it stays at nothing
    expect(textOf(panel([run({ spentUsd: 0 })]))).toContain(en('specs.cloudRun.panel.costValue', { spent: '$0.00', budget: '$5.00' }))
  })

  test('the helpers: active run, Open thread, amounts', () => {
    expect(activeRunOf([run({ status: 'finished' }), run({ id: 'b', status: 'needs_you' })])?.id).toBe('b')
    expect(activeRunOf([run({ status: 'refused' })])).toBeNull()
    expect(openThreadHref('acme-dev', run({ threadId: null }))).toBeNull()
    // a workspace of several repositories: the link names the run's project, not only the workspace; and the thread, which opens beside its chat
    expect(openThreadHref('acme-dev', run({ threadId: 'thr_1', workspaceId: 'ws1', runnerProjectId: 'proj_7a7a8da6' }))).toBe('/o/acme-dev/agents/w/ws1?route=projects%2Fproject%2Fproj_7a7a8da6&thread=thr_1')
    expect(openThreadHref('acme-dev', run({ threadId: 'thr_1', workspaceId: 'ws1', runnerProjectId: null }))).toBe('/o/acme-dev/agents/w/ws1')
    expect(costValues(run({ spentUsd: null, budgetUsd: 5 }))).toEqual({ spent: '$0.00', budget: '$5.00' })
    expect(costValues(run({ spentUsd: 0.004, budgetUsd: 12.5 }))).toEqual({ spent: '$0.0040', budget: '$12.50' })
  })
})

describe('WEB-04 opened from the dialog', () => {
  test('the address names the repository and where to go back; anything unsafe is dropped', () => {
    expect(newWorkspacePath('acme-dev')).toBe('/o/acme-dev/agents/new')
    expect(newWorkspaceRequest('?repository=acme-dev/specs-demo&returnTo=https://evil.example')).toEqual({ repository: 'acme-dev/specs-demo', returnTo: null })
    // RPO-2: a GitLab project in subgroups is named by its whole path
    expect(newWorkspaceRequest(newWorkspacePath('acme-dev', { repository: 'acme/platform/api' }).split('?')[1]!)).toEqual({ repository: 'acme/platform/api', returnTo: null })
    // RPO-3.3: an Azure DevOps project and repository may have spaces and any letters
    expect(newWorkspaceRequest(newWorkspacePath('acme-dev', { repository: 'contoso/Rückgaben & Zahlung/Order service' }).split('?')[1]!)).toEqual({ repository: 'contoso/Rückgaben & Zahlung/Order service', returnTo: null })
    for (const wrong of ['contoso/My shop', 'contoso/../My web', 'contoso/My shop/a\\b', `contoso/My shop/${'x'.repeat(200)}`]) expect(newWorkspaceRequest(newWorkspacePath('acme-dev', { repository: wrong }).split('?')[1]!)).toEqual({ repository: null, returnTo: null })
    expect(newWorkspaceRequest('?returnTo=//evil.example&repository=../../x')).toEqual({ repository: null, returnTo: null })
    expect(newWorkspaceRequest('?repository=acme/../../x')).toEqual({ repository: null, returnTo: null })
    expect(newWorkspaceRequest('?repository=acme')).toEqual({ repository: null, returnTo: null })
    expect(newWorkspaceRequest('')).toEqual({ repository: null, returnTo: null })
    expect(afterCreatePath(null, WS_A, '/o/acme-dev/agents/w/a')).toBe('/o/acme-dev/agents/w/a')
    expect(returnToFromQuery(afterCreatePath('/o/acme-dev/specs/NEX/items/NEX-3', WS_A, '/x').slice(2))).toBe(`/o/acme-dev/specs/NEX/items/NEX-3?workspace=${WS_A}`)
    expect(runInCloudHref('acme-dev', 'NEX', 'NEX-3')).toBe('/o/acme-dev/specs/NEX/items/NEX-3?runInCloud=1')
    expect(runInCloudRequest('?runInCloud=1&workspace=not-an-id')).toEqual({ open: true, workspaceId: null })
    expect(runInCloudRequest('?workspace=x')).toEqual({ open: false, workspaceId: null })
  })

  test('the repository is found by its name without case, never an archived one', () => {
    const repo = (fullName: string, archived = false) => ({ id: fullName, installationId: 'i', provider: 'github' as const, fullName, defaultBranch: 'main', private: true, archived, htmlUrl: '', cloneUrl: '', pushedAt: null, syncedAt: '2026-12-01T00:00:00.000Z', host: 'github.com', canPush: true, credentialState: 'valid' as const })
    expect(requestedRepository([repo('acme-dev/specs-demo-2'), repo('Acme-Dev/Specs-Demo')], 'acme-dev/specs-demo')?.id).toBe('Acme-Dev/Specs-Demo')
    expect(requestedRepository([repo('acme-dev/specs-demo', true)], 'acme-dev/specs-demo')).toBeNull()
  })
})
