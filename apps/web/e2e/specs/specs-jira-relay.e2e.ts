/**
 * A Jira Data Center that only a relay in the company's network reaches, on the local stack. The relay is the real program (`apps/relay`),
 * started here beside the browser (`support/company-plant.ts`); the Jira is the made-up one of its database tests (`company-jira.ts`).
 *
 * - An Admin asks how the Jira is reached: without a relay the form says where one comes from, and the Jira shows by itself once the
 *   relay names it. It is connected without an address and without a token, and only the projects of the relay's file can be chosen.
 * - Its tickets are copied, and a change of a work item gets to it: Start asks for no token. The relay's tokens are on no page.
 * - The relay's card names the Jira and as what it is connected; removing the relay says that the Jira stops.
 * - By keyboard alone at 320 px, and nothing is cut off.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { gotoReady } from '../support/load.ts'
import { en } from '../support/session-checks.ts'
import { Plant, turnRelaysOn, type Started } from './support/company-plant.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

interface JiraStarted extends Started {
  tickets: [string, string]
}
type Ask = { do: 'see'; key: string } | { do: 'comment'; key: string; text: string } | { do: 'seen' }

const c = (key: string, values?: Record<string, string | number>) => en(`web.settings.connections.${key}`, values)
const j = (key: string, values?: Record<string, string | number>) => c(`jira.${key}`, values)
const w = (key: string, values?: Record<string, string | number>) => en(`specs.trackers.${key}`, { tracker: 'Jira', ...values })

/** The company's network: its Jira, with an account that reads and one that may write. */
const plantOf = () =>
  new Plant<JiraStarted, Ask>({
    system: 'company-jira.ts',
    tokens: ['read', 'write'],
    named: ({ tag, at }) => ({ jira: [{ ref: 'jira', name: `Jira ${tag}`, address: at.address, token: { file: 'read' }, writeToken: { file: 'write' }, projects: [{ key: 'SHOP', write: true }] }] }),
  })

const connect = (page: Page) => page.locator('dialog[data-settings-dialog="connect"]')
const field = (page: Page, name: string) => connect(page).locator(`[data-connection-field="${name}"]`)
const card = (page: Page, name: string) => page.locator('[data-connection]').filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) })
const choice = (page: Page, name: string) => connect(page).locator(`[data-relay-server="${name}"]`)
const show = (page: Page, team: SpecsTeam) => gotoReady(page, `/o/${team.orgSlug}/settings/connections`, () => expect(page.locator('[data-connection-action="connect"]')).toBeEnabled())
const picture = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const pictureOfDialog = (page: Page, name: string) => page.locator('dialog[open]').screenshot({ path: test.info().outputPath(`${name}.png`) })

