/**
 * MCH-1: a thread with a machine of its own, in a real workspace container: the thread's pane says what the machine has and uses, that it is ready, and
 * what becomes of it; **Keep it** and back; the page of the usage has it; when it is deleted nothing of it is left on the page or in Docker. With the
 * switch `cloud.thread_machines` off nothing of this is drawn and nothing is asked.
 *
 * Needs runner containers (`NEXGILE_DEV_RUNNERS=provider`, support/runners.ts) and their image of today (`bun run runner:image`).
 */
import { execFileSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { autoModeVerdict, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, gate, personSaid, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const FLAG = 'cloud.thread_machines'
const TITLE = 'Voucher makes the total 0.00'

const docker = (...args: string[]): string => execFileSync('docker', args, { encoding: 'utf8' }).trim()
/** What is there in Docker of this machine: containers, volumes, networks and layers, by its id in their names. */
const left = (id: string): string[] => [docker('ps', '-a', '--format', '{{.Names}}'), docker('volume', 'ls', '-q'), docker('network', 'ls', '--format', '{{.Name}}')].join('\n').split('\n').filter((name) => name.includes(id))

test.describe('a thread with a machine of its own', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank').catch(() => {})
    await setFlag(FLAG, '--remove-allow-org', org.slug)
    await deleteWorkspaces(org)
  })

  async function threadThatWorks(page: Page, org: TestOrg, deps: Pick<Parameters<typeof createReadyWorkspace>[2], 'fakeGithub'>, scriptedModel: (respond: (body: unknown) => never) => Promise<never>) {
    const held = gate()
    let started = false
    const model = await scriptedModel((async (body: unknown) => {
      const who = askedBy(body as never)
      if (who === 'reviewer') return { content: autoModeVerdict('allow') }
      if (who === 'coordinator') {
        if (started || !personSaid(body as never).includes('voucher')) return { content: 'NO_REPLY' }
        started = true
        return { toolCalls: [{ name: offeredToolName(body as never, /start_thread$/)!, arguments: { title: TITLE, task: 'Find out why a voucher makes the total 0.00.' } }] }
      }
      if (who !== 'thread') return undefined
      await held.promise
      return { content: 'Found it.' }
    }) as never)
    const { workspace, route } = await createReadyWorkspace(page, org, { ...deps, model })
    await startThreadsWithoutAsking(page, route)
    const input = page.getByTestId('project-chat-input')
    await input.fill('The voucher makes the total 0.00.')
    await input.press('Enter')
    await expect(cardState(page, TITLE)).toHaveAttribute('data-thread-state', 'working', { timeout: 120_000 })
    await threadCard(page, TITLE).getByText(TITLE, { exact: true }).first().click()
    const pane = page.getByTestId('thread-pane')
    await expect(pane).toBeVisible()
    const threadId = (await pane.getAttribute('data-thread-id'))!
    return { workspace, pane, threadId, finish: held.open }
  }

  test('its card, Keep it, the page of the usage, and nothing left afterwards @slow', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(480_000)
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    const { workspace, pane, threadId, finish } = await threadThatWorks(page, org, { fakeGithub }, scriptedModel as never)
    const params = { orgId: org.id, workspaceId: workspace.id }
    const card = pane.locator('[data-thread-machine]')
    await expect(card).toHaveCount(0)

    const { machine } = await asOwner(org, (client) => client.call('threadMachines.start', { params, body: { threadId } }))
    await expect(card).toHaveAttribute('data-thread-machine', 'running', { timeout: 120_000 })
    await expect(card.getByRole('heading', { name: en('cloud.threadMachine.title') })).toBeVisible()
    await expect(card.locator('[data-thread-machine-size]')).toHaveText(/^\d+ processors?, [\d.]+ GB, \d+ GB$/)
    for (const of of ['cpu', 'memory', 'disk']) await expect(card.locator(`[data-thread-machine-meter="${of}"]`).getByRole('meter')).toHaveAttribute('aria-valuenow', /^\d+$/)
    await expect(card.locator('[data-thread-machine-facts]')).toHaveText(/^Ready in \d+s, with the files and packages of the workspace/)
    await expectNoSeriousViolations(page)
    if (process.env.NEXGILE_E2E_PICTURES) await page.screenshot({ path: `${process.env.NEXGILE_E2E_PICTURES}/thread-machine.png` })

    const end = pane.locator('[data-thread-machine-end]')
    await expect(end).toContainText(en('cloud.threadMachine.end.usual_other').replace('{{count}}', '6'))
    await end.getByRole('button', { name: en('cloud.threadMachine.end.keep'), exact: true }).click()
    await expect(end).toContainText(en('cloud.threadMachine.end.kept_other').replace('{{count}}', '30'))
    await end.getByRole('button', { name: en('cloud.threadMachine.end.dontKeep') }).click()
    await expect(end.getByRole('button', { name: en('cloud.threadMachine.end.keep'), exact: true })).toBeVisible()
    expect(left(machine.id).length).toBeGreaterThan(0)

    // What it used is on the page of the usage
    const usage = await page.context().newPage()
    await usage.goto(`/o/${org.slug}/settings/usage`)
    const used = usage.locator(`[data-usage-thread="${machine.id}"]`)
    await expect(used).toContainText(workspace.name, { timeout: 30_000 })
    await expect(usage.locator('[data-usage-threads-total]')).toBeVisible()
    await expectNoSeriousViolations(usage)
    if (process.env.NEXGILE_E2E_PICTURES) await usage.locator('[data-usage-threads]').screenshot({ path: `${process.env.NEXGILE_E2E_PICTURES}/usage-threads.png` })
    await usage.close()

    // The thread is over: the page says when it goes, and Delete now takes it at once
    finish()
    await asOwner(org, (client) => client.call('threadMachines.end', { params: { ...params, machineId: machine.id }, body: { now: false } }))
    await end.getByRole('button', { name: en('cloud.threadMachine.end.now') }).click({ timeout: 40_000 })
    await expect(card).toHaveCount(0, { timeout: 120_000 })
    await expect.poll(() => left(machine.id), { timeout: 60_000 }).toEqual([])
  })

  test('with the switch off the pane is as before, and nothing is asked', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(300_000)
    const asked: string[] = []
    page.on('request', (request) => { if (request.url().includes('/thread-machines')) asked.push(request.url()) })
    const { pane, finish } = await threadThatWorks(page, org, { fakeGithub }, scriptedModel as never)
    await expect(pane.getByTestId('thread-chat')).toBeVisible()
    await expect(pane.locator('[data-thread-machine], [data-thread-machine-end]')).toHaveCount(0)
    expect(asked).toEqual([])
    finish()
  })
})
