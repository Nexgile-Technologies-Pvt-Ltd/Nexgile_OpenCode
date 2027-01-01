/**
 * QAL-1, walk one: from the talk of a small shop to a fault that a customer wrote about, repaired and in the shop. The story is
 * `docs/test-scenarios/specs/new-product.md`; each step here has the number that it has there. The model is scripted (`support/new-shop.ts`);
 * the workspace, the shop that is built, the browser of the agent that tries it and its video are real. Needs `NEXGILE_DEV_RUNNERS=provider`.
 *
 * - Rosa begins without a key for an AI model and without a repository, and presses only what the pages offer her.
 * - She closes the computer while the agent writes (step 5), and goes on from the home the next day (step 6).
 * - Tim joins in the middle and may edit; Mara only reads, on her phone.
 * - The first run is refused by the provider of the model, and one file is damaged.
 * - Two other tests do steps 7 and 11, what is wrong put right and the approval: one with the keyboard alone, one with a finger at 390 pixels.
 */
import type { Locator, Page } from '@playwright/test'
import type { ProjectWaitKind } from '@nexgile/platform-client'
import type { ScriptedModel } from '../support/fixtures.ts'
import { NEEDS_LOCAL_STACK, localStack, mailMessage, waitForMail } from '../support/notifications.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { steady } from '../support/waits.ts'
import { deleteWorkspaces } from '../support/workspace.ts'
import { vttOf } from '../../../../packages/spec-model/src/__tests__/fixtures/meetings.ts'
import { agentAtWork } from './support/changed-documents.ts'
import { shareConnection } from './support/chat-turns.ts'
import { pressStep, runDocumentAction, runSelectionAction } from './support/document-actions.ts'
import { acceptAllChanges, agentQuestion, askAgent, firstStep, firstSteps, goOn, reviewDock } from './support/first-steps.ts'
import { DESIGN, freeAddress, MORE_WANTED, MORE_WRITTEN, newShop, NOT_PAID, OPEN_QUESTION, openTheShop, RIGHT, TALK, TITLE, WRONG } from './support/new-shop.ts'
import { onePage } from './support/one-page-summary.ts'
import { openPanel } from './support/side-panel.ts'
import { seedDocument } from './support/spec-editor.ts'
import { clientOf, createProject, createSpec, expect, KEY_IS_FREE, openShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const KEY = 'RL'
const TIM = 'editor@acme.test'
const MARA = 'viewer@acme.test'
const TALK_FILE = 'talk-about-baskets.vtt'
const PHOTO = 'paper note.jpg'
const QUESTION = 'Does this count for a guest without an account too?'
const ANSWER = 'Only with an account. A guest has no second device that we know of.'
const THEME = 'The number in the basket is wrong after signing in'
const COMPLAINT = 'The basket is there, but the number of my socks is wrong'
const COMPLAINT_TOO = 'Three socks on the phone, one on the laptop. The rest was right.'
/** It begins like a photo, and nothing after that can be read. */
const DAMAGED = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]), Buffer.alloc(3000, 0x5a)])

const menu = (page: Page, place: string) => page.locator(`nav[data-project-menu] a[href$="/specs/${KEY}/${place}"]`)
const runDialog = (page: Page) => page.locator('dialog[data-settings-dialog="run-in-cloud"]')

/** The button of what waits on the home: of this kind, with these words. */
const waiting = (page: Page, kind: ProjectWaitKind, words = '') => page.locator(`[data-waits] [data-wait-kind="${kind}"]`).filter({ hasText: words }).locator('[data-wait-go]').first()

/** So many changes wait on this page once the agent is done writing, and all of them are accepted. */
async function acceptAll(page: Page, changes: number): Promise<void> {
  await expect(page.locator('[data-chat-message]').last()).toContainText('It is on the page.', { timeout: 90_000 })
  await expect(reviewDock(page)).toContainText(new RegExp(`\\d of ${changes} change`), { timeout: 20_000 })
  await acceptAllChanges(page)
}

/** The person approves the page that is open. */
async function approve(page: Page, phase: 'requirements' | 'design'): Promise<void> {
  await pressStep(page, phase, 'approve')
  await page.locator('dialog[open] [data-approve-confirm]').click()
  await expect(page.locator('dialog[open]')).toHaveCount(0, { timeout: 20_000 })
}

