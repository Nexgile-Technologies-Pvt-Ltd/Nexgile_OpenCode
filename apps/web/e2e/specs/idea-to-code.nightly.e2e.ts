/**
 * From an idea to merged code with a real model, scored: the whole product in one run, as a person new to it would go
 * through it. `specs-skills-real.nightly.e2e.ts` scores one skill, `phase4-journey.e2e.ts` walks the same path with a
 * scripted model, and `specs-run-in-cloud.e2e.ts` runs one hand-made item; this one joins them and says how good the
 * result is, stage by stage.
 *
 * The scenario is a folder of `infra/dev/fixtures/journeys/` (`NEXGILE_E2E_JOURNEY`, default `discount-codes`): an idea in
 * a person's words, the repository it is about, and acceptance tests nobody in the run sees. In a fresh organisation with
 * the real model as its AI connection:
 *
 * 1. The owner makes a project, connects the repository and makes a spec, each from the button the page before offers.
 * 2. They have the agent draft requirements.md from the idea, then design.md and tasks.md with no more words, accept what
 *    it suggests and approve each document.
 * 3. They run each work item in the cloud, in order, and merge its pull request on the (fake) GitHub before the next one.
 *    The first run makes the workspace the dialog asks for.
 * 4. The finished repository's own tests and the acceptance tests run in a container without a network.
 *
 * With the new screens of plan #1848 on (`NEXGILE_E2E_NEW_SCREENS=1`) the same person goes the way that those offer
 * (`support/journey/new-screens.ts`): the first steps beside the page, one field for the idea, and the agent's chat beside the text.
 *
 * They write nothing else and fix nothing by hand. Whatever no screen led them to, and whatever had to be done twice, is a
 * detour of the run. Every screen on the way is kept (`support/journey/screens.ts`) and shown to a reviewer: a model that
 * reads images, told what the person wants and not what the right button is.
 *
 * `support/journey/idea-to-code.rubric.md` has the criteria, `score.ts` gives the marks, and `report.ts` writes
 * `apps/web/e2e/reports/idea-to-code/<run>/report.md` with what changed since the scenario's `baseline.json`. A run that
 * stops early is scored on what it reached, and its report is written all the same. The test fails under the pass mark.
 *
 * Needs runner containers, the fake GitHub and a model's key; skips without them. About 6 minutes and $0.30 with DeepSeek:
 *
 *   bun run eval:journey
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSkillRubric } from '@nexgile/spec-model/skills/rubric'
import type { CloudRun, WorkItemDetail } from '@nexgile/platform-client'
import type { Locator, Page } from '@playwright/test'
import { startRealModelProxy } from '../../../electron/e2e/support/real-model-proxy.ts'
import { REAL_MODEL_PROVIDERS, type RealModel } from '../support/fixtures.ts'
import { loadUntilShown } from '../support/load.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { deleteWorkspaces } from '../support/workspace.ts'
import { addAcceptance, runBunTest, type TestRun } from './support/journey/acceptance.ts'
import { judgeJourney } from './support/journey/judge.ts'
import { baselineOf, compare, readBaseline, REPORTS_DIR, scoreJourney, writeReport } from './support/journey/report.ts'
import { JOURNEYS_DIR, loadJourney } from './support/journey/scenario.ts'
import { journeyMarks, type JourneyItem, type JourneyJudgement, type JourneyRecord } from './support/journey/score.ts'
import * as newWay from './support/journey/new-screens.ts'
import { reviewScreen, ScreenBook } from './support/journey/screens.ts'
import { costOf, pricesOf } from './support/run-numbers.ts'
import { storedMarkdown } from './support/spec-editor.ts'
import { clientOf, expect, HAS_NEW_SCREENS, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const NAME = process.env.NEXGILE_E2E_JOURNEY?.trim() || 'discount-codes'
/** The agent's draft of one document: its workspace starts first, and it reads the repository. */
const DRAFT_MS = 20 * 60_000
/** One work item, from Run in cloud to its pull request. */
const RUN_MS = 30 * 60_000
/** The page follows what happens on the server through the project's events. */
const FOLLOW_MS = 60_000
/** A run that still waits this long after the person looked has stopped. */
const NEEDS_YOU_MS = 60_000
/** A run that asks more often than this is not one a person can leave alone. */
const MAX_ANSWERS = 5
/** A finished run's pull request is reported a moment after it (the platform waits a minute before it says there is none). */
const PULL_REQUEST_MS = 75_000

const PHASES = ['requirements', 'design', 'tasks'] as const
type Phase = (typeof PHASES)[number]

