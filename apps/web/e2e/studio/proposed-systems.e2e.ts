/**
 * What the assistant proposes when a sentence needs a system that is not there (CNX-12, docs/agents/assistant.md) on the local stack, with the
 * switch `studio.gaps.cnx`:
 *
 * - In the chat: the assistant looks in the ready connections, shows a card, and "Use it" makes it hand in the action. A test plays the
 *   model, and what it does goes through the real tools, so this one needs `NEXGILE_DEV_RUNNERS=provider`.
 * - On the page "Take in a service": the same card. "Use it" opens the form of the ready connection, a service of their own the field for its
 *   file, and what the project has already is only looked at. The card is made up there, so nobody waits for a runner.
 * - Addresses that name nothing, somebody who only looks, an answer that never comes, the switch off, both themes, 320 px.
 */
import type { Page } from '@playwright/test'
import type { StudioAssistant, StudioNeed } from '@nexgile/platform-client'
import { join } from 'node:path'
import { toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { assistant, propose, type AssistantStep } from './support/assistant.ts'
import { shareModel } from './support/model.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { filesOf } from './support/releases.ts'
import { closeServices, expectService, openServices } from './support/service.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org, consoleGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  consoleGuard.allow('net::ERR_NETWORK_CHANGED')
  await openStudio(page.request, org)
  await openServices(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await leaveStudio(page, org)
  await closeServices(page.request, org)
})

/** Where the pictures of the pages go, for whoever wants to look at them: `READY_PICTURES=<folder>`. */
const PICTURES = process.env.READY_PICTURES
const picture = async (page: Page, name: string) => { if (PICTURES) await page.screenshot({ path: join(PICTURES, `${name}.png`) }) }

const servicePath = (org: StudioOrg, { id }: { id: string }) => `/o/${org.slug}/studio/projects/${id}/map?page=service`
const proposal = (page: Page, name: string) => page.locator(`[data-proposal="${name}"]`)
const MAKE = 'todoist/action/make-task'
const NEEDS: StudioNeed[] = [
  { sentence: 'tell the customer that the money comes', fits: [{ kind: 'ready', app: 'todoist', does: 'action', id: 'make-task', name: 'Todoist', title: 'Make a task' }, { kind: 'entry', entry: 'action/book-refund', title: 'Book a refund' }] },
  { sentence: 'when somebody ticks it off', fits: [{ kind: 'ready', app: 'todoist', does: 'start', id: 'task-finished', name: 'Todoist', title: 'A task was finished' }] },
  { sentence: 'ring the bell in the shop', fits: [] },
]
/** The page as it is after an answer with this card. */
async function showsCard(page: Page, needs: StudioNeed[] | null): Promise<void> {
  await page.route(/\/studio\/projects\/[^/]+\/assistant$/, async (route) => {
    const answer = await route.fetch()
    const body = (await answer.json()) as StudioAssistant
    await route.fulfill({ response: answer, json: { ...body, proposed: needs && { chatId: '01a2a000-0000-7000-8000-000000000100', needs } } })
  })
}