/** Where a word of the line is on the screen. */
async function placeOf(line: Locator, word: string): Promise<{ x: number; y: number; width: number; height: number }> {
  const at = await line.evaluate((el, sought) => {
    const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = texts.nextNode(); n; n = texts.nextNode()) {
      const from = (n as Text).data.indexOf(sought)
      if (from < 0) continue
      const range = document.createRange()
      range.setStart(n, from)
      range.setEnd(n, from + sought.length)
      const { x, y, width, height } = range.getBoundingClientRect()
      return { x, y, width, height }
    }
    return null
  }, word)
  expect(at, `${word} is on the page`).not.toBeNull()
  return at!
}

/** Presses the word in the middle of the line twice, as somebody who wants to write over it: once the line stands still under the pointer. */
async function chooseWord(line: Locator, word: string): Promise<void> {
  const { x, y, width, height } = await steady(() => placeOf(line, word), 500, { what: `the place of "${word}"` })
  await line.page().mouse.dblclick(x + width / 2, y + height / 2)
}

/** From the element that has the keyboard to `target`, with one key. */
async function tabTo(page: Page, target: Locator, max = 80): Promise<void> {
  for (let n = 0; n < max && !(await target.evaluate((el) => el === document.activeElement).catch(() => false)); n++) await page.keyboard.press('Tab')
  await expect(target).toBeFocused()
}

/** The page as the agent left it: three changes wait, and one of them says something wrong. */
async function threeChanges(team: SpecsTeam, model: ScriptedModel): Promise<{ specId: string; path: string }> {
  await shareConnection(team, model)
  const project = await createProject(team, { name: 'Rain & Lamps', key: KEY })
  const spec = await createSpec(team, project.id, { name: TITLE, type: 'feature' })
  const document = spec.documents.find((d) => d.kind === 'requirements')!.id
  await seedDocument(team, document, ['# Requirements', '', 'A basket.', '', '## Requirements', '', '### Requirement 1', '', '#### Acceptance Criteria', '', '1. WHEN a customer signs in THEN the shop SHALL show the same basket', '2. WHEN both baskets hold the same item THEN the shop SHALL keep one of them', ''].join('\n'))
  const agent = await agentAtWork(team, team.owner.email, project.id, 'Write down what we said about the basket.')
  await agent.change([
    { document, kind: 'replace', exact: 'A basket.', text: 'One basket for each customer.' },
    { document, kind: 'insert', exact: 'SHALL show the same basket', text: ' on every device' },
    { document, kind: 'replace', exact: 'one of them', text: WRONG },
  ])
  await agent.close()
  return { specId: spec.id, path: specsPaths.spec(team.orgSlug, KEY, spec.slug, 'requirements') }
}

