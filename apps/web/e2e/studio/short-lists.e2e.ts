/**
 * Long lists in a short form (STP-4, docs/agents/short-lists.md) in Studio, on the local stack: how an agent gets its lists, set in the form, in the text and
 * through Git, the comparison of two versions, an organisation without the switch, and what a try says of the lists that a model got. What a Runtime does with
 * it is tested in apps/agent-runtime/src/__tests__/short-lists.integration.ts, and the page of a run in apps/agent-console/e2e/sent-lists.e2e.ts.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { ByHand } from './support/by-hand.ts'
import { bar, codePath, cursorBehind, filesOf, saved, text } from './support/code.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'
import { READ_LETTER, stepOf, triesPath, TryRuntime } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'flw', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'flw', false)
  await leaveStudio(page, org)
})

const PLANNER = 'agents/payment-planner.yaml'
/** A push has a minute; two on a machine with other tests beside it. */
const A_WHILE = { timeout: 60_000 }
const LISTS = /^lists:\n(?: {2}.*\n)+/m
/** The example without the field, and with a comment that has to stay. */
const plain = example('open-invoices').map((file) => (file.path === PLANNER ? { ...file, content: file.content.replace(LISTS, '# one read is enough\n') } : file))
const inBytes = (files: typeof plain) => new Map(files.map(({ path, content }) => [path, new TextEncoder().encode(content)]))
const form = (page: Page) => page.locator('[data-thing="agents/payment-planner"]')
const at = (page: Page, place: string) => form(page).locator(`[data-field="lists.${place}"]`)

