/**
 * QAL: the provider of the organisation's AI connection does not do what it should (docs/cloud/organisation-ai.md, "When a shared
 * connection fails"), on the local stack with runner containers. A scripted model is the provider: it says that the account has no credit,
 * refuses the key, stops in the middle of a document or answers nothing.
 *
 * - In every part where the agent works (a document, the check of its rules, a meeting, the themes of the feedback, an automation, a
 *   question about a comment, questions to an expert, an old system that is read area by area) an
 *   Editor reads that it stopped and who can help, and the owner also what the provider said, with the way to the AI settings.
 * - The owners and admins are told in the app and by email, once for a reason, and an Editor is not; the notice leads to the connection.
 * - Nothing is half done: the document keeps its words, and an answer without its end suggests nothing. Once the provider works again,
 *   the same press works, and nothing of the trouble is left.
 */
import type { Page } from '@playwright/test'
import type { FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { freshOwner, localStack, mailTo, NEEDS_LOCAL_STACK, waitForMail } from '../support/notifications.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { shareConnection } from './support/chat-turns.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { uploadFile } from './support/meeting.ts'
import { openPanel } from './support/side-panel.ts'
import { editorContent, seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, isInDepth, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ADMIN = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
// a new owner: whoever got twenty emails in this hour has the next in a digest
test.use({ orgOwner: freshOwner('ai-trouble') })
test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

const BEFORE = '# Requirements Document\n\n## Introduction\n\nBuyers keep their basket.\n\n## Requirements\n\n### Requirement 1\n\n**User Story:** As a buyer, I want my basket kept, so that I can pay later.\n\n#### Acceptance Criteria\n\n1. WHEN a buyer closes the shop THEN the system SHALL keep the basket\n'
const MORE = '2. WHEN a kept basket is a month old THEN the system SHALL empty it\n'
const fenced = (markdown: string) => `Here is the document.\n\n\`\`\`\`markdown\n${markdown}\`\`\`\`\n`

type Provider = 'works' | 'no credit' | 'refuses' | 'stops in the middle' | 'says nothing'
const ANSWERS: Record<Provider, FakeTurn> = {
  works: { content: fenced(BEFORE + MORE) },
  'no credit': { error: { status: 402, message: 'Your credit balance is too low to access the API.' } },
  refuses: { error: { status: 401, message: 'Incorrect API key provided.' } },
  'stops in the middle': { content: fenced(BEFORE + MORE).slice(0, -40), cutOff: true },
  'says nothing': { content: '' },
}

const panel = (page: Page) => page.locator('[data-agent-panel]')
const jobIs = (page: Page) => panel(page).locator('[data-agent-job]')
const trouble = (page: Page) => page.locator('[data-connection-trouble]').filter({ visible: true })
const STOPPED = en('specs.agent.errors.turnFailed')
const NO_CREDIT = en('specs.agent.setup.failing', { name: 'Scripted model', error: en('web.settings.ai.lastErrorBilling') })
const REFUSED = en('specs.agent.setup.failing', { name: 'Scripted model', error: en('web.settings.ai.lastErrorInvalidApiKey') })

async function shop(team: SpecsTeam) {
  const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const spec = await createSpec(team, project.id, { name: 'Basket', type: 'feature' })
  const documentId = spec.documents.find((d) => d.kind === 'requirements')!.id
  await seedDocument(team, documentId, BEFORE)
  const params = { orgId: team.orgId, projectId: project.id }
  return { params, spec, documentId, url: specsPaths.spec(team.orgSlug, 'SHOP', spec.slug, 'requirements'), home: specsPaths.project(team.orgSlug, 'SHOP') }
}

type Shop = Awaited<ReturnType<typeof shop>>
/** "Draft with agent", as a person presses it, until the job ended so. */
async function draft(team: SpecsTeam, { params, documentId }: Shop, page: Page, ends: 'failed' | 'succeeded'): Promise<void> {
  const newest = async () => (await clientOf(team).call('specs.agentJobs.list', { params, query: { documentId, limit: 1 } })).jobs[0]
  const before = (await newest())?.id
  await runDocumentAction(page, 'agent.draft')
  await panel(page).locator('[data-agent-submit]').click()
  await expect.poll(async () => {
    const job = await newest()
    return job && job.id !== before && job.finishedAt !== null && job.status
  }, { timeout: 240_000, message: 'the job ended' }).toBe(ends)
  await expect(jobIs(page)).toHaveAttribute('data-agent-job-status', ends, { timeout: 30_000 })
}

const noticesOf = async (team: SpecsTeam, page: Page) =>
  (await clientOf(team, page).call('me.notifications.list', { query: { orgId: team.orgId, limit: 50 } })).items.filter((n) => n.type === 'ai.connection_failing')

test('the account has no credit: every part says so to the owner, who is told, and nothing is lost', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(600_000)
  let provider: Provider = 'no credit'
  const model = await scriptedModel(() => ANSWERS[provider])
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: EDITOR, orgRole: 'editor' }])
  const owner = team.owner.page
  const eddie = team.people[EDITOR]!.page
  const made = await shop(team)
  const { params, spec, documentId, url, home } = made
  await shareConnection(team, model)
  const settings = `/o/${team.orgSlug}/settings/ai`
  const says = async (words = NO_CREDIT) => {
    await expect(trouble(owner)).toContainText(words, { timeout: 30_000 })
    await expect(trouble(owner)).toHaveCount(1)
    await expect(trouble(owner).locator('a')).toHaveAttribute('href', settings)
  }

  await test.step('a draft: the Editor reads who can help, the owner what the provider said', async () => {
    await openShown(eddie, team, url, editorContent(eddie))
    await draft(team, made, eddie, 'failed')
    await expect(panel(eddie).locator('[data-agent-error]')).toHaveText(STOPPED)
    await holds(() => trouble(eddie).count(), 0, 1_500, 'nothing about the connection for who cannot change it')
    await openShown(owner, team, `${url}?panel=agent`, panel(owner))
    await expect(panel(owner).locator('[data-agent-error]')).toHaveText(STOPPED)
    await says()
    await expectNoSeriousViolations(owner)
    expect(await storedMarkdown(team, documentId)).toContain('Buyers keep their basket.')
    expect((await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items).toEqual([])
  })

  await test.step('the owner and the admin are told, in the app and by email, and the notice leads to the connection', async () => {
    const admin = team.people[ADMIN]!.page
    await expect.poll(async () => [(await noticesOf(team, owner)).length, (await noticesOf(team, admin)).length], { timeout: 30_000 }).toEqual([1, 1])
    expect(await noticesOf(team, eddie)).toEqual([])
    const mail = await waitForMail(team.owner.email, new RegExp(team.org.name), 60_000, en('web.notifications.email.ai.connection_failing.billing', { name: 'Scripted model' }))
    expect(mail.Text).toContain(settings)
    expect((await mailTo(EDITOR)).filter((m) => m.Subject.includes(team.org.name) && m.Subject.includes('Scripted model'))).toEqual([])
    const item = owner.locator('[data-inbox-item]').filter({ hasText: 'Scripted model' })
    await openShown(owner, team, '/inbox', item)
    await expect(item).toContainText(en('web.settings.ai.lastErrorBilling'))
    await item.locator('[data-inbox-link]').click()
    await expect(owner).toHaveURL(new RegExp(`${settings}$`))
    await expect(owner.getByText(en('web.settings.ai.lastErrorBilling')).first()).toBeVisible({ timeout: 30_000 })
  })

  const client = clientOf(team, eddie)
  const ended = async (jobId: string) => {
    await expect.poll(async () => (await client.call('specs.agentJobs.get', { params: { orgId: team.orgId, jobId } })).job.status, { timeout: 240_000, intervals: [1_000] }).toBe('failed')
  }
  await test.step('the check of the rules', async () => {
    await ended((await client.call('specs.agentJobs.create', { params, body: { kind: 'analyze_requirements', specId: spec.id } })).job.id)
    await openShown(owner, team, url, editorContent(owner))
    await openPanel(owner, 'agent-analyze')
    await expect(owner.locator('[data-analyze-status="failed"]')).toContainText(STOPPED)
    await says()
  })

  await test.step('a meeting', async () => {
    const fileId = await uploadFile({ team, params }, 'weekly.txt', Buffer.from('Ana: We keep a basket for a month.\nBen: Agreed, and then it is emptied.\n'), 'text/plain')
    await client.call('specs.meetings.read', { params: { ...params, fileId }, body: {} })
    await openShown(owner, team, `${home}/knowledge/${fileId}?panel=meeting`, owner.locator('[data-meeting-stopped]'))
    await says()
  })

  await test.step('the themes of the feedback', async () => {
    for (const title of ['The basket was empty', 'My basket is gone']) await client.call('specs.feedback.submit', { params, body: { title, body: 'It was full yesterday.' } })
    await openShown(owner, team, `${home}/feedback`, owner.locator('[data-page-bar-menu]'))
    await owner.locator('[data-page-bar-menu]').click()
    await owner.locator('[data-suggest-themes]').click()
    await expect(owner.locator('[data-suggest-ended]')).toHaveText(STOPPED, { timeout: 240_000 })
    await says()
  })

  await test.step('an automation', async () => {
    const { automation } = await clientOf(team).call('specs.automations.create', { params, body: { name: 'Weekly look', trigger: { type: 'schedule', cron: '0 9 * * 1', timezone: 'UTC' }, action: { type: 'agent_prompt', instructions: 'Say what is unclear.' } } })
    const { run } = await clientOf(team).call('specs.automations.runNow', { params: { orgId: team.orgId, automationId: automation.id } })
    await openShown(owner, team, `${home}/automations/runs/${run.id}`, owner.locator('[data-run-reason="turn_failed"]'))
    await says()
  })

  await test.step('one notice for all of it', async () => {
    expect((await noticesOf(team, owner)).length).toBe(1)
  })

  await test.step('an answer without its end, and an empty one, suggest nothing', async () => {
    for (const next of ['stops in the middle', 'says nothing'] as const) {
      provider = next
      await openShown(eddie, team, url, editorContent(eddie))
      await draft(team, made, eddie, 'failed')
      expect((await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items, next).toEqual([])
      expect(await storedMarkdown(team, documentId), next).toContain('Buyers keep their basket.')
    }
  })

  await test.step('it works again: the same press suggests the change, and nothing of the trouble is left', async () => {
    provider = 'works'
    await draft(team, made, eddie, 'succeeded')
    await expect(editorContent(eddie).locator('.spec-suggest-part[data-suggest-part="insert"]').first()).toBeVisible({ timeout: 30_000 })
    await openShown(owner, team, `${url}?panel=agent`, jobIs(owner))
    await expect(jobIs(owner)).toHaveAttribute('data-agent-job-status', 'succeeded')
    await holds(() => trouble(owner).count(), 0, 1_500, 'no trouble below work that succeeded')
  })
})