/** The page says what was agreed on, with the word that was put right, and who agreed. */
async function isAgreed(team: SpecsTeam, specId: string, page: Page): Promise<void> {
  const text = page.locator('[data-spec-editor-content]')
  await expect(text).toContainText('One basket for each customer.')
  await expect(text).toContainText('SHALL show the same basket on every device')
  await expect(text).toContainText(`SHALL keep ${RIGHT}`)
  await expect(text).not.toContainText('newer')
  const { phases } = await clientOf(team).call('specs.approvals.get', { params: { orgId: team.orgId, specId } })
  expect(phases.find((p) => p.phase === 'requirements')).toMatchObject({ state: 'approved', approvals: [{ userId: team.owner.userId, source: 'person' }] })
}

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test('from the talk about an idea to a repaired fault that a customer wrote about', async ({ browser, browserName, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.skip(browserName !== 'chromium', 'the scripted run is Chromium only')
  test.setTimeout(900_000)
  const shop = newShop(KEY)
  const model = await scriptedModel((body) => shop.agents(body), { reply: 'OK.' })
  const team = await specsTeam(browser, [{ email: TIM, orgRole: 'editor' }, { email: MARA, orgRole: 'viewer' }])
  const { org } = team
  const client = clientOf(team)
  // she asks for what was decided before there is a model
  consoleGuard.allow(/status of 409/)
  consoleGuard.allow(KEY_IS_FREE)
  let rosa = team.owner.page
  const pageOf = (doc: string) => specsPaths.spec(org.slug, KEY, 'one-basket-on-every-device', doc)
  let phone: Awaited<ReturnType<typeof browser.newContext>> | undefined
  let live: { address: string; close(): Promise<void> } | undefined
  try {
    await rosa.setViewportSize({ width: 1440, height: 900 })

    await test.step('1. a place for the shop', async () => {
      const make = rosa.getByRole('link', { name: 'New project' }).or(rosa.getByRole('button', { name: 'New project' })).first()
      await openShown(rosa, team, `/o/${org.slug}/specs`, make)
      await make.click()
      await rosa.getByLabel(en('specs.project.form.name'), { exact: true }).fill('Rain & Lamps')
      await rosa.getByLabel(en('specs.project.form.key'), { exact: true }).fill(KEY)
      await rosa.getByRole('button', { name: en('specs.project.new.create') }).click()
      await expect(firstSteps(rosa)).toBeVisible({ timeout: 30_000 })
    })
    const projectId = (await client.call('specs.projects.list', { params: { orgId: org.id }, query: {} })).items[0]!.id

    await test.step('2. the program knows what they said', async () => {
      // begun before the button is there: a key is pressed at once, and the browser has to know by then that the test answers
      const chooser = rosa.waitForEvent('filechooser', { timeout: 60_000 })
      await goOn(rosa, 'documents')
      await expect(rosa.locator('[data-knowledge-home] [data-piece-action="main"]')).toBeFocused({ timeout: 30_000 })
      await rosa.keyboard.press('Enter')
      await (await chooser).setFiles({ name: TALK_FILE, mimeType: 'text/vtt', buffer: Buffer.from(vttOf({ lines: TALK })) })
      await rosa.locator('main').getByRole('link', { name: TALK_FILE }).first().click()
      await expect(rosa.locator('[data-spoken-lines]').first()).toContainText('whoever signs in finds the same basket', { timeout: 60_000 })
    })

    await test.step('3. what they decided, and where it was said; first the key for the model', async () => {
      await rosa.locator('[data-meeting-hint-open]').click()
      await rosa.getByRole('button', { name: en('specs.agent.setup.setUp'), exact: true }).click()
      const form = rosa.locator('dialog[open]')
      await form.locator('[data-ai-field="preset"]').selectOption('custom')
      await form.locator('[data-ai-field="apiKey"]').fill('e2e-fake-model-key')
      await form.locator('[data-ai-field="baseUrl"]').fill(model.baseUrl)
      await form.locator('[data-ai-field="models"]').fill(model.model)
      await form.getByRole('button', { name: 'Connect', exact: true }).click()
      await expect(form).toHaveCount(0, { timeout: 30_000 })
      await rosa.locator('[data-meeting-find-decisions]').click()
      const cards = rosa.locator('[data-meeting-card]')
      await expect(cards).toHaveCount(4, { timeout: 90_000 })
      await expect(cards.filter({ hasText: 'the same basket on every device' }).first()).toBeVisible()
      // they only talked about this one: it stays visible as open
      const sister = rosa.locator('[data-meeting-talked-about]').filter({ hasText: 'a basket for two people' })
      await sister.locator('[data-meeting-keep-open]').click()
      await expect(sister.locator('[data-meeting-open-point]')).toBeVisible({ timeout: 20_000 })
      await rosa.locator('[data-meeting-suggest="3"]').click()
      await expect(rosa.locator('[data-meeting-result]')).toHaveCount(3, { timeout: 60_000 })
    })

    const repository = await test.step('4. the code of the shop', async () => {
      // her friend lets the code in; she only connects the repository. Nobody makes a workspace
      const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
      await openShown(rosa, team, specsPaths.project(org.slug, KEY), rosa.locator('[data-waits]'))
      await goOn(rosa, 'code')
      await rosa.locator('[data-repository-select]').selectOption({ index: 1 })
      await rosa.locator('[data-connect-button]').click()
      await expect(firstStep(rosa, 'code')).toHaveAttribute('data-done', 'true', { timeout: 30_000 })
      return installed.repositories[0]!.fullName
    })

    await test.step('5. the idea written down, with help; she leaves while the agent writes', async () => {
      await openShown(rosa, team, specsPaths.project(org.slug, KEY), waiting(rosa, 'suggestion'))
      await waiting(rosa, 'suggestion').click()
      await expect(reviewDock(rosa)).toBeVisible({ timeout: 45_000 })
      expect(new URL(rosa.url()).pathname).toBe(pageOf('requirements'))
    })

    await test.step('7. one sentence is wrong: put right in its place, and everything else counts', async () => {
      const line = rosa.locator('[data-spec-editor-content]').getByText(`SHALL keep ${WRONG}`).first()
      await line.scrollIntoViewIfNeeded()
      await chooseWord(line, 'newer')
      await expect.poll(() => rosa.evaluate(() => getSelection()?.toString())).toBe('newer')
      await rosa.keyboard.type('higher', { delay: 20 })
      await expect(rosa.locator('[data-spec-editor-content]')).toContainText(`SHALL keep ${RIGHT}`)
      // her own word goes with the rest
      await expect(reviewDock(rosa)).toContainText('2 of 3 changes')
      await reviewDock(rosa).locator('[data-dock-accept-all]').click()
      await expect(reviewDock(rosa)).toContainText('All changes are decided', { timeout: 20_000 })
      // what was decided has her word, not the agent's
      await openPanel(rosa, 'suggestions')
      const hers = rosa.locator('[data-suggestions-decided] > li').filter({ hasText: 'with changed words' })
      await expect(hers).toHaveCount(1)
      await expect(hers.locator('[data-suggestion-after]')).toContainText('higher')
      await expect(hers).not.toContainText('newer')
      await runDocumentAction(rosa, 'agent.chat')
      await askAgent(rosa, 'Help me to write the requirements. What did we forget?')
      await expect(rosa.locator('[data-chat-message]').first()).toBeVisible({ timeout: 30_000 })
    })

    await test.step('6. the next day: the home says what waits, and leads there', async () => {
      const later = await rosa.context().newPage()
      await rosa.close()
      rosa = later
      await rosa.setViewportSize({ width: 1440, height: 900 })
      await rosa.goto(specsPaths.project(org.slug, KEY))
      await expect(waiting(rosa, 'suggestion')).toBeVisible({ timeout: 120_000 })
      await waiting(rosa, 'suggestion').click()
      await expect(reviewDock(rosa)).toBeVisible({ timeout: 60_000 })
      expect(new URL(rosa.url()).pathname).toBe(pageOf('requirements'))
    })

    await test.step('9. what nobody decided stays visible as open', async () => {
      await expect(rosa.locator('[data-spec-editor-content]')).toContainText(OPEN_QUESTION, { timeout: 60_000 })
      await reviewDock(rosa).locator('[data-dock-accept-all]').click()
      await expect(reviewDock(rosa)).toContainText('All changes are decided', { timeout: 20_000 })
      // the answer of yesterday says what the agent assumes, and leads to it
      await runDocumentAction(rosa, 'agent.chat')
      await rosa.locator('[data-chat-item]').first().click()
      await rosa.locator('[data-chat-message="agent"]').last().getByRole('link', { name: 'OP-2' }).click()
      await expect(rosa.getByRole('heading', { name: OPEN_QUESTION })).toBeVisible({ timeout: 30_000 })
      // Rosa could answer it at once; the answer is not known yet, so it stays in the list
      await expect(rosa.locator('[data-point-action="confirm"]')).toBeVisible()
      await rosa.locator('[data-point-action="accept"]').click()
      await expect(rosa.locator('[data-point-action="accept"]')).toHaveCount(0, { timeout: 20_000 })
      await expect.poll(async () => (await client.call('specs.openPoints.list', { params: { orgId: org.id, projectId }, query: {} })).items.map((p) => p.title).sort()).toEqual([expect.stringContaining('two people'), OPEN_QUESTION])
    })

    await test.step('8. Tim joins, asks about a line, and Rosa answers', async () => {
      await rosa.goto(`${specsPaths.project(org.slug, KEY)}/settings/members`)
      for (const [email, role] of [[TIM, 'editor'], [MARA, 'viewer']] as const) {
        const person = rosa.getByLabel('Person', { exact: true })
        await person.click()
        await person.pressSequentially(email.split('@')[0]!, { delay: 20 })
        await rosa.getByRole('option').first().click()
        await rosa.getByRole('combobox', { name: 'Role', exact: true }).selectOption(role)
        await rosa.getByRole('button', { name: 'Add', exact: true }).click()
        await expect.poll(async () => (await client.call('specs.members.list', { params: { orgId: org.id, projectId } })).items.some((m) => m.userId === userIdOf(team, email)), { timeout: 15_000 }).toBe(true)
      }
      const tim = team.people[TIM]!.page
      await tim.setViewportSize({ width: 1440, height: 900 })
      const line = tim.locator('[data-spec-editor-content]').getByText('IF a sign-in fails THEN the shop SHALL keep the basket').first()
      await openShown(tim, team, pageOf('requirements'), line)
      await line.click({ clickCount: 3 })
      await runSelectionAction(tim, 'comments.new')
      await tim.locator('[data-comment-input]').filter({ visible: true }).fill(QUESTION)
      await tim.locator('[data-comment-send]').filter({ visible: true }).click()
      await expect(tim.locator('[data-comment-thread-item]').filter({ hasText: QUESTION })).toBeVisible({ timeout: 20_000 })

      await rosa.goto(specsPaths.project(org.slug, KEY))
      await waiting(rosa, 'comment', QUESTION).click()
      const thread = rosa.locator('[data-comment-thread-view]').filter({ visible: true })
      await expect(thread).toContainText(QUESTION, { timeout: 30_000 })
      await thread.locator('[data-comment-input]').last().fill(ANSWER)
      await thread.locator('[data-comment-send]').last().click()
      await expect(tim.locator('[data-side-panel], .frame-panel').first()).toContainText(ANSWER, { timeout: 30_000 })
    })

    await test.step('10. one page for Mara, who reads it on her phone', async () => {
      // whoever has to show it to somebody looks at Share first: the press there is the question
      await runDocumentAction(rosa, 'shares.share')
      await rosa.locator('[data-share-one-page]').getByRole('button').click()
      await expect(rosa.locator('[data-chat-message="person"]').filter({ visible: true }).last()).toContainText('one-page summary', { timeout: 20_000 })
      const card = rosa.locator('[data-chat-proposal]').filter({ visible: true }).last()
      await expect(card.locator('[data-proposal-apply]')).toBeVisible({ timeout: 90_000 })
      // she reads it before she says yes: what else waits on the page is one line meanwhile
      await expect(rosa.locator('[data-document-alerts-folded]')).toBeVisible()
      await expect(rosa.locator('[data-document-alert]')).toHaveCount(0)
      await card.locator('[data-proposal-apply]').click()
      await expect(card.locator('[data-proposal-created]')).toBeVisible({ timeout: 30_000 })
      const address = (await card.locator('[data-proposal-created]').getAttribute('href'))!
      const { page: herDesk } = team.people[MARA]!
      phone = await browser.newContext({ storageState: await herDesk.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: stack.web })
      const mara = await phone.newPage()
      await mara.goto(address)
      const text = mara.locator('[data-spec-editor-content]')
      await expect(text).toContainText('Whoever signs in finds the same basket on every device.', { timeout: 45_000 })
      await expect(text).toContainText('the higher number counts')
      await expect(text).toContainText(OPEN_QUESTION)
      // she only reads
      await expect(onePage(mara).right).toHaveCount(0)
    })

    await test.step('11. it is on record that the text is agreed, and by whom', async () => {
      await rosa.goto(pageOf('requirements'))
      await expect(rosa.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 45_000 })
      await approve(rosa, 'requirements')
      const spec = (await client.call('specs.specs.list', { params: { orgId: org.id, projectId }, query: {} })).items.find((s) => s.title === TITLE)!
      const agreed = await client.call('specs.approvals.get', { params: { orgId: org.id, specId: spec.id } })
      expect(agreed.phases.find((p) => p.phase === 'requirements')).toMatchObject({ state: 'approved', approvals: [{ userId: team.owner.userId, source: 'person' }] })
      await expect(rosa.locator('.frame-page-bar')).toContainText(new RegExp(en('specs.approvals.state.approved'), 'i'), { timeout: 15_000 })
    })

    await test.step('12. how it will be built, in words that she understands', async () => {
      await goOn(rosa, 'design')
      await expect(agentQuestion(rosa)).toHaveValue(/design/i, { timeout: 45_000 })
      await askAgent(rosa)
      const text = rosa.locator('[data-spec-editor-content]')
      await expect(text).toContainText(DESIGN['Testing Strategy']!, { timeout: 90_000 })
      // one of them says too little: she says so before she decides, and it is written anew in its place
      await askAgent(rosa, MORE_WANTED)
      await expect(text).toContainText(`${DESIGN.Overview} ${MORE_WRITTEN}`, { timeout: 60_000 })
      await expect(text.getByText(DESIGN.Overview!)).toHaveCount(1)
      await acceptAll(rosa, Object.keys(DESIGN).length)
      await expect(text).toContainText(`${DESIGN.Overview} ${MORE_WRITTEN}`)
      await expect(rosa.locator('[data-spec-editor-content]')).toContainText('Nothing has to be pressed.')
      await approve(rosa, 'design')
      // the page that is agreed says what comes next, and leads there
      await expect(rosa.locator('[data-document-alert="approval-next"]').getByRole('link')).toHaveAttribute('href', /\/tasks($|\?)/, { timeout: 15_000 })
    })

    await test.step('13. the pieces of work, and what must be true before each is finished', async () => {
      await goOn(rosa, 'work_items')
      await expect(agentQuestion(rosa)).toHaveValue(/plan/i, { timeout: 45_000 })
      await askAgent(rosa)
      await acceptAll(rosa, 1)
      const make = rosa.locator('[data-create-work-items-button]')
      // the steps read again within a few seconds that the plan has its tasks
      await expect(async () => {
        await goOn(rosa, 'work_items')
        await expect(make).toBeFocused({ timeout: 5_000 })
      }).toPass({ timeout: 45_000 })
      await make.click()
      await expect.poll(async () => (await client.call('specs.workItems.list', { params: { orgId: org.id, projectId }, query: {} })).items.length, { timeout: 30_000 }).toBe(2)
      await goOn(rosa, 'build')
      await expect(rosa).toHaveURL((url) => url.pathname === specsPaths.item(org.slug, KEY, `${KEY}-1`), { timeout: 30_000 })
      // what must be true before it is finished: the three sentences that she agreed to, with the one that she put right
      for (const line of ['show the same basket on every device', `SHALL keep ${RIGHT}`, 'SHALL keep the basket']) await expect(rosa.locator('main')).toContainText(line, { timeout: 30_000 })
    })

    await test.step('14 and 15. built by the agent; the first try is refused, she learns why and tries once more', async () => {
      shop.refuse(true)
      await rosa.locator('[data-run-in-cloud="run"]').click()
      // the press makes the workspace, with the key that she entered in step 3, and she says once that she knows the repository
      await expect(runDialog(rosa).locator('[data-run-new-workspace]')).toBeVisible({ timeout: 30_000 })
      await runDialog(rosa).locator('[data-run-start]').click()
      await rosa.locator('[data-trust]').getByRole('button', { name: en('cloud.trust.trust') }).click({ timeout: 180_000 })
      await rosa.locator('[data-run-watch]').click({ timeout: 60_000 })
      const waits = rosa.locator('[data-run-tries-again="ai_failed"]')
      await expect(waits).toContainText(NOT_PAID, { timeout: 120_000 })
      await expect(waits.locator('[data-run-ai-settings]')).toHaveAttribute('href', `/o/${org.slug}/settings/ai`)
      await expect(rosa.locator('[data-run-stage="aiWaits"]')).toHaveText(en('specs.cloudRun.status.aiWaits'))
      await expect(rosa.locator('[data-run-now]')).toHaveCount(0)
      // her friend pays; she does not wait for the next try, and the same run goes on
      shop.refuse(false)
      await waits.locator('[data-run-try-now]').click()
      await expect(waits).toHaveCount(0, { timeout: 30_000 })
      await expect(rosa.locator('[data-run-now]')).toBeVisible()
    })

    await test.step('16. she sees it work, without reading code', async () => {
      await expect(rosa.locator('[data-run-did]')).toBeVisible({ timeout: 300_000 })
      // the video, or its pictures where the machine had no time to film
      await expect(rosa.locator('[data-run-film-video], [data-run-film-picture]').first()).toBeVisible({ timeout: 300_000 })
      await expect(rosa.locator('[data-run-done-when] [data-run-tried="holds"]')).toHaveCount(4)
      await expect.poll(async () => (await fakeGithub.pullRequests(repository)).map((p) => [p.state, p.title]), { timeout: 120_000 }).toEqual([['open', `${KEY}-1: ${TITLE}`]])
    })

    await test.step('17. it goes into the shop', async () => {
      await fakeGithub.mergePullRequest(repository, 1)
      await expect.poll(async () => (await client.call('specs.workItems.get', { params: { orgId: org.id, key: `${KEY}-1` } })).status, { timeout: 60_000 }).toBe('done')
      await rosa.locator('[data-run-item]').first().click()
      await expect(rosa.locator('[data-cloud-run]')).toBeVisible({ timeout: 30_000 })
    })

    await test.step('18. Cowork puts a button into the shop, where her customers can say when something is wrong', async () => {
      const address = await freeAddress()
      await menu(rosa, 'feedback').click()
      await rosa.locator(`main a[href$="/specs/${KEY}/feedback/connect"]`).first().click()
      await rosa.getByLabel('Where does your application run?').fill(new URL(address).host)
      await rosa.getByRole('button', { name: 'Add address' }).click()
      await rosa.locator('[data-connect-cowork]').click()
      await runDialog(rosa).locator('[data-run-start]').click({ timeout: 60_000 })
      await expect.poll(async () => (await fakeGithub.pullRequests(repository)).length, { timeout: 300_000 }).toBe(2)
      await fakeGithub.mergePullRequest(repository, 2)
      // her friend opens the shop, as Cowork built it
      live = { address, ...(await openTheShop(await fakeGithub.readFiles(repository, 'main'), address)) }
    })

    await test.step('19. what customers write, and what belongs together', async () => {
      for (const [text, name] of [[COMPLAINT, 'lena'], [COMPLAINT_TOO, 'jonas']] as const) {
        const customer = await browser.newContext()
        try {
          const page = await customer.newPage()
          await page.goto(live!.address)
          await page.getByRole('button', { name: 'Add walking socks' }).click()
          await expect(page.locator('#basket')).toHaveText('Walking socks: 1')
          await page.locator('nexgile-feedback button').click()
          const box = page.locator('[data-nexgile-window]')
          await box.locator('textarea').fill(text)
          await box.getByRole('textbox', { name: 'Email, if we may ask back' }).fill(`${name}-${org.slug}@shop.test`)
          await box.locator('#send').click()
          await expect(box.getByRole('status').filter({ hasText: 'Thank you. It arrived.' })).toBeVisible({ timeout: 15_000 })
        } finally {
          await customer.close()
        }
      }
      await menu(rosa, 'feedback').click()
      // from the message itself into a new theme, and the other one after it
      await rosa.getByText(COMPLAINT).first().click()
      await rosa.locator('[data-feedback-sort]').click()
      await rosa.getByLabel('Title of the new theme').fill(THEME)
      await rosa.locator('[data-desk-move-give]').click()
      await expect(rosa.locator('dialog[open]')).toHaveCount(0, { timeout: 20_000 })
      await menu(rosa, 'feedback').click()
      await rosa.getByText(COMPLAINT_TOO).first().click()
      await rosa.locator('[data-feedback-sort]').click()
      await rosa.locator('[data-desk-move-to]').selectOption({ label: `${THEME} (THM-1)` })
      await rosa.locator('[data-desk-move-give]').click()
      await expect(rosa.locator('dialog[open]')).toHaveCount(0, { timeout: 20_000 })
    })

    await test.step('20. it is decided to repair it, and Cowork does it', async () => {
      await menu(rosa, 'feedback').click()
      await rosa.locator('[data-desk-theme]').filter({ hasText: THEME }).first().click()
      await rosa.getByRole('button', { name: /Fix it now/ }).first().click()
      await runDialog(rosa).locator('[data-run-start]').click({ timeout: 30_000 })
      await expect.poll(async () => (await fakeGithub.pullRequests(repository)).length, { timeout: 300_000 }).toBe(3)
      await fakeGithub.mergePullRequest(repository, 3)
    })

    await test.step('21. the customers hear that it is repaired', async () => {
      await rosa.locator('[data-desk-mark-built]').click({ timeout: 60_000 })
      await rosa.locator('dialog[open] [data-desk-mark-give]').click()
      await expect(rosa.locator('[data-desk-message="words"]')).toHaveValue(/.+/, { timeout: 30_000 })
      await rosa.locator('[data-desk-send]').click()
      for (const name of ['lena', 'jonas']) {
        const mail = await waitForMail(`${name}-${org.slug}@shop.test`, /.+/, 60_000)
        expect((await mailMessage(mail.ID)).Text).not.toContain(name === 'lena' ? 'jonas' : 'lena')
      }
    })

    await test.step('one more file does not open: which one, and what it means', async () => {
      await menu(rosa, 'knowledge').click()
      const add = rosa.locator('[data-knowledge-add], main button[aria-haspopup="menu"]').first()
      await add.click()
      const chooser = rosa.waitForEvent('filechooser', { timeout: 15_000 })
      await rosa.getByRole('menuitem', { name: 'Add files', exact: true }).click()
      await (await chooser).setFiles({ name: PHOTO, mimeType: 'image/jpeg', buffer: DAMAGED })
      await rosa.getByRole('link', { name: PHOTO }).first().click({ timeout: 30_000 })
      await expect(rosa.locator('main')).toContainText(en('specs.knowledge.errors.failedImage'), { timeout: 60_000 })
      await expect(rosa.locator('main')).not.toContainText('view_knowledge_image')
    })
  } finally {
    await phone?.close()
    await live?.close()
    await deleteWorkspaces(org)
  }
})