test('an Admin connects a Jira that only the relay reaches; its tickets are copied, and a change of a work item gets there', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  // the project that is refused
  consoleGuard.allow(/status of 400/)
  const plant = plantOf()
  try {
    await plant.open()
    const team = await specsTeam(browser, [])
    const { id: projectId } = await createProject(team, { name: 'Shop', key: 'SHP' })
    const [share, total] = plant.at.tickets

    await test.step('while relays are off, the form asks for an address and a token as before', async () => {
      await show(page, team)
      await page.locator('[data-connection-action="connect"]').click()
      await connect(page).locator('[data-choice="kind:jira_datacenter"]').check()
      await expect(field(page, 'address')).toBeVisible()
      await expect(connect(page).locator('[data-choice^="reach:"]')).toHaveCount(0)
      await page.keyboard.press('Escape')
    })

    await test.step('how it is reached: no relay yet, then one that names no Jira, and the Jira by itself once it does', async () => {
      await turnRelaysOn(team)
      await show(page, team)
      await page.locator('[data-connection-action="connect"]').click()
      await connect(page).locator('[data-choice="kind:jira_datacenter"]').check()
      await expect(connect(page).locator('[data-choice="reach:internet"]')).toBeChecked()
      await connect(page).locator('[data-choice="reach:relay"]').check()
      await expect(connect(page).locator('[data-relay-servers="no-relay"]')).toHaveText(j('relay.noRelay'))
      for (const name of ['address', 'token', 'ends']) await expect(field(page, name)).toHaveCount(0)
      await expect(page.locator('[data-connection-guide]')).toHaveAttribute('href', '/guides/connect-relay#a-jira-in-your-network')
      await expectNoSeriousViolations(page)
      plant.write(false)
      await plant.pair(team, 'Plant network')
      await expect(connect(page).locator('[data-relay-servers="no-server"]')).toHaveText(j('relay.noServer'), { timeout: 45_000 })
      plant.write(true)
      expect(await plant.run('check'), plant.said).toBe(0)
      expect(plant.said).toContain(`Jira jira (Jira ${plant.tag}): 1 project, tickets can be changed in 1 of them.`)
      void plant.run('run')
      await expect(choice(page, `Jira ${plant.tag}`)).toContainText(j('relay.serverIs', { address: plant.at.address, relay: 'Plant network' }), { timeout: 45_000 })
    })

    await test.step('the only Jira is chosen already; a project that the file does not list is refused; then it is connected', async () => {
      await expect(choice(page, `Jira ${plant.tag}`).getByRole('radio')).toBeChecked()
      await field(page, 'name').fill('Tickets of the plant')
      await expectNoSeriousViolations(page)
      await field(page, 'places').fill('HR')
      await pictureOfDialog(page, 'jira-relay-connect')
      await connect(page).locator('[data-connection-save]').click()
      await expect(connect(page).getByText(j('relay.closed'), { exact: true })).toBeVisible()
      await field(page, 'places').fill('')
      await connect(page).locator('[data-connection-save]').click()
      await expect(connect(page)).toHaveCount(0)
      const its = card(page, 'Tickets of the plant')
      await expect(its).toHaveAttribute('data-connection-state', 'ok')
      await expect(its.locator('[data-connection-address]')).toHaveText(plant.at.address)
      await expect(its.locator('[data-connection-through]')).toHaveText('Plant network')
      await expect(its.locator('[data-connection-action="credential"]')).toHaveCount(0)
      // the relay's own card names it too
      await expect(card(page, 'Plant network').locator('[data-relay-jira="jira"]')).toContainText(j('relay.connectedAs', { name: 'Tickets of the plant' }))
      await expectNoSeriousViolations(page)
      await picture(page, 'jira-relay-connections')
    })

    await test.step('only the project of the relay\'s file can be chosen, and its tickets come', async () => {
      await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHP')}/settings/tickets`, page.locator('[data-tracker-add]'))
      await page.locator('[data-tracker-add]').click()
      const add = page.locator('dialog[data-settings-dialog="add-trackers"]')
      await expect(add.locator('[data-tracker-choice="SHOP"]')).toBeVisible()
      await expect(add.locator('[data-tracker-choice]')).toHaveCount(1)
      await add.locator('[data-tracker-choice="SHOP"]').getByRole('button').click()
      await add.getByRole('button', { name: w('add.done') }).click()
      await expect(page.locator('[data-tracker-key="SHOP"]')).toHaveAttribute('data-tracker-phase', 'ready', { timeout: 45_000 })
    })

    const { trackers } = await clientOf(team).call('specs.trackers.list', { params: { orgId: team.orgId, projectId } })
    const trackerId = trackers[0]!.id
    const { key: itemKey } = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId }, body: { title: 'My words for a basket', status: 'ready' } }, { idempotencyKey: randomUUID() })
    await clientOf(team).call('specs.workItems.addLink', { params: { orgId: team.orgId, key: itemKey }, body: { kind: 'external', url: `${plant.at.address}/browse/${share}`, title: share } })

    await test.step('Start asks for no token, and the title gets to the ticket', async () => {
      await clientOf(team).call('specs.trackerSync.update', { params: { orgId: team.orgId, trackerId }, body: { on: true, owners: { title: 'nexgile' } } })
      await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHP')}/settings/tickets?sync=${trackerId}`, page.locator('[data-sync-sending-action="start"]'))
      await page.locator('[data-sync-sending-action="start"]').click()
      const start = page.locator('dialog[data-settings-dialog="start-sending"]')
      await expect(start).toContainText(w('sync.sending.relayWhy'))
      await expect(start.locator('input')).toHaveCount(0)
      await expectNoSeriousViolations(page)
      await pictureOfDialog(page, 'jira-relay-start')
      await start.locator('[data-sync-start-confirm]').click()
      await expect(page.locator('[data-sync-notice]')).toHaveText(w('sync.sending.started'))
      await expect(page.locator('[data-sync-writer]')).toHaveText(w('sync.sending.writerRelay'))
      await expect(page.locator('[data-sync-sending-action="forget"]')).toHaveCount(0)
      await expect(async () => expect((await plant.ask<{ title: string }>({ do: 'see', key: share })).title).toBe('My words for a basket')).toPass({ timeout: 45_000 })
      expect((await plant.ask<{ title: string }>({ do: 'see', key: total })).title).toBe('The total is wrong')
      await expectNoSeriousViolations(page)
      await picture(page, 'jira-relay-sending')
    })

    await test.step('what the relay signs in with is on no page and in no word of it; removing the relay names the Jira', async () => {
      await show(page, team)
      const shown = `${await page.content()}${plant.said}`
      expect(Object.values(plant.tokens).filter((token) => shown.includes(token))).toEqual([])
      await card(page, 'Plant network').locator('[data-connection-action="remove"]').click()
      const remove = page.locator('dialog[data-settings-dialog="remove-connection"]')
      await expect(remove).toContainText(j('relay.removeWith', { names: 'Tickets of the plant' }))
      await expectNoSeriousViolations(page)
      await pictureOfDialog(page, 'jira-relay-remove')
      await page.keyboard.press('Escape')
      await expect(remove).toHaveCount(0)
    })
  } finally {
    plant.close()
  }
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 320, height: 720 } })
  test('by keyboard alone: choose the relay and the Jira, and connect; nothing is cut off', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const plant = plantOf()
    try {
      await plant.open()
      const team = await specsTeam(browser, [])
      await turnRelaysOn(team)
      plant.write(true)
      await plant.pair(team, 'Plant network')
      void plant.run('run')
      await expect.poll(async () => (await clientOf(team).call('specs.knowledgeConnections.list', { params: { orgId: team.orgId } })).connections[0]?.relay?.trackers?.length ?? 0, { timeout: 45_000 }).toBe(1)
      await show(page, team)
      await page.locator('[data-connection-action="connect"]').focus()
      await page.keyboard.press('Enter')
      await connect(page).locator('[data-choice="kind:jira_datacenter"]').focus()
      await page.keyboard.press('Space')
      await connect(page).locator('[data-choice="reach:internet"]').focus()
      await page.keyboard.press('ArrowDown')
      await expect(connect(page).locator('[data-choice="reach:relay"]')).toBeChecked()
      await expect(choice(page, `Jira ${plant.tag}`).getByRole('radio')).toBeChecked()
      await field(page, 'name').focus()
      await page.keyboard.type('Tickets of the plant')
      expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('dialog[open]')].map((e) => e.scrollWidth - e.clientWidth))).toEqual([0, 0])
      await expectNoSeriousViolations(page)
      await pictureOfDialog(page, 'jira-relay-phone')
      await page.keyboard.press('Enter')
      await expect(card(page, 'Tickets of the plant')).toHaveAttribute('data-connection-state', 'ok', { timeout: 30_000 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
      await expectNoSeriousViolations(page)
    } finally {
      plant.close()
    }
  })
})