const minutesSince = (at: number) => (Date.now() - at) / 60_000

/** The model that marks and reads the screens: `NEXGILE_E2E_JUDGE_MODEL`, else one of the provider's that reads images. */
const judgeModelOf = (model: RealModel) => process.env.NEXGILE_E2E_JUDGE_MODEL?.trim() || (model.provider === 'deepseek' ? 'deepseek-flash' : model.upstreamModel)

/** The organisation's shared AI connection to the real model, its default: what an administrator sets up once. */
async function shareConnection(team: SpecsTeam, model: RealModel): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'real', name: 'Real model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], modelDetails: { [model.model]: { contextWindow: model.contextWindow } }, defaultModel: model.model, apiKey: 'e2e-proxy-adds-the-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'real' },
  })
}

/** The repository's tests in a copy of `files`; with `acceptance`, those alone. */
function testsOf(files: Readonly<Record<string, string>>, acceptance?: Readonly<Record<string, string>>): TestRun {
  const dir = mkdtempSync(join(tmpdir(), 'journey-'))
  try {
    for (const [path, text] of Object.entries(files)) {
      const full = join(dir, path)
      if (!full.startsWith(dir)) continue
      mkdirSync(dirname(full), { recursive: true })
      writeFileSync(full, text)
    }
    if (acceptance) addAcceptance(dir, acceptance)
    return runBunTest(dir, acceptance ? ['./acceptance'] : undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test.describe('from an idea to merged code with a real model, scored @nightly', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test(`${NAME} @nightly`, async ({ browser, page, specsTeam, realModel, fakeGithub, consoleGuard }, testInfo) => {
    test.setTimeout(4 * 60 * 60_000)
    const scenario = loadJourney(NAME)
    const rubric = parseSkillRubric(readFileSync(fileURLToPath(new URL('./support/journey/idea-to-code.rubric.md', import.meta.url)), 'utf8'))
    expect(rubric.problems, 'the rubric reads').toEqual([])
    const startedAt = Date.now()
    const dir = join(REPORTS_DIR, `${new Date(startedAt).toISOString().replace(/[:.]/g, '-')}-${NAME}`)
    const book = new ScreenBook(join(dir, 'screens'))
    const run: JourneyRecord = {
      scenario: NAME, model: `${realModel.provider} ${realModel.upstreamModel}`, startedAt: new Date(startedAt).toISOString(), minutes: 0, costUsd: null,
      stages: [], detours: [], documents: {}, comments: [], items: [], files: null, before: null, own: null, acceptance: null, screens: [], reviews: [],
    }
    let stopped = false
    /** One stage. The first that fails ends the journey; the scoring still runs. */
    const stage = async (name: string, work: () => Promise<void>): Promise<void> => {
      if (stopped) return
      const at = Date.now()
      let error: string | null = null
      try {
        await test.step(name, work)
      } catch (e) {
        error = (e instanceof Error ? e.message : String(e)).replace(/\u001b\[[0-9;]*m/g, '').slice(0, 800)
        stopped = true
        await book.capture(page, 'stopped', `Understand why this stopped and what to do next (${name})`, null).catch(() => {})
      }
      run.stages.push({ name, minutes: minutesSince(at), error })
      console.log(`[journey] ${name}: ${error ? `stopped after ${minutesSince(at).toFixed(1)} min: ${error}` : `${minutesSince(at).toFixed(1)} min`}`)
    }
    const detour = (what: string) => {
      run.detours.push(what)
      console.log(`[journey] detour: ${what}`)
    }

    const team = await specsTeam(browser, [])
    // runner containers come and go while the pages are open (support/load.ts)
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    // New project asks whether the key is taken: 404 says it is free
    consoleGuard.allow(/\/spec-projects\/by-key\/[A-Z0-9]+$/)
    await shareConnection(team, realModel)
    const client = clientOf(team)
    const installed = await fakeGithub.installApp(team.org, { repositories: [scenario.repository] })
    const repo = installed.repositories[0]!.fullName
    await fakeGithub.pushCommit(repo, scenario.files, 'The shop as it is today', { replace: true })
    run.before = testsOf(scenario.files)
    expect(run.before.ran, `the fixture's own tests run: ${run.before.output.slice(-600)}`).toBe(true)

    const key = scenario.project.key
    let projectId = ''
    let specSlug = ''
    const documents: Partial<Record<Phase, string>> = {}

    await stage('project', async () => {
      await openShown(page, team, specsPaths.home(team.orgSlug), page.locator('[data-new-project]').first())
      await book.capture(page, 'specs-home-empty', 'Start describing a new feature for my shop. I have never used this before.', en('specs.project.home.newProject'))
      await page.locator('[data-new-project]').first().click()
      await expect(page.locator('[data-new-project-page]')).toBeVisible()
      await page.getByLabel(en('specs.project.form.name'), { exact: true }).fill(scenario.project.name)
      const keyInput = page.locator('[data-project-key-input]')
      await keyInput.fill(key)
      await page.locator('[data-new-project-page] textarea').fill(scenario.project.description)
      await expect(page.locator('[data-key-check="free"]')).toBeVisible().catch(() => {})
      await book.capture(page, 'new-project', 'Make the project now that I filled it in.', en('specs.project.new.create'))
      await page.locator('[data-create-project]').click()
      await expect(page).toHaveURL(new RegExp(`${specsPaths.project(team.orgSlug, key)}$`))
      await expect(HAS_NEW_SCREENS ? newWay.steps(page) : page.locator('[data-specs-empty="specs"]')).toBeVisible({ timeout: 30_000 })
      const projects = await client.call('specs.projects.list', { params: { orgId: team.orgId }, query: {} })
      projectId = projects.items.find((p) => p.key === key)!.id
    })

    await stage('repository', async () => {
      const step = HAS_NEW_SCREENS ? (await newWay.stepButton(page, 'code')).button : page.locator('[data-checklist-action="repository"]')
      const words = HAS_NEW_SCREENS ? (await newWay.stepButton(page, 'code')).words : (await step.innerText({ timeout: 15_000 })).trim()
      await book.capture(page, 'project-home-new', 'Connect the GitHub repository my shop\'s code is in.', words)
      await step.click()
      const form = page.locator('[data-connect-repository]')
      await expect(form).toBeVisible({ timeout: 30_000 })
      await form.locator('[data-repository-select]').selectOption({ label: repo })
      await book.capture(page, 'connect-repository', `Connect the repository ${repo}, which I picked.`, en('specs.project.repositories.connect'))
      await form.locator('[data-connect-button]').click()
      await expect(page.getByText(repo).first()).toBeVisible({ timeout: 30_000 })
      await expect(form).toBeHidden({ timeout: 30_000 }).catch(() => {})
      await book.capture(page, 'repository-connected', 'I connected the repository. Go back and start my first spec.', null)
    })

    /** The documents of the spec that is open. */
    const readSpec = async () => {
      specSlug = (await page.locator('[data-spec-page]').getAttribute('data-spec-page'))!
      const specs = await client.call('specs.specs.list', { params: { orgId: team.orgId, projectId }, query: {} })
      const spec = await client.call('specs.specs.get', { params: { orgId: team.orgId, specId: specs.items.find((s) => s.slug === specSlug)!.id } })
      for (const phase of PHASES) documents[phase] = spec.documents.find((d) => d.kind === phase)?.id
      expect(Object.keys(documents)).toEqual([...PHASES])
    }

    if (!HAS_NEW_SCREENS) await stage('spec', async () => {
      await openShown(page, team, specsPaths.project(team.orgSlug, key), page.locator('[data-new-spec]').first())
      await book.capture(page, 'project-home-connected', 'Start writing down my feature: it is called "Discount codes".', [en('specs.project.specs.newSpec'), en('specs.project.checklist.firstFeatureAction')])
      await page.locator('[data-new-spec]').first().click()
      const dialog = page.locator('[data-settings-dialog="new-spec"]')
      await expect(dialog).toBeVisible()
      await dialog.getByLabel(en('specs.project.newSpec.name'), { exact: true }).fill(scenario.spec)
      const repository = dialog.getByLabel(en('specs.project.newSpec.repository'), { exact: true })
      if (await repository.isVisible()) {
        const chosen = await repository.evaluate((el) => (el as HTMLSelectElement).selectedOptions[0]?.textContent ?? '')
        if (!chosen.includes(repo)) {
          detour(`New spec does not choose the project's only repository: it says "${chosen}"`)
          await repository.selectOption({ label: repo })
        }
      }
      await book.capture(page, 'new-spec-dialog', 'Make the spec with the name I typed.', en('specs.project.newSpec.create'))
      await dialog.locator('[data-create-spec]').click()
      await expect(page.locator('[data-spec-page]')).toBeVisible({ timeout: 30_000 })
      await readSpec()
    })

    const phaseStep = (phase: Phase): Locator => page.locator(`[data-workflow-phase="${phase}"]`)
    const panel = page.locator('[data-agent-panel]')

    const keepComments = async (phase: Phase): Promise<void> => {
      const comments = await client.call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: documents[phase]! }, query: {} })
      run.comments.push(...comments.items.filter((c) => c.byAgent).map((c) => c.comments.map((m) => m.body).join('\n')))
    }

    /** What was accepted is in the document, and nothing waits on it. */
    const stored = async (phase: Phase): Promise<void> => {
      await expect.poll(async () => (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: documents[phase]! }, query: { status: 'pending' } })).items.length, { timeout: FOLLOW_MS, message: `no suggestion waits on ${phase}` }).toBe(0)
      // what is accepted is stored a few seconds later
      let last = ''
      await expect.poll(async () => {
        const now = await storedMarkdown(team, documents[phase]!)
        const same = now === last
        last = now
        return same
      }, { timeout: FOLLOW_MS, intervals: [4_000], message: `${phase}.md is stored` }).toBe(true)
      run.documents[phase] = last
    }

    /** The agent's draft of one document, accepted as it is. */
    const draft = async (phase: Phase, instruction: string): Promise<void> => {
      await expect(page.locator(`[data-document-tab="${phase}"]`)).toHaveAttribute('aria-current', 'page', { timeout: 30_000 })
      const action = page.locator('[data-start-draft-button]')
      await expect(action).toBeVisible({ timeout: 30_000 })
      const words = (await action.innerText()).trim()
      await book.capture(page, `${phase}-empty`, phase === 'requirements' ? 'Have the agent write the requirements of my feature.' : `Have the agent write ${phase}.md from what I approved.`, words)
      for (let attempt = 1; ; attempt++) {
        await action.click()
        await expect(panel.locator('[data-agent-submit]')).toBeVisible({ timeout: 30_000 })
        if (instruction) await panel.locator('#spec-agent-instruction').fill(instruction)
        if (attempt === 1) await book.capture(page, `${phase}-ask`, instruction ? 'I wrote what the feature is. Have the agent draft it.' : 'Have the agent draft it. I have nothing to add.', en('specs.agent.instruction.submitDraft'), panel.locator('[data-agent-submit]'))
        await panel.locator('[data-agent-submit]').click()
        const job = panel.locator('[data-agent-job]')
        await expect(job).toHaveAttribute('data-agent-job-status', /^(queued|running|succeeded)$/, { timeout: 60_000 })
        if (attempt === 1) await book.capture(page, `${phase}-drafting`, 'Know whether the agent is working and whether I have to wait here.', null, job)
        await expect(job).toHaveAttribute('data-agent-job-status', /^(succeeded|failed|canceled|cancelled)$/, { timeout: DRAFT_MS })
        if ((await job.getAttribute('data-agent-job-status')) === 'succeeded') break
        const why = (await panel.locator('[data-agent-error]').textContent().catch(() => '')) ?? ''
        await book.capture(page, `${phase}-draft-failed-${attempt}`, 'Understand why the draft failed and try again.', null)
        if (attempt === 2) throw new Error(`the draft of ${phase} failed twice: ${why}`)
        detour(`the draft of ${phase} failed and was asked again: ${why}`)
      }
      await book.capture(page, `${phase}-drafted`, 'The agent is done. Take everything it wrote into my document.', en('specs.agent.panel.acceptRun'), panel.locator('[data-agent-run-accept]'))
      await keepComments(phase)
      await panel.locator('[data-agent-run-accept]').click()
      await panel.locator('[data-agent-run-confirm-yes]').click()
      await expect(panel.locator('[data-agent-run]')).toHaveCount(0, { timeout: FOLLOW_MS })
      await stored(phase)
    }

    /** The document approved from where its last suggestion was accepted. */
    const approve = async (phase: Phase): Promise<void> => {
      const button = page.locator('[data-review-approve]')
      await expect(button).toBeVisible({ timeout: 30_000 })
      await book.capture(page, `${phase}-accepted`, `I am happy with ${phase}.md. Say so, so the work can go on.`, (await button.innerText()).trim())
      await button.click()
      const dialog = page.locator('[data-settings-dialog="approve-phase"]')
      const confirm = dialog.locator('[data-approve-confirm]')
      await expect(confirm).toBeEnabled({ timeout: 30_000 })
      if (phase === 'requirements') await book.capture(page, `${phase}-approve`, 'Confirm that I approve it.', en('specs.approvals.actions.approve'))
      await confirm.click()
      await expect(phaseStep(phase)).toHaveAttribute('data-state', 'approved', { timeout: FOLLOW_MS })
      await expect(dialog).toBeHidden({ timeout: 30_000 })
    }

    /** To the next document, by the way the page offers. */
    const next = async (phase: Phase): Promise<void> => {
      // a page opened without a document's name in its address follows the spec: it already shows the next one
      const there = await page.locator('[data-start-draft-button]').isVisible()
      await book.capture(page, `${phase}-next`, `The document before is approved. Go on to ${phase}.md, which comes next.`, [`${phase}.md`, ...(there ? [en('specs.agent.actions.draft')] : [])])
      await phaseStep(phase).getByRole('link').first().click()
    }

    const way: newWay.NewScreensJourney = { page, book, detour, asked: run.comments, draftMs: DRAFT_MS }
    /** The same on the new screens: the agent writes in the chat, and the bar of the page takes it and approves. */
    const draftedAndApproved = async (phase: Phase): Promise<void> => {
      await newWay.drafted(way, phase)
      await keepComments(phase)
      await newWay.acceptAll(way)
      await stored(phase)
      await newWay.approve(way, phase)
      await expect.poll(async () => {
        const spec = (await client.call('specs.specs.list', { params: { orgId: team.orgId, projectId }, query: {} })).items.find((s) => s.slug === specSlug)!
        return (await client.call('specs.approvals.get', { params: { orgId: team.orgId, specId: spec.id } })).phases.find((p) => p.phase === phase)?.state
      }, { timeout: FOLLOW_MS, message: `${phase} is approved` }).toBe('approved')
    }

    if (HAS_NEW_SCREENS) {
      await stage('requirements', async () => {
        await openShown(page, team, specsPaths.project(team.orgSlug, key), page.locator('[data-waits]').first())
        const { button, words } = await newWay.stepButton(page, 'requirement')
        await book.capture(page, 'project-home-connected', 'Start writing down my idea of discount codes.', [...words, en('specs.newChange.title')])
        await newWay.goOn(page, button)
        await newWay.newChange(way, scenario.idea)
        await readSpec()
        await draftedAndApproved('requirements')
      })
      for (const [phase, step] of [['design', 'design'], ['tasks', 'work_items']] as const) {
        await stage(phase, async () => {
          const { button, words } = await newWay.stepButton(page, step)
          await book.capture(page, `${phase}-next`, phase === 'design' ? 'The requirements are approved. Go on to how it will be built.' : 'The design is approved. Go on to the pieces of work.', words)
          await newWay.goOn(page, button)
          await newWay.sendRequest(way, phase)
          await draftedAndApproved(phase)
        })
      }
    } else {
      await stage('requirements', async () => {
        await draft('requirements', scenario.idea)
        await approve('requirements')
      })
      await stage('design', async () => {
        await next('design')
        await draft('design', '')
        await approve('design')
      })
      await stage('tasks', async () => {
        await next('tasks')
        await draft('tasks', '')
        await approve('tasks')
      })
    }

    const itemOf = (itemKey: string): Promise<WorkItemDetail> => client.call('specs.workItems.get', { params: { orgId: team.orgId, key: itemKey }, query: {} })
    const itemKeys = async () => (await client.call('specs.workItems.list', { params: { orgId: team.orgId, projectId }, query: { limit: 100 } })).items.map((i) => i.key)
    let keys: string[] = []

    await stage('work items', async () => {
      // approving the tasks makes them
      let count = 0
      await expect.poll(async () => {
        const now = (await itemKeys()).length
        const same = now > 0 && now === count
        count = now
        return same
      }, { timeout: 2 * FOLLOW_MS, intervals: [4_000], message: 'the approved tasks became work items' }).toBe(true)
      if (HAS_NEW_SCREENS) {
        await newWay.stepDone(page, 'work_items')
        const { button, words } = await newWay.stepButton(page, 'build')
        await book.capture(page, 'tasks-approved', 'The tasks are approved. Start building them.', words)
        await newWay.goOn(page, button)
        await expect(page.locator('[data-run-in-cloud]')).toBeVisible({ timeout: 45_000 })
      } else {
        const build = page.locator('[data-build-open]')
        await expect(build).toBeVisible({ timeout: 30_000 })
        await book.capture(page, 'tasks-approved', 'The tasks are approved. Start building them.', (await build.innerText()).trim())
        await build.click()
      }
      const details = await Promise.all((await itemKeys()).map(itemOf))
      details.sort((a, b) => a.number - b.number)
      for (const d of details) {
        run.items.push({ key: d.key, title: d.title, status: d.status, purpose: d.description?.purpose ?? '', acceptance: d.description?.acceptance ?? [], requirements: d.criteria.map((c) => c.id), parent: d.children.length > 0, runs: [], merged: false })
      }
      // a parent is done when its children are: the person runs the children
      keys = details.filter((d) => d.children.length === 0).map((d) => d.key)
      console.log(`[journey] ${details.length} items: ${details.map((d) => `${d.key} ${d.title}${d.waitsFor.length > 0 ? ` (waits for ${d.waitsFor.map((w) => w.key).join(', ')})` : ''}`).join('; ')}`)
      expect(keys.length, `at most ${scenario.maxItems} items to run`).toBeLessThanOrEqual(scenario.maxItems)
      if (HAS_NEW_SCREENS) return // the step has opened the first item already
      const first = page.locator('[data-work-item-link]').getByText(keys[0]!, { exact: true })
      await expect(first).toBeVisible({ timeout: 30_000 })
      await book.capture(page, 'work-items', `Open the first item to build: ${details.find((d) => d.key === keys[0])!.title}`, [keys[0]!, details.find((d) => d.key === keys[0])!.title])
    })

    const cloudRun = page.locator('[data-cloud-run]')
    const runsOf = async (itemKey: string): Promise<CloudRun[]> => (await client.call('specs.cloudRuns.list', { params: { orgId: team.orgId, key: itemKey }, query: { limit: 20 } })).runs
    const itemStatus = page.locator('[data-item-field="status"]')

    /** Run in cloud's dialog, from the item's page; the first time, the workspace it asks for is made on the way. */
    const startRun = async (item: JourneyItem, first: boolean): Promise<void> => {
      const button = page.locator('[data-run-in-cloud]')
      await expect(button).toBeVisible({ timeout: 30_000 })
      if (first) await book.capture(page, 'item-ready', 'Have the agent build this item and open a pull request.', (await button.innerText()).trim())
      await button.click()
      const dialog = page.locator('dialog[data-settings-dialog="run-in-cloud"]')
      await expect(dialog.locator('[data-run-in-cloud-form]')).toBeVisible({ timeout: 30_000 })
      const trust = page.locator('[data-trust]').getByRole('button', { name: en('cloud.trust.trust') })
      if (await dialog.locator('[data-run-no-workspace]').isVisible()) {
        await book.capture(page, 'run-in-cloud-no-workspace', 'Have the agent build this item. I have no workspace yet.', en('specs.cloudRun.dialog.createWorkspace'))
        await dialog.locator('[data-run-create-workspace]').click()
        const create = page.getByRole('button', { name: en('cloud.newWorkspace.create') })
        await expect(create).toBeEnabled({ timeout: 30_000 })
        await book.capture(page, 'new-workspace', 'Make the workspace the agent needs, then get back to my item.', en('cloud.newWorkspace.create'))
        await loadUntilShown(page, () => create.click(), trust, { guard: consoleGuard, timeout: 180_000 })
        await book.capture(page, 'trust-repository', 'Let the agent work in my repository, then get back to my item.', en('cloud.trust.trust'))
        await loadUntilShown(page, () => trust.click(), dialog.locator('[data-run-in-cloud-form]'), { guard: consoleGuard, timeout: 60_000 })
      }
      await expect(dialog.locator('[data-run-start]')).toBeEnabled({ timeout: 60_000 })
      await dialog.locator('[data-run-field="budget"]').fill(String(scenario.budgetUsd))
      const start = dialog.locator('[data-run-start]')
      const words = (await start.innerText()).trim()
      if (first) await book.capture(page, 'run-in-cloud', 'Start the agent on this item with the budget I gave.', words)
      if (words === en('specs.cloudRun.dialog.startAnyway')) detour(`${item.key} could only be started with "${words}": it waits for ${(await itemOf(item.key)).waitsFor.map((w) => `${w.key} (${w.status})`).join(', ')}`)
      if (await dialog.locator('[data-run-new-workspace]').isVisible()) {
        // The new screens: the same button makes the workspace, and the run starts once its repository is trusted
        await loadUntilShown(page, () => start.click(), trust, { guard: consoleGuard, timeout: 180_000 })
        await book.capture(page, 'trust-repository', 'Let the agent work in my repository.', en('cloud.trust.trust'))
        await loadUntilShown(page, () => trust.click(), cloudRun, { guard: consoleGuard, timeout: 60_000 })
      } else {
        await start.click()
      }
      await expect(dialog).toBeHidden({ timeout: 60_000 })
    }

    /** What a person does when the item says Needs you: opens the thread, approves what it asks, and comes back. False when nothing asks there. */
    const answerThread = async (itemKey: string): Promise<boolean> => {
      await expect(cloudRun).toHaveAttribute('data-run-status', 'needs_you', { timeout: 30_000 }).catch(() => {})
      const openThread = cloudRun.locator('[data-run-open-thread]')
      const first = !book.screens.some((s) => s.id === 'item-needs-you')
      if (first) await book.capture(page, 'item-needs-you', 'The agent stopped and waits for me. Find out what it needs.', en('specs.cloudRun.panel.openThread'))
      const approve = page.locator('[data-testid="thread-ask-approve"]').first()
      let asked = ''
      try {
        await loadUntilShown(page, () => openThread.click(), approve, { guard: consoleGuard, timeout: 60_000 })
        asked = (await page.locator('[data-testid="thread-ask"]').first().innerText()).replace(/\s+/g, ' ').slice(0, 300)
        if (first) await book.capture(page, 'thread-asks', 'See what the agent wants to do and let it.', en('threads.ask.approve'), approve)
        await approve.click()
        await expect(approve).toBeHidden({ timeout: 30_000 })
      } catch (error) {
        console.log(`[journey] ${itemKey}: nothing to answer (${String(error instanceof Error ? error.message : error).split('\n')[0]})`)
        asked = ''
      }
      await openShown(page, team, specsPaths.item(team.orgSlug, key, itemKey), itemStatus)
      if (asked) detour(`${itemKey} waited for the person: ${asked}`)
      return asked !== ''
    }

    for (const [index, itemKey] of keys.entries()) {
      const item = run.items.find((i) => i.key === itemKey)!
      await stage(`build ${itemKey}`, async () => {
        await openShown(page, team, specsPaths.item(team.orgSlug, key, itemKey), itemStatus)
        for (let attempt = 1; ; attempt++) {
          const at = Date.now()
          await startRun(item, index === 0 && attempt === 1)
          await expect(cloudRun).toBeVisible({ timeout: 60_000 })
          if (index === 0 && attempt === 1) await book.capture(page, 'run-started', 'See that the agent started and how far it is.', null)
          let last: CloudRun | undefined
          // Finished comes first, its pull request a moment later (the platform waits a minute for it)
          const ended = () => !!last && ['finished', 'failed', 'stopped', 'refused'].includes(last.status) && !(last.status === 'finished' && !last.prUrl && Date.now() - Date.parse(last.finishedAt!) < PULL_REQUEST_MS)
          const until = async (holds: () => boolean, timeout: number) => {
            await expect.poll(async () => {
              last = (await runsOf(itemKey))[0]
              return holds()
            }, { timeout, intervals: [5_000], message: `${itemKey}'s run goes on` }).toBe(true)
          }
          for (let answers = 0; ; answers++) {
            await until(() => ended() || last?.status === 'needs_you', Math.max(5_000, RUN_MS - (Date.now() - at)))
            if (ended()) break
            if (answers === MAX_ANSWERS) throw new Error(`${itemKey} asked for the person more than ${MAX_ANSWERS} times`)
            const answered = await answerThread(itemKey)
            // it goes on a moment after the answer; the next question may come before this sees it
            const goesOn = await until(() => last?.status !== 'needs_you', NEEDS_YOU_MS).then(() => true, () => false)
            if (!answered && !goesOn) throw new Error(`${itemKey} waits for the person, and nothing they could answer was found`)
          }
          if (!last) throw new Error(`${itemKey} has no run`)
          const number = last.prUrl ? Number(/\/pull\/(\d+)/.exec(last.prUrl)?.[1]) || null : null
          item.runs.push({ status: last.status, reason: last.errorCode ?? (last.prUrl ? null : last.errorMessage), pullRequest: number, minutes: minutesSince(at) })
          console.log(`[journey] ${itemKey} run ${attempt}: ${last.status}${last.errorCode ? ` (${last.errorCode})` : ''}, ${number ? `#${number}` : `no pull request: ${last.errorMessage ?? ''}`}`)
          if (last.status === 'finished' && number) {
            await expect(itemStatus).toHaveValue('in_review', { timeout: FOLLOW_MS })
            if (index === 0) await book.capture(page, 'item-in-review', 'The agent is done. Look at what it changed.', en('specs.cloudRun.panel.reviewPullRequest'))
            await fakeGithub.mergePullRequest(repo, number)
            await expect(itemStatus).toHaveValue('done', { timeout: FOLLOW_MS })
            item.merged = true
            if (index === 0) await book.capture(page, 'item-done', 'Go on with the next item of my feature.', null)
            break
          }
          await book.capture(page, `${itemKey.toLowerCase()}-run-ended-${attempt}`, 'The agent stopped without a pull request. Understand why and try again.', null)
          if (attempt === 2) throw new Error(`${itemKey} ended twice without a pull request: ${last.errorMessage ?? last.errorCode ?? last.status}`)
          detour(`${itemKey} was run again: ${last.errorMessage ?? last.errorCode ?? last.status}`)
        }
      })
    }

    await stage('finished', async () => {
      await openShown(page, team, specsPaths.spec(team.orgSlug, key, specSlug), page.locator('[data-spec-page]'))
      await book.capture(page, 'spec-built', 'See whether my whole feature is built.', null)
      await openShown(page, team, specsPaths.project(team.orgSlug, key), page.locator(HAS_NEW_SCREENS ? '[data-waits]' : '[data-spec-list]').first())
      await book.capture(page, 'project-home-built', 'See where my feature stands.', null)
    })

    // From here nothing touches the app: what is there is read, tested and scored, however far the journey came
    for (const phase of PHASES) if (documents[phase]) run.documents[phase] ??= (await storedMarkdown(team, documents[phase]!).catch(() => '')) || undefined
    for (const item of run.items) item.status = (await itemOf(item.key).catch(() => null))?.status ?? item.status
    if (run.items.some((i) => i.merged)) {
      run.files = await fakeGithub.readFiles(repo, 'main')
      run.own = testsOf(run.files)
      run.acceptance = testsOf(run.files, scenario.acceptance)
    }
    const deleting = page.close().then(() => deleteWorkspaces(team.org)).catch((error: unknown) => console.warn('[journey] the workspaces were not deleted:', error))

    const judgeModel = judgeModelOf(realModel)
    const judge = await startRealModelProxy({ apiKey: process.env.NEXGILE_E2E_MODEL_API_KEY!, target: REAL_MODEL_PROVIDERS[realModel.provider]!.baseUrl, model: judgeModel })
    let judgement: JourneyJudgement | null = null
    try {
      if (run.documents.requirements) judgement = await judgeJourney(judge, judgeModel, scenario, run.documents, run.comments)
      // where the journey itself stopped there is no step to judge: the picture is kept for the reader
      const waiting = book.screens.filter((s) => s.id !== 'stopped')
      const review = async () => {
        for (let screen = waiting.shift(); screen; screen = waiting.shift()) {
          const picture = (name: 'desktop' | 'phone') => readFileSync(join(dir, 'screens', screen!.files[name]))
          run.reviews.push(await reviewScreen(judge, judgeModel, screen, { desktop: picture('desktop'), phone: picture('phone') }))
        }
      }
      await Promise.all([review(), review(), review(), review()])
      const order = book.screens.map((s) => s.id)
      run.reviews.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
    } finally {
      await judge.close()
    }
    await deleting
    run.screens = book.screens.map(({ text: _, ...screen }) => screen)
    run.minutes = minutesSince(startedAt)
    const prices = pricesOf(realModel.provider)
    if (prices) run.costUsd = [...realModel.proxy.responses, ...judge.responses].reduce((sum, r) => sum + (r.usage ? costOf(r.usage, prices) : 0), 0)

    const score = scoreJourney(rubric, journeyMarks(scenario, run, judgement))
    const scenarioDir = join(JOURNEYS_DIR, NAME)
    const baseline = readBaseline(scenarioDir)
    const report = writeReport(dir, run, score, judgement, baseline)
    if (process.env.NEXGILE_E2E_JOURNEY_BASELINE === '1') writeFileSync(join(scenarioDir, 'baseline.json'), `${JSON.stringify(baselineOf(run.model, score), null, 2)}\n`)
    await testInfo.attach('report.md', { path: report, contentType: 'text/markdown' })
    console.log([`[journey] ${NAME}: ${score.total} of ${score.points} with ${run.model}`, ...score.lines.map((l) => `[journey]   ${l}`), `[journey] ${report}`].join('\n'))
    for (const c of compare(score, baseline)) console.log(`[journey] ${c.after < c.before ? 'lost' : 'gained'}: ${c.criterion}. ${c.title}: ${c.before} to ${c.after}`)
    expect(run.stages.filter((s) => s.error).map((s) => `${s.name}: ${s.error}`), 'the stages that stopped').toEqual([])
    expect(score.total, `the total reaches the pass mark (${score.pass})`).toBeGreaterThanOrEqual(score.pass)
  })
})