test('steps 7 and 11 with the keyboard alone: a word put right, each change decided, and the text approved', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { specId, path } = await threeChanges(team, await scriptedModel(() => undefined, { reply: 'OK.' }))
  const rosa = team.owner.page
  await rosa.setViewportSize({ width: 1440, height: 900 })
  const text = rosa.locator('[data-spec-editor-content]')
  await openShown(rosa, team, path, reviewDock(rosa))
  await tabTo(rosa, text)

  // the wrong word is the last but one of the page
  await rosa.keyboard.press('Control+End')
  await rosa.keyboard.press('Control+ArrowLeft')
  await rosa.keyboard.press('Control+Shift+ArrowLeft')
  await expect.poll(() => rosa.evaluate(() => getSelection()?.toString().trim())).toBe('newer')
  await rosa.keyboard.type('higher ', { delay: 20 })
  await expect(text).toContainText(RIGHT)

  // the caret stands in that change, which the bar shows: it is decided from there, and then the others
  await expect(reviewDock(rosa)).toContainText('3 of 3 changes')
  for (const left of [2, 1]) {
    await rosa.keyboard.press('Alt+Enter')
    await expect(reviewDock(rosa)).toContainText(`of ${left} change`, { timeout: 10_000 })
    await rosa.keyboard.press('Alt+BracketLeft')
  }
  await rosa.keyboard.press('Alt+Enter')
  await expect(reviewDock(rosa)).toContainText('All changes are decided', { timeout: 10_000 })
  await tabTo(rosa, reviewDock(rosa).locator('[data-dock-approve]'))
  await rosa.keyboard.press('Enter')
  await tabTo(rosa, rosa.locator('dialog[open] [data-approve-confirm]'))
  await rosa.keyboard.press('Enter')
  await expect(rosa.locator('dialog[open]')).toHaveCount(0, { timeout: 20_000 })
  await isAgreed(team, specId, rosa)
})

