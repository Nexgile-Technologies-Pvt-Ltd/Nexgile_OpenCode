/** Who builds the stories of a plan: the rules, and the parts of the card rendered with the real English strings. The browser runs them in `e2e/specs/specs-build-stories.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import type { SpecWorkPlan, StoryRunOptions, WorkPlanItem, WorkPlanRun, WorkPlanStory } from '@nexgile/platform-client'
import { render as html } from '../../__tests__/fixtures'
import { buildProblem, BuilderChoice, CloudFields, ColleagueFields, NobodyBuilds, TakesFrom, TicketNotes } from '../BuildCard'
import { askedStories, choosable, desktopItemHref, firstChosen, firstCloudChoice, forgetBuild, holders, isBeingBuilt, keepBuild, keptBuild, knowsBest, leftOf, limitChoices, nobodyBuilds, planWithWorkspace, runOf, runWord, setByTicket, storyRunsBody, waitsOutside, type CloudChoice } from '../build-model'
import { WorkPlanTree } from '../WorkPlanTree'
import { KEPT_FOR_MS } from '../../new-workspace'

const item = (n: number, over: Partial<WorkPlanItem> = {}): WorkPlanItem => ({ id: `item${n}`, key: `NEX-${n}`, title: `Step ${n}`, status: 'ready', statusName: null, type: 'feature', version: 1, assigneeId: null, assigneeName: null, waitsFor: [], ...over })
const story = (id: string, items: Array<WorkPlanItem | null>, over: Partial<WorkPlanStory> = {}): WorkPlanStory => ({ id, title: `Story ${id}`, criteria: 1, notNow: false, tasks: items.map((of, n) => ({ id: `${id}.${n}`, title: `Step ${n}`, line: n + 1, optional: false, under: null, item: of })), ...over })
const run = (over: Partial<WorkPlanRun> = {}): WorkPlanRun => ({ id: 'run1', storyId: '1', itemKeys: ['NEX-1'], status: 'running', waitsFor: [], heldBy: null, requestedByName: 'Olivia Owner', ...over })
const planOf = (stories: WorkPlanStory[], runs: WorkPlanRun[] = []): SpecWorkPlan => ({ spec: { id: 'spec1', projectId: 'p1', slug: 'returns', title: 'Returns', type: 'feature' }, stories, others: [], runs })
const options = (over: Partial<StoryRunOptions> = {}): StoryRunOptions => ({
  workspaces: [{ id: 'w1', name: 'shop', state: 'stopped', repositories: ['r1'] }, { id: 'w2', name: 'both', state: 'running', repositories: ['r1', 'r2'] }],
  defaultWorkspaceId: 'w2',
  repositories: [{ id: 'r1', fullName: 'acme/shop', defaultBranch: 'main' }, { id: 'r2', fullName: 'acme/api', defaultBranch: null }],
  defaultRepositoryId: null,
  defaultBudgetUsd: 5,
  maxBudgetUsd: 50,
  ...over,
})

describe('which stories', () => {
  const begun = story('1', [item(1, { status: 'done' }), item(2, { status: 'in_progress', assigneeId: 'u2', assigneeName: 'Eddie' })])
  const next = story('2', [item(3, { waitsFor: ['NEX-2', 'NEX-9'] })])

  test('one can be handed over while it has work left that no agent does', () => {
    const plan = planOf([begun, next, story('3', [null]), story('4', [item(5)], { notNow: true }), story('5', [item(6, { status: 'done' })]), story('6', [item(7, { status: 'canceled' })])])
    expect(choosable(plan).map(one => one.id)).toEqual(['1', '2'])
    expect(leftOf(begun).map(one => one.key)).toEqual(['NEX-2'])
    // by the story, or by one item of it that runs alone
    expect(choosable(planOf([begun, next], [run({ storyId: '2', itemKeys: ['NEX-3'] })])).map(one => one.id)).toEqual(['1'])
    expect(runOf(planOf([begun, next], [run({ storyId: null, itemKeys: ['NEX-2'] })]), begun)?.id).toBe('run1')
  })

  test('one that is built and waits for its review is not built again', () => {
    const built = story('1', [item(1, { status: 'done' }), item(2, { status: 'in_review' })])
    expect(choosable(planOf([built, next])).map(one => one.id)).toEqual(['2'])
    const page = html(<WorkPlanTree place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} plan={planOf([built])} />)
    expect(page).toContain('data-plan-run="review"')
    expect(page).toContain('href="/o/acme-dev/specs/NEX/items/NEX-2"')
    expect(choosable(planOf([story('1', [item(1), item(2, { status: 'in_review' })])]))).toHaveLength(1)
  })

  test('the plan is read again by itself while an agent is at it, for its end is no event; one that waits begins with an event', () => {
    const runs = (over: Partial<WorkPlanRun>) => planOf([begun, next], [run(over)])
    for (const status of ['queued', 'starting', 'running', 'needs_you'] as const) expect(isBeingBuilt(runs({ status }))).toBe(true)
    expect(isBeingBuilt(runs({ status: 'queued', waitsFor: ['NEX-1'] }))).toBe(false)
    expect(isBeingBuilt(runs({ status: 'queued', heldBy: 'daily_budget' }))).toBe(false)
    expect(isBeingBuilt(planOf([begun, next], [run({ status: 'queued', waitsFor: ['NEX-1'] }), run({ id: 'run2' })]))).toBe(true)
    expect(isBeingBuilt(planOf([begun, next]))).toBe(false)
  })

  test('the first one nobody has begun stands there, else the one that is left', () => {
    expect(firstChosen(planOf([begun, next]))).toEqual(['2'])
    expect(firstChosen(planOf([begun]))).toEqual(['1'])
    expect(firstChosen(planOf([]))).toEqual([])
  })

  test('what they wait for outside of them, and who has tasks of them', () => {
    expect(waitsOutside([next])).toEqual(['NEX-2', 'NEX-9'])
    expect(waitsOutside([begun, next])).toEqual(['NEX-9'])
    expect(holders([begun, next], 'u1')).toEqual([{ id: 'u2', name: 'Eddie' }])
    expect(holders([begun, next], 'u2')).toEqual([])
    expect(knowsBest(planOf([begun, next, story('7', [item(8, { assigneeId: 'u3' }), item(9, { assigneeId: 'u3' })])]), new Set(['u2', 'u3']))).toEqual({ id: 'u3', tasks: 2 })
    expect(knowsBest(planOf([next]), new Set(['u2']))).toBeNull()
  })

  test('tasks whose ticket sets the status or the person: the card says that nothing here moves them', () => {
    const jira = (sets: Array<'status' | 'assignee'>, key: string): Pick<WorkPlanItem, 'ticket'> => ({ ticket: { kind: 'jira', key, sets } })
    const one = story('1', [item(1, { status: 'done', ...jira(['status'], 'SHOP-1') }), item(2, { assigneeId: 'u2', assigneeName: 'Eddie', ...jira(['status', 'assignee'], 'SHOP-2') })])
    const two = story('2', [item(3, jira(['status'], 'SHOP-3')), item(4)])
    // what is done is left out; a task without such a ticket is not counted
    expect(setByTicket([one], 'status')).toEqual({ kind: 'jira', keys: ['NEX-2'] })
    expect(setByTicket([one, two], 'status')).toEqual({ kind: 'jira', keys: ['NEX-2', 'NEX-3'] })
    expect(setByTicket([one, two], 'assignee')).toEqual({ kind: 'jira', keys: ['NEX-2'] })
    expect(setByTicket([story('3', [item(5), item(6, { status: 'canceled', ...jira(['status'], 'SHOP-6') })])], 'status')).toBeNull()

    const single = html(<TicketNotes stories={[one]} takeOver />)
    expect(single).toContain('data-build-ticket-status')
    expect(single).toContain('Jira sets the status of NEX-2. An agent&#x27;s work and a merged pull request do not move it here: it is done when its ticket is, and what waits for it starts then.')
    expect(single).toContain('Jira sets who has NEX-2: it stays with its person there, also after a take-over.')
    const both = html(<TicketNotes stories={[one, two]} takeOver={false} />)
    expect(both).toContain('Jira sets the status of 2 of these tasks.')
    expect(both).not.toContain('data-build-ticket-assignee')
    expect(html(<TicketNotes stories={[story('3', [item(5)])]} takeOver />)).toBe('')
  })

  test('whose tasks somebody takes over: who is told by name, and those who left, whom nobody can tell', () => {
    const said = (...names: Array<string | null>) => html(<TakesFrom others={names.map((name, n) => ({ id: `u${n}`, name }))} />)
    expect(said('Ann')).toBe('Take over the tasks of Ann, who is told.')
    expect(said(null)).toBe('Take over the tasks of somebody who is not a member any more.')
    expect(said('Ann', null, 'Ben', null)).toBe('Take over the tasks of Ann and Ben, who are told. Take over the tasks of 2 people who are not members any more.')
  })

  test('a story that waits for a task without a requirement which nobody builds: the card and the plan say so and lead to the task (#1834)', () => {
    const other = (n: number, over: Partial<WorkPlanItem> = {}) => ({ id: `0.${n}`, title: `Step ${n}`, line: n, optional: false, under: null, item: item(n, over) })
    const waiting = story('1', [item(3, { waitsFor: ['NEX-1'] }), item(4, { waitsFor: ['NEX-3', 'NEX-2'] })])
    const plan = (others: ReturnType<typeof other>[], runs: WorkPlanRun[] = []): SpecWorkPlan => ({ ...planOf([waiting], runs), others })
    // the set-up task is ready and no agent has it; the one somebody began and the one nothing waits for are not named
    const setUp = plan([other(1), other(2, { status: 'in_progress' }), other(9)])
    expect(nobodyBuilds(setUp, waitsOutside([waiting])).map(one => one.key)).toEqual(['NEX-1'])
    expect(nobodyBuilds(plan([other(1, { status: 'backlog' }), other(2)]), waitsOutside([waiting])).map(one => one.key)).toEqual(['NEX-1', 'NEX-2'])
    // an agent has it, it is built and waits for a person, or it is done: somebody is at it
    expect(nobodyBuilds(plan([other(1)], [run({ storyId: null, itemKeys: ['NEX-1'] })]), ['NEX-1'])).toEqual([])
    expect(nobodyBuilds(plan([other(1, { status: 'in_review' })]), ['NEX-1'])).toEqual([])
    expect(nobodyBuilds(plan([other(1, { status: 'done' })]), ['NEX-1'])).toEqual([])
    // a task of another story is that story's: only what belongs to no story is named
    expect(nobodyBuilds(plan([]), ['NEX-7'])).toEqual([])

    const card = html(<NobodyBuilds place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} tasks={nobodyBuilds(setUp, waitsOutside([waiting]))} />)
    expect(card).toContain('data-build-nobody')
    expect(card).toContain('One task that this waits for belongs to no story, and nobody builds it yet. Hand it over on its page, or what waits for it never starts:')
    expect(card).toContain('href="/o/acme-dev/specs/NEX/items/NEX-1"')
    expect(html(<NobodyBuilds place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} tasks={[{ key: 'NEX-1' }, { key: 'NEX-2' }]} />)).toContain('2 tasks that this waits for belong to no story, and nobody builds them yet.')
    expect(html(<NobodyBuilds place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} tasks={[]} />)).toBe('')

    // the plan of a story that was handed over and waits
    const queued = run({ status: 'queued', itemKeys: ['NEX-3', 'NEX-4'], waitsFor: ['NEX-1'] })
    const tree = (of: SpecWorkPlan) => html(<WorkPlanTree place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} plan={of} />)
    const stuck = tree(plan([other(1)], [queued]))
    expect(stuck).toContain('An agent starts when NEX-1 is done')
    expect(stuck).toContain('data-plan-run-nobody')
    expect(stuck).toContain('Nobody builds that task yet, and it belongs to no story. Hand it over on its page:')
    // the sentence and its keys are one piece of the line, or the keys stand beside the sentence and break
    expect(stuck).toMatch(/data-plan-run-nobody=""><span>Nobody builds that task yet[^<]*<span><a [^>]*href="\/o\/acme-dev\/specs\/NEX\/items\/NEX-1"/)
    expect(tree(plan([other(1)], [queued, run({ id: 'run2', storyId: null, itemKeys: ['NEX-1'] })]))).not.toContain('data-plan-run-nobody')
    expect(tree(plan([other(1, { status: 'in_review' })], [queued]))).not.toContain('data-plan-run-nobody')
    // a story that runs waits for nothing
    expect(tree(plan([other(1)], [run({ itemKeys: ['NEX-3', 'NEX-4'] })]))).not.toContain('data-plan-run-nobody')
  })

  test('the words of a run', () => {
    expect([run({ status: 'queued', waitsFor: ['NEX-1'] }), run({ status: 'queued' }), run({ status: 'starting' }), run(), run({ status: 'needs_you' })].map(runWord)).toEqual(['waits', 'starts', 'starts', 'works', 'asks'])
    const page = html(<WorkPlanTree place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} plan={planOf([begun, next], [run({ itemKeys: ['NEX-2'] }), run({ id: 'run2', storyId: '2', itemKeys: ['NEX-3'], status: 'queued', waitsFor: ['NEX-2'] })])} />)
    expect(page).toContain('An agent works on it')
    expect(page).toContain('An agent starts when NEX-2 is done')
    // a limit of the organisation leaves no room for it now
    const held = (heldBy: WorkPlanRun['heldBy']) => html(<WorkPlanTree place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} plan={planOf([begun, next], [run({ id: 'run2', storyId: '2', itemKeys: ['NEX-3'], status: 'queued', heldBy })])} />)
    expect(held('active_runs')).toContain('An agent starts when another one ends')
    expect(held('daily_budget')).toContain('An agent starts when today&#x27;s budget has room, or after midnight UTC')
    // several keys read as several
    const two = html(<WorkPlanTree place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} plan={planOf([begun, next], [run({ id: 'run2', storyId: '2', itemKeys: ['NEX-3'], status: 'queued', waitsFor: ['NEX-2', 'NEX-9'] })])} />)
    expect(two).toContain('An agent starts when NEX-2 and NEX-9 are done')
    expect(page).toContain('href="/o/acme-dev/specs/NEX/items/NEX-3"')
  })
})

describe('the cloud', () => {
  const choice: CloudChoice = { repositoryId: 'r1', workspaceId: 'w2', baseBranch: ' release ', budgetUsd: 2 }

  test('begins where the work went so far, in the workspace used last, and without one in a new workspace', () => {
    expect(firstCloudChoice(options())).toEqual({ repositoryId: 'r1', workspaceId: 'w2', baseBranch: '', budgetUsd: 5 })
    expect(firstCloudChoice(options({ defaultRepositoryId: 'r2' }))).toMatchObject({ repositoryId: 'r2', workspaceId: 'w2' })
    expect(firstCloudChoice(options({ workspaces: [], defaultWorkspaceId: null }))).toMatchObject({ repositoryId: 'r1', workspaceId: '' })
    expect(firstCloudChoice(options({ repositories: [] })).repositoryId).toBe('')
  })

  test('the limits hold the usual one of this installation, and none above its maximum', () => {
    expect(limitChoices({ defaultBudgetUsd: 5, maxBudgetUsd: 50 })).toEqual([2, 5, 10])
    expect(limitChoices({ defaultBudgetUsd: 3, maxBudgetUsd: 5 })).toEqual([2, 3, 5])
  })

  test('the request', () => {
    expect(storyRunsBody([{ id: '2' }, { id: '1' }], choice, false)).toEqual({ stories: ['2', '1'], workspaceId: 'w2', repositoryId: 'r1', baseBranch: 'release', budgetUsd: 2 })
    expect(storyRunsBody([{ id: '2' }], { ...choice, baseBranch: ' ' }, true)).toEqual({ stories: ['2'], workspaceId: 'w2', repositoryId: 'r1', budgetUsd: 2, takeOver: true })
  })

  test('CWK-7: one word for the model of all stories, or what each task says', () => {
    const now = (model: string) => ({ model, insteadOf: null })
    const modelWords = { canChoose: true, isSet: true, words: { recommended: now('gpt-5.5'), strong: now('gpt-5.5-pro'), quick: now('gpt-5.5-mini') } }
    const fields = (over: Partial<Parameters<typeof CloudFields>[0]>) => html(<CloudFields place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} load={{ status: 'ready', value: options() }} choice={choice} stories={[story('3', [item(4)])]} busy={false} onChange={() => {}} onRetry={() => {}} {...over} />)
    expect(fields({ modelWords })).toMatch(/data-model-word-choice=""><option value="" selected="">What each task says</)
    expect(fields({ modelWords, choice: { ...choice, model: 'quick' } })).toContain('<option value="quick" selected="">')
    for (const none of [null, { ...modelWords, canChoose: false }]) expect(fields({ modelWords: none })).not.toContain('data-build-field="model"')
    expect(storyRunsBody([story('3', [])], choice, false)).not.toHaveProperty('model')
    expect(storyRunsBody([story('3', [])], { ...choice, model: null }, false)).not.toHaveProperty('model')
    expect(storyRunsBody([story('3', [])], { ...choice, model: 'strong' }, false)).toMatchObject({ model: 'strong' })
  })

  test('a model without a price: no limit is offered and no sum promised, but it is said that there is none', () => {
    const fields = (withoutPrice: StoryRunOptions['withoutPrice'], model?: 'strong') => html(<CloudFields place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} load={{ status: 'ready', value: options({ withoutPrice }) }} choice={{ ...choice, ...(model ? { model } : {}) }} stories={[story('2', [item(3)]), story('3', [item(4)])]} busy={false} onChange={() => {}} onRetry={() => {}} />)
    const says = (text: string) => [text.includes('data-run-no-limit') && !text.includes('data-build-limit'), text.includes('data-build-total')]
    expect(says(fields(['recommended', 'strong', 'quick']))).toEqual([true, false])
    // each task has its own word: some of them have a price, so nothing is said for all
    expect(says(fields(['strong']))).toEqual([false, true])
    expect(says(fields(['strong'], 'strong'))).toEqual([true, false])
    expect(says(fields(undefined, 'strong'))).toEqual([false, true])
  })

  test('says what all of them cost at most, what they wait for, and that a workspace is made', () => {
    const fields = (over: Partial<Parameters<typeof CloudFields>[0]>) => html(<CloudFields place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} load={{ status: 'ready', value: options() }} choice={choice} stories={[story('2', [item(3, { waitsFor: ['NEX-2'] })]), story('3', [item(4)])]} busy={false} onChange={() => {}} onRetry={() => {}} {...over} />)
    const two = fields({})
    expect(two).toContain('At most 4 US dollars for all of them.')
    expect(two).toContain('What waits for NEX-2 starts by itself when that is done.')
    expect(two).toContain('data-build-field="repository"')
    expect(two).not.toContain('data-build-new-workspace')
    const one = fields({ stories: [story('3', [item(4)])], choice: { ...choice, workspaceId: '' }, load: { status: 'ready', value: options({ repositories: options().repositories.slice(0, 1) }) } })
    expect(one).not.toContain('data-build-total')
    expect(one).not.toContain('data-build-field="repository"')
    expect(one).toContain('acme/shop')
    expect(one).toContain('data-build-new-workspace')
    expect(fields({ load: { status: 'ready', value: options({ repositories: [] }) }, choice: null })).toContain('href="/o/acme-dev/specs/NEX/settings/repositories"')
    expect(fields({ load: { status: 'error', problem: { key: 'specs.errors.network' } } })).toContain('<button')
  })
})

describe('while a new workspace gets ready', () => {
  const memory = () => {
    const kept = new Map<string, string>()
    return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }
  }
  const build = { specId: 'spec1', body: { stories: ['1'], workspaceId: 'w9', repositoryId: 'r1' }, idempotencyKey: 'k1' }

  test('what was asked for is kept in the tab, for this spec and workspace and one hour', () => {
    const storage = memory()
    expect(keptBuild(storage, 'spec1', 'w9', 0)).toBeNull()
    keepBuild(storage, build, 1000)
    expect(keptBuild(storage, 'spec1', 'w9', 2000)).toEqual(build)
    expect(keptBuild(storage, 'spec2', 'w9', 2000)).toBeNull()
    expect(keptBuild(storage, 'spec1', 'w8', 2000)).toBeNull()
    expect(keptBuild(storage, 'spec1', 'w9', 1001 + KEPT_FOR_MS)).toBeNull()
    forgetBuild(storage)
    expect(keptBuild(storage, 'spec1', 'w9', 2000)).toBeNull()
    storage.setItem('nexgile.build-stories', '{')
    expect(keptBuild(storage, 'spec1', 'w9', 2000)).toBeNull()
  })

  test('the addresses', () => {
    expect(planWithWorkspace('acme-dev', 'NEX', 'returns', 'w9')).toBe('/o/acme-dev/specs/NEX/s/returns/plan?workspace=w9')
    expect(askedStories('?build=2&build=REQ-CHK-003&build=2&build=')).toEqual(['2', 'REQ-CHK-003'])
    expect(askedStories('?workspace=w9')).toEqual([])
    expect(desktopItemHref('acme-dev', 'NEX-3')).toBe('nexgilecode://work-items/item/acme-dev/NEX-3')
  })
})

describe('the other choices', () => {
  test('four of them, with one chosen', () => {
    const page = html(<BuilderChoice value="agent" onChange={() => {}} disabled={false} labelledBy="h" />)
    expect(page.match(/type="radio"/g)).toHaveLength(4)
    expect(page).toMatch(/checked="" data-builder="agent"|data-builder="agent"[^>]*checked=""/)
    // in a personal space there is no colleague
    const alone = html(<BuilderChoice alone value="cloud" onChange={() => {}} disabled={false} labelledBy="h" />)
    expect([...alone.matchAll(/data-builder="(\w+)"/g)].map(found => found[1])).toEqual(['cloud', 'computer', 'agent'])
  })

  test('a colleague: who has tasks of the spec stands there; nobody to ask says what to do', () => {
    const lena = { userId: 'u3', displayName: 'Lena Fischer', email: null }
    const fields = (over: Partial<Parameters<typeof ColleagueFields>[0]>) => html(<ColleagueFields colleagues={{ status: 'ready', people: [lena] }} suggested={{ id: 'u3', tasks: 3 }} value={lena} busy={false} onChange={() => {}} {...over} />)
    expect(fields({})).toContain('Has 3 tasks of this spec')
    expect(fields({ suggested: null })).not.toContain('tasks of this spec')
    expect(fields({ value: null })).toContain('role="combobox"')
    expect(fields({ colleagues: { status: 'ready', people: [] }, value: null })).toContain('data-build-nobody')
  })

  test('a plan that changed meanwhile is read again and says why', () => {
    const refused = (code: string, details?: unknown) => Object.assign(new Error(code), { status: 409, code, details })
    expect(buildProblem(refused('run_active'))).toEqual({ key: 'specs.plan.build.errors.running', planChanged: true })
    expect(buildProblem(refused('item_closed'))).toMatchObject({ planChanged: true })
    expect(buildProblem(refused('assigned_to_other', { assigneeName: 'Eddie' }))).toMatchObject({ key: 'specs.plan.build.errors.taken', planChanged: true })
    expect(buildProblem(refused('feature_disabled'))).toMatchObject({ key: 'specs.cloudRun.errors.featureDisabled' })
  })
})