/** In both themes, on phones and at 200 %. */
async function fits(page: Page, place: Locator): Promise<void> {
  const size = page.viewportSize()!
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  for (const width of [640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await place.scrollIntoViewIfNeeded()
    await expectNoSidewaysScroll(page, `at ${width} pixels`)
  }
  await page.setViewportSize(size)
}

test('how an agent gets its lists goes through the form, the text, Git and back, and the comparison says it', async ({ page, org, fakeGithub }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Open invoices', plain)
  const now = async () => (await filesOf(page, org, project)).files.get(PLANNER)!
  const change = (field: string) => page.locator(`[data-change="${field}"]`)

  // The form
  await page.goto(projectPath(org, project))
  await new ByHand(page, inBytes(plain)).open('agents', 'payment-planner')
  await form(page).locator('[data-more-field="lists"]').click()
  await form(page).locator('[data-field="lists"] [data-more-field="as"]').click()
  await expect(form(page).locator('[data-field="lists"]')).toContainText('How long lists stand in what it reads and writes')
  await expect(at(page, 'as').locator('select option')).toContainText(['JSON', 'Short table', 'By itself'])
  await at(page, 'as').locator('select').selectOption({ label: 'By itself' })
  await form(page).locator('[data-field="lists"] [data-more-field="answer"]').click()
  await at(page, 'answer').locator('select').selectOption({ label: 'Short table' })
  await fits(page, at(page, 'as'))
  await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
  const inForm = await now()
  expect(inForm).toMatch(/lists:\s*(?:\{ as: itself, answer: table \}|\n {2}as: itself\n {2}answer: table\n)/)
  expect(inForm, 'the comment beside it stays').toContain('# one read is enough\n')

  // The text
  const second = (await filesOf(page, org, project)).version
  await page.goto(codePath(org, project, PLANNER))
  await expect(text(page, PLANNER)).toContainText('id: payment-planner')
  await cursorBehind(page, PLANNER, 'title: Says')
  await page.keyboard.type(' today')
  await bar(page).getByRole('button').first().click()
  await saved(page, second + 1)
  // the editor draws only the lines that somebody sees, and the field stands at the end
  await text(page, PLANNER).press('ControlOrMeta+End')
  await expect(text(page, PLANNER)).toContainText('answer: table')

  // Git, beside the folder that Studio wrote
  const { repositories: [repository] } = await fakeGithub.installApp(org)
  const folder = 'agents/invoices'
  await platformClient(page.request).call('studio.git.connect', { params: { orgId: org.id, projectId: project.id }, body: { repositoryId: repository!.id, folder } })
  await expect.poll(async () => (await fakeGithub.readFiles(repository!.fullName, 'main'))[`${folder}/${PLANNER}`], A_WHILE).toBe(await now())
  const pushed = (await now()).replace('answer: table', 'answer: itself')
  expect(pushed).not.toBe(await now())
  await fakeGithub.pushCommit(repository!.fullName, { [`${folder}/${PLANNER}`]: pushed }, 'Let the model choose')
  await fakeGithub.sendWebhook('push', undefined, { repo: repository!.fullName })
  await expect.poll(async () => await now(), A_WHILE).toBe(pushed)

  // The comparison says it as a whole, and as one place when only that has changed
  const { version } = await filesOf(page, org, project)
  const compare = (from: number, to: number) => page.goto(`${projectPath(org, project)}/versions?${new URLSearchParams({ from: String(from), to: String(to) })}`)
  await compare(1, version)
  await expect(change('agent.lists.added')).toContainText('Long lists in what the agent reads and writes now have this form: by itself everywhere and by itself in its own answer. Before, all of them were JSON.')
  await compare(second + 1, version)
  await expect(change('agent.lists.answer.changed')).toContainText('Long lists in the answer of the agent now have this form: by itself. Before: short table.')
  await fits(page, change('agent.lists.answer.changed'))
  await page.goto(projectPath(org, project))
  await new ByHand(page, inBytes(plain)).open('agents', 'payment-planner')
  await expect(at(page, 'answer').locator('select')).toHaveValue('itself')
})

test('without the switch nobody is offered it, and what a package has already stays and can be changed', async ({ page, org }) => {
  await setGaps(page.request, org, 'flw', false)
  const project = await makeProject(page.request, org, 'Open invoices', plain)
  await page.goto(projectPath(org, project))
  await new ByHand(page, inBytes(plain)).open('agents', 'payment-planner')
  await expect(form(page).locator('[data-field="tools"]')).toBeVisible()
  await expect(form(page).locator('[data-more-field="lists"], [data-field="lists"]')).toHaveCount(0)

  const has = example('open-invoices')
  const other = await makeProject(page.request, org, 'Open invoices with lists', has)
  await page.goto(projectPath(org, other))
  await new ByHand(page, inBytes(has)).open('agents', 'payment-planner')
  await at(page, 'answer').locator('select').selectOption({ label: 'JSON' })
  await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
  await expect.poll(async () => (await filesOf(page, org, other)).files.get(PLANNER)).toContain('\n  answer: json\n')
})

test('a try says in which form the model got a list, what that saved, and that the answer was read back', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  await page.goto(triesPath(org, project))
  await page.locator('[data-input-field="invoiceId"]').fill('INV-7')
  await page.locator('[data-input-field="letter"]').fill('The lamp arrived broken.')
  await page.locator('[data-start-try]').click()
  const [order] = await runtime.take()
  await runtime.tell(order!.id, { steps: [{ ...READ_LETTER, lists: {
    sent: [{ source: 'read get-invoice', setting: 'itself', form: 'table', rows: 214, tokens: 6_166, asJson: 11_140 }, { source: 'input', setting: 'itself', form: 'json', rows: 4, tokens: 90, asJson: 90 }],
    saved: { calls: 2, tokens: 9_948, usd: '0.0298' }, answers: [{ rows: 0, isRead: false }, { rows: 43, isRead: true }],
  } }] })
  const step = stepOf(page, 'read-letter')
  await step.getByRole('button').first().click()
  const lines = step.locator('[data-step-lists] li')
  await expect(lines).toHaveText([
    /^214 rows of “.+” went to the model as a short table: about 6,166 tokens instead of 11,140, 45% less\.$/,
    '4 rows of “what the step got” went to the model as JSON: about 90 tokens. With ten rows or fewer, a list stays JSON.',
    'The short form saved about 9,948 tokens and $0.0298 in 2 calls of a model.',
    '1 answer in the short form had a mistake, and the model was asked again.',
    'The answer came in the short form too: 43 rows, read back and checked like JSON.',
  ])
  await fits(page, lines.first())
})