test('the provider refuses the key: said once where the setup card stands, and by itself where none does', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(400_000)
  const model = await scriptedModel(() => ANSWERS.refuses)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const owner = team.owner.page
  const { params, url, home } = await shop(team)
  await shareConnection(team, model)
  const fileId = await uploadFile({ team, params }, 'weekly.txt', Buffer.from('Ana: We keep a basket for a month.\nBen: Agreed.\n'), 'text/plain')
  await clientOf(team).call('specs.meetings.read', { params: { ...params, fileId }, body: {} })
  await openShown(owner, team, `${home}/knowledge/${fileId}?panel=meeting`, owner.locator('[data-meeting-stopped]'))
  await expect(trouble(owner)).toContainText(REFUSED, { timeout: 30_000 })
  await openShown(owner, team, `${url}?panel=agent`, owner.locator('[data-agent-setup="connection_failing"]').first())
  await holds(() => trouble(owner).count(), 0, 1_500, 'the setup card says it')
})

const RULES = '# Basket\n\n## Requirements\n\n- REQ-BSK-001: A basket holds at most 40 things.\n- REQ-BSK-002: A basket is emptied after a month.\n'
const folder = (name: string) => Object.fromEntries([1, 2, 3].map((n) => [`src/${name}/part${n}.ts`, `export const part${n} = ${n}\n`]))