test('in the chat the assistant proposes what fits, says when it knows nothing, and "Use it" brings the action as a draft', async ({ page, org, scriptedModel }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(300_000)
  const steps: Record<string, AssistantStep[]> = {
    'ring the bell': [
      { call: { name: 'read_ready_connections', arguments: { find: 'make a task' } } },
      { call: { name: 'read_ready_connections', arguments: { find: 'Zylinderkopfdichtung' } } },
      { call: { name: 'propose_systems', arguments: { needs: [{ sentence: 'write it on the list of the shop', fits: ['todoist/make-task', 'action/book-refund'] }, { sentence: 'ring the bell', fits: [] }] } } },
      { content: 'Two things need a system that is not there yet.' },
    ],
    'Use “Todoist': [
      { call: { name: 'read_ready_connections', arguments: { entries: ['todoist/make-task'] } } },
      (read) => {
        const [, path, content] = /^(\S+), as it would be\n```\n([\s\S]*?)```$/m.exec(read.at(-1)!)!
        return propose('It writes a task.', [{ path: path!, content: content! }])
      },
      { content: 'The task is a draft now. Its limit and its approval are open.' },
    ],
  }
  const model = await scriptedModel(assistant(steps))
  await shareModel(page.request, org, model)
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(`/o/${org.slug}/studio/projects/${project.id}/assistant`)
  await page.locator('[data-assistant-text]').fill('After each refund write it on the list of the shop, and ring the bell.')
  await page.locator('[data-assistant-send]').click()

  await expect(page.locator('[data-assistant-message="assistant"]')).toContainText('Two things need a system', { timeout: 180_000 })
  const said = toolResultTexts(model.requests.at(-1)!.body)
  expect(said[1]).toContain('Nothing in the ready connections does this.')
  expect(said[2]).toContain('The person sees a card under your answer, with 2 proposals for 2 sentences of theirs.')
  const card = page.locator('[data-proposals="2"]')
  await expect(card).toBeVisible()
  await expect(card).toContainText('You wrote “ring the bell”. Neither the ready connections nor your business map can do this.')
  await expect(proposal(page, MAKE)).toHaveAttribute('data-standing', 'notConnected')
  await expect(proposal(page, 'action/book-refund')).toHaveAttribute('data-standing', 'inMap')
  await expect(proposal(page, 'own').getByRole('link')).toHaveAttribute('href', servicePath(org, project))
  await picture(page, 'proposed-chat')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await page.setViewportSize({ width: 320, height: 640 })
  await expectNoSidewaysScroll(page, 'the card in the chat')
  await proposal(page, MAKE).scrollIntoViewIfNeeded()
  await picture(page, 'proposed-chat-phone')
  await page.setViewportSize({ width: 1280, height: 800 })

  // The page for services has the same card, also in another window
  await page.goto(servicePath(org, project))
  await expect(page.locator('[data-proposals="2"]')).toContainText('write it on the list of the shop')
  await page.goBack()

  await proposal(page, MAKE).locator('[data-proposal-use]').click()
  await expect(page.locator('[data-assistant-message="person"]').last()).toContainText('Use “Todoist: Make a task” for “write it on the list of the shop”.')
  await expect(page.locator('[data-assistant-message="assistant"]').last()).toContainText('The task is a draft now.', { timeout: 120_000 })
  await expect(proposal(page, MAKE).locator('[data-proposal-chosen]')).toBeVisible()
  await expect(page.locator('[data-assistant-draft]')).toBeVisible()
  await page.locator('[data-draft-take="1"]').click()
  await expect(page.locator('[data-assistant-saved="2"]')).toBeVisible()
  expect((await filesOf(page.request, org, project)).files.map(({ path }) => path)).toContain('ontology/actions/make-task.yaml')
})