test('steps 7 and 11 with a finger on a phone: a word put right, all of it accepted, and the text approved', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { specId, path } = await threeChanges(team, await scriptedModel(() => undefined, { reply: 'OK.' }))
  const phone = await browser.newContext({ storageState: await team.owner.page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: new URL(team.owner.page.url()).origin })
  try {
    const rosa = await phone.newPage()
    await openShown(rosa, team, path, reviewDock(rosa))
    const line = rosa.locator('[data-spec-editor-content]').getByText(WRONG).first()
    await line.scrollIntoViewIfNeeded()
    // a tap at the end of the word puts the caret there, and the keys of the phone do the rest
    const word = await placeOf(line, 'newer')
    await rosa.touchscreen.tap(word.x + word.width - 1, word.y + word.height / 2)
    for (let n = 0; n < 'newer'.length; n++) await rosa.keyboard.press('Backspace')
    await rosa.keyboard.type('higher', { delay: 20 })
    await expect(rosa.locator('[data-spec-editor-content]')).toContainText(RIGHT)

    await reviewDock(rosa).locator('[data-dock-accept-all]').tap()
    await expect(reviewDock(rosa)).toContainText('All changes are decided', { timeout: 10_000 })
    // Approve stands where the finger has just been: within 300 ms the browser takes a second tap there for a double tap, and sends no click
    const confirm = rosa.locator('dialog[open] [data-approve-confirm]')
    await expect(async () => {
      if (await confirm.isHidden()) await reviewDock(rosa).locator('[data-dock-approve]').tap({ timeout: 2_000 })
      await expect(confirm).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 20_000 })
    await confirm.tap()
    await expect(rosa.locator('dialog[open]')).toHaveCount(0, { timeout: 20_000 })
    await isAgreed(team, specId, rosa)
  } finally {
    await phone.close()
  }
})