test('no credit while the agent works for somebody who waits: a comment, an expert, an old system', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
  test.setTimeout(600_000)
  const model = await scriptedModel(() => ANSWERS['no credit'])
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const owner = team.owner.page
  const eddie = team.people[EDITOR]!
  const { params, documentId, url, home } = await shop(team)
  await shareConnection(team, model)
  const asOwner = clientOf(team)
  const asEddie = clientOf(team, eddie.page)
  /** What both read below the end of that work. */
  const bothRead = async (path: string, part: string) => {
    await openShown(owner, team, path, owner.locator(part).first())
    await expect(trouble(owner)).toContainText(NO_CREDIT, { timeout: 30_000 })
    await expect(trouble(owner)).toHaveCount(1)
    await openShown(eddie.page, team, path, eddie.page.locator(part).first())
    await holds(() => trouble(eddie.page).count(), 0, 1_500, 'nothing about the connection for who cannot change it')
  }

  await test.step('a question about a comment, asked by the Editor', async () => {
    const thread = await asOwner.call('specs.comments.createThread', { params: { orgId: team.orgId, documentId }, body: { anchor: { type: 'quote', quote: { exact: 'Buyers keep their basket.', prefix: '', suffix: '' } }, body: 'For how long?' } })
    await asEddie.call('specs.commentChecks.ask', { params: { orgId: team.orgId, documentId }, body: { threadIds: [thread.id] } })
    await expect.poll(async () => (await asOwner.call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: {} })).items[0]?.asked?.state, { timeout: 240_000, message: 'the agent ended' }).toBe('failed')
    await bothRead(`${url}?thread=${thread.id}`, '[data-ask-failed="turn_failed"]')
    await expect(eddie.page.locator('[data-ask-failed]')).toHaveText(STOPPED)
    await expectNoSeriousViolations(owner)
  })

  await test.step('questions to an expert', async () => {
    const feature = await asOwner.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: 'basket', title: 'Basket' } })
    await seedDocument(team, feature.id, RULES)
    const interview = await asOwner.call('specs.expertInterviews.start', { params, body: { expertId: eddie.userId, documentIds: [feature.id] } })
    await expect.poll(async () => (await asOwner.call('specs.expertInterviews.get', { params: { ...params, interviewId: interview.id } })).state, { timeout: 240_000, message: 'the agent ended' }).toBe('failed')
    await bothRead(`${home}/checks/interviews/${interview.id}`, '[data-interview-failed]')
  })

  await test.step('an old system: the run says why its areas fail', async () => {
    const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
    await fakeGithub.pushCommit(repositories[0]!.fullName, { ...folder('billing'), ...folder('orders') }, 'The old system')
    await asOwner.call('specs.repositories.connect', { params, body: { gitRepositoryId: repositories[0]!.id } })
    const run = await asOwner.call('specs.recovery.create', { params, body: { filesPerArea: 20, budgetUsd: 50 } })
    const at = { ...params, runId: run.id }
    const runNow = () => asOwner.call('specs.recovery.get', { params: at })
    if (await isInDepth(team)) {
      // the agent reads everything for the tree of the product first: the run has no area yet, and says itself that its tries fail
      await expect.poll(async () => (await runNow()).restsUntil ?? null, { timeout: 300_000, message: 'the reading for the tree waits' }).not.toBeNull()
      await bothRead(`${home}/recovery?run=${run.id}`, '[data-recovery-run-state="reading"]')
      await expect(eddie.page.locator('[data-recovery-now]')).toContainText('The last tries did not work, so nothing starts before')
    } else {
      await expect.poll(async () => (await runNow()).state, { timeout: 60_000 }).toBe('planned')
      await asOwner.call('specs.recovery.start', { params: at })
      await expect.poll(async () => (await asOwner.call('specs.recovery.areas', { params: at, query: {} })).items.some((a) => a.lastError === 'turn_failed'), { timeout: 240_000, message: 'an area failed' }).toBe(true)
      await bothRead(`${home}/recovery?run=${run.id}`, '[data-recovery-area-error="turn_failed"]')
    }
    await asOwner.call('specs.recovery.stop', { params: at })
  })
})