test.describe('beside "Take in a service"', () => {
  test('"Use it" opens the form of what was proposed, and afterwards the card says that the project has it', async ({ page, org }) => {
    const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
    await showsCard(page, NEEDS)
    await page.goto(servicePath(org, project))
    await expectService(page)
    await expect(page.locator('[data-proposals="3"]')).toContainText('You wrote “tell the customer that the money comes”. No step of this project does this yet. These fit:')
    await expect(page.locator('[data-proposal-need="0"]')).toContainText('ring the bell in the shop')
    await expect(proposal(page, MAKE)).toContainText('Not connected in this project yet')
    await picture(page, 'proposed-page')

    await proposal(page, MAKE).getByRole('link', { name: 'Use it: Todoist: Make a task' }).click()
    await expect(page.locator('[data-ready-title]')).toHaveValue('Make a task')
    // the address does not open it a second time
    await expect(page).not.toHaveURL(/ready=/)
    await picture(page, 'proposed-form')
    await page.locator('[data-ready-add]').click()
    await expect(page.locator('[data-thing="actions/make-a-task"]')).toBeVisible()
    await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')

    await page.goto(servicePath(org, project))
    await expect(proposal(page, MAKE)).toHaveAttribute('data-standing', 'there')
    await expect(proposal(page, 'todoist/start/task-finished')).toHaveAttribute('data-standing', 'connected')
    await proposal(page, MAKE).getByRole('link', { name: 'Look at it: Todoist: Make a task' }).click()
    await expect(page.locator('[data-thing="actions/make-a-task"]')).toBeVisible()

    // The start goes into the workflow on the page
    await page.goto(servicePath(org, project))
    await proposal(page, 'todoist/start/task-finished').locator('[data-proposal-use]').click()
    await page.locator('[data-ready-add]').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
    await page.goto(servicePath(org, project))
    await expect(proposal(page, 'todoist/start/task-finished')).toHaveAttribute('data-standing', 'there')
    // and an entry of the map is looked at in the map
    await proposal(page, 'action/book-refund').getByRole('link').click()
    await expect(page).toHaveURL(/entry=action/)
  })

  test('a service of their own puts the keyboard into the field for it, and all ready connections are one press away', async ({ page, org }) => {
    const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
    await showsCard(page, NEEDS)
    await page.goto(servicePath(org, project))
    await page.locator('[data-proposal-own]').click()
    await expect(page.locator('[data-service-from] input[type="radio"]:checked')).toBeFocused()
    await page.locator('[data-proposal-all]').click()
    await expect(page.locator('[data-ready-find]')).toBeFocused()
    await expect(page.locator('button[data-ready="todoist"]')).toBeVisible()
    await page.keyboard.press('Escape')
    // nothing opens it again: not a new visit of the address that is there now, and not the way back
    await page.reload()
    await expect(page.locator('[data-parts-open]')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('without a proposal it leads to the ready connections, and when nobody can be asked the page works all the same', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/Failed to load resource/)
    const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
    await page.goto(servicePath(org, project))
    await expect(page.locator('[data-proposals="0"]')).toContainText(en('studio.proposals.ready.title'))
    await page.route(/\/studio\/projects\/[^/]+\/assistant$/, (route) => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Not now', requestId: 'made-up' } } }))
    await page.reload()
    await expectService(page)
    await expect(page.locator('[data-proposals="0"] [data-proposal-all]')).toBeVisible()
  })

  test('no serious finding in either theme, and nothing to scroll sideways on a small phone, with the longest words', async ({ page, org }) => {
    const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
    const long = 'Donaudampfschifffahrtsgesellschaftskapitän'.repeat(7).slice(0, 300)
    await showsCard(page, [...NEEDS, { sentence: long, fits: [{ kind: 'entry', entry: `action/${'x'.repeat(60)}`, title: long }] }, { sentence: 'أخبر العميل <script>', fits: [{ kind: 'ready', app: 'gone', does: 'action', id: 'gone', name: 'Post office', title: 'Send' }] }])
    await page.goto(servicePath(org, project))
    await expect(proposal(page, 'gone/action/gone')).toContainText(en('studio.proposals.is.gone'))
    await expect(proposal(page, 'gone/action/gone').locator('a, button')).toHaveCount(0)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 700 })
      await expectNoSidewaysScroll(page, `the card at ${width} px`)
      await proposal(page, MAKE).scrollIntoViewIfNeeded()
      await picture(page, `proposed-page-${width}`)
    }
  })
})

test('an address that names nothing opens the list, a viewer gets no form, and with the switch off there is no trace', async ({ page, org, addMember }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const at = (ready: string) => `${projectPath(org, project)}?${new URLSearchParams({ ready })}`
  for (const name of ['all', 'todoist/action/no-such', '../../etc', '<b>', 'constructor/action/name']) {
    await page.goto(at(name))
    await expect(page.locator('[data-ready-find]'), name).toBeFocused()
    await expect(page).not.toHaveURL(/ready=/)
  }
  // What a start starts has to be there
  const empty = await makeProject(page.request, org, 'Nothing yet', [])
  await page.goto(`${projectPath(org, empty)}?ready=todoist/start/task-finished`)
  await expect(page.locator('[data-ready-find]')).toBeFocused()

  await signInAs(page, 'viewer@acme.test', at(MAKE), { fresh: true })
  await expect(page.locator('[data-step]').first()).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await signInAs(page, org.owner.email, projectPath(org, project), { fresh: true })
  await closeServices(page.request, org)
  await page.goto(at(MAKE))
  await expect(page.locator('[data-parts-open]')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goto(servicePath(org, project))
  await expect(page.locator('[data-proposals]')).toHaveCount(0)
})
