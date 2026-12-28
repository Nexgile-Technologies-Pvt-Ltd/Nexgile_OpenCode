/**
 * Approved specs in a space of a Confluence Data Center that only a relay in the company's network reaches, on the local stack. The relay is
 * the real program (`apps/relay`), started here beside the browser (`support/company-plant.ts`); the Confluence is a made-up one
 * (`company-confluence.ts`), whose account may write in two spaces while the relay's file names one.
 *
 * - An Owner asks how the Confluence is reached: without a relay the form says where one comes from, and the space shows by itself once the
 *   relay names it. It is added without an address, without a key and without a token.
 * - An approval makes the page there, with its table and its drawing. While the Confluence does not answer, the spec's page says so and
 *   when it is tried again; Check now, once it answers, publishes what waited.
 * - Nothing is asked about the other space, nothing is deleted, and the token is on no page. The relay's card names the space, and
 *   removing the relay says that nothing is published there any more.
 * - By keyboard alone at 320 px, and nothing is cut off.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { gotoReady } from '../support/load.ts'
import { en } from '../support/session-checks.ts'
import { Plant, turnRelaysOn, type Started } from './support/company-plant.ts'
import { approvedNotice, chooseMode } from './support/document-actions.ts'
import { showTab } from './support/side-panel.ts'
import { caretAtEndOf, editorSpec, seedDocument, SPEC_NAME, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openSpec, test, type SpecsTeam } from './support/specs-fixtures.ts'

type Ask = { do: 'page'; id: string } | { do: 'away'; is: boolean } | { do: 'seen' }
interface PageThere {
  title: string
  body: string
  version: number
}

/** The job comes by every 15 seconds. */
const PUBLISH_MS = 90_000
const REQUIREMENTS = [
  '# Requirements Document', '', '| Customer | Highest order |', '| --- | --- |', '| New | 500 euros |', '',
  '```mermaid', 'flowchart LR', '  Cart --> Pay', '```', '',
  '### Requirement 1: Pay', '', '**User Story:** As a buyer, I want to pay by card, so that my order is sent.', '', '#### Acceptance Criteria', '',
  '1. WHEN a buyer pays THE SYSTEM SHALL ask for the card number.', '',
].join('\n')

const w = (key: string, values?: Record<string, string | number>) => en(`web.settings.publishing.${key}`, values)

/** The company's network: its Confluence, with an account that may write in SPECS and in SALES. */
const plantOf = () =>
  new Plant<Started, Ask>({
    system: 'company-confluence.ts',
    tokens: ['publisher'],
    named: ({ tag, at }) => ({ publish: [{ ref: 'specs', name: `Wiki ${tag}`, address: at.address, space: 'SPECS', token: { file: 'publisher' } }] }),
  })

const add = (page: Page) => page.locator('dialog[data-settings-dialog="add-publish-target"]')
const field = (page: Page, name: string) => add(page).locator(`[data-connection-field="${name}"]`)
const choice = (page: Page, name: string) => add(page).locator(`[data-relay-server="${name}"]`)
const place = (page: Page) => page.locator('[data-publish-target]')
const card = (page: Page, name: string) => page.locator('[data-connection]').filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) })
const line = (page: Page) => page.locator('[data-publication]')
const show = (page: Page, team: SpecsTeam) => gotoReady(page, `/o/${team.orgSlug}/settings/connections`, () => expect(page.locator('[data-publish-action="add"]')).toBeEnabled())
const picture = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const pictureOfDialog = (page: Page, name: string) => page.locator('dialog[open]').screenshot({ path: test.info().outputPath(`${name}.png`) })

/** The approval of what stands there now, through the API. */
async function approve(team: SpecsTeam, target: EditorSpec): Promise<void> {
  const client = clientOf(team)
  const params = { orgId: team.orgId, specId: target.spec.id }
  const { revision } = (await client.call('specs.approvals.get', { params })).phases.find((phase) => phase.phase === 'requirements')!
  await client.call('specs.phases.approve', { params: { ...params, phase: 'requirements' }, body: { revision: revision! } })
}
const publicationOf = (team: SpecsTeam, target: EditorSpec) => clientOf(team).call('specs.publication.get', { params: { orgId: team.orgId, specId: target.spec.id } })
const pageIdOf = (url: string) => new URL(url).searchParams.get('pageId')!

test('an Owner adds a space that only the relay reaches; approved requirements become a page there, also after the Confluence was away', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(420_000)
  consoleGuard.allow(/status of 4\d\d/)
  const plant = plantOf()
  try {
    await plant.open()
    const team = await specsTeam(browser, [])
    const target = await editorSpec(team, {}, 'PUB')
    await seedDocument(team, target.documents.requirements!, REQUIREMENTS)

    await test.step('while relays are off, the form asks for an address, the space and a token as before', async () => {
      await show(page, team)
      await page.locator('[data-publish-action="add"]').click()
      await add(page).locator('[data-choice="kind:confluence_datacenter"]').check()
      for (const name of ['address', 'places', 'token']) await expect(field(page, name)).toBeVisible()
      await expect(add(page).locator('[data-choice^="reach:"]')).toHaveCount(0)
      await page.keyboard.press('Escape')
    })

    await test.step('how it is reached: no relay yet, then one that names no space, and the space by itself once it does', async () => {
      await turnRelaysOn(team)
      await show(page, team)
      await page.locator('[data-publish-action="add"]').click()
      await add(page).locator('[data-choice="kind:confluence_datacenter"]').check()
      await expect(add(page).locator('[data-choice="reach:internet"]')).toBeChecked()
      await add(page).locator('[data-choice="reach:relay"]').check()
      await expect(add(page).locator('[data-relay-servers="no-relay"]')).toHaveText(w('relay.noRelay'))
      for (const name of ['address', 'places', 'token', 'ends']) await expect(field(page, name)).toHaveCount(0)
      await expect(add(page).locator('[data-connection-guide]')).toHaveAttribute('href', '/guides/connect-relay#publish-to-a-confluence-in-your-network')
      await expectNoSeriousViolations(page)
      plant.write(false)
      await plant.pair(team, 'Plant network')
      await expect(add(page).locator('[data-relay-servers="no-server"]')).toHaveText(w('relay.noServer'), { timeout: 45_000 })
      plant.write(true)
      expect(await plant.run('check'), plant.said).toBe(0)
      expect(plant.said).toContain(`Space SPECS to publish to, specs (Wiki ${plant.tag}): can be used, this account may add pages.`)
      void plant.run('run')
      await expect(choice(page, `Wiki ${plant.tag}`)).toContainText(w('relay.serverIs', { address: plant.at.address, space: 'SPECS', relay: 'Plant network' }), { timeout: 45_000 })
    })

    await test.step('the only space is chosen already, and it is added', async () => {
      await expect(choice(page, `Wiki ${plant.tag}`).getByRole('radio')).toBeChecked()
      await add(page).locator('[data-connection-save]').click()
      await expect(field(page, 'name')).toHaveAttribute('aria-invalid', 'true')
      await field(page, 'name').fill('Wiki of the plant')
      await expectNoSeriousViolations(page)
      await pictureOfDialog(page, 'publish-relay-add')
      await add(page).locator('[data-connection-save]').click()
      await expect(add(page)).toHaveCount(0, { timeout: 30_000 })
      await expect(place(page)).toHaveAttribute('data-publish-target-state', 'ok')
      await expect(place(page).locator('[data-publish-place]')).toHaveText('Approved specs')
      await expect(place(page).locator('[data-publish-relay]')).toHaveText('Plant network')
      await expect(place(page).locator('[data-publish-action="credential"]')).toHaveCount(0)
      // the relay's own card names it too
      await expect(card(page, 'Plant network').locator('[data-relay-space="specs"]')).toContainText(w('relay.usedAs', { name: 'Wiki of the plant' }))
      await expectNoSeriousViolations(page)
      await picture(page, 'publish-relay-connections')
    })

    await test.step('an approval makes the page there, with the table and the drawing', async () => {
      const { targets } = await clientOf(team).call('specs.publishTargets.list', { params: { orgId: team.orgId } })
      await clientOf(team).call('specs.publishing.set', { params: { orgId: team.orgId, projectId: target.project.id }, body: { targetId: targets[0]!.id, specs: 'all', timeZone: 'UTC' } })
      await openSpec(page, team, 'PUB', target.spec.slug, 'requirements')
      await approve(team, target)
      await expect(line(page)).toHaveAttribute('data-publication', 'published', { timeout: PUBLISH_MS })
      const { documents } = await publicationOf(team, target)
      expect(documents[0]!.url.startsWith(plant.at.address)).toBe(true)
      await expect(line(page).locator('[data-publication-link="requirements"]')).toHaveAttribute('href', documents[0]!.url)
      const there = await plant.ask<PageThere>({ do: 'page', id: pageIdOf(documents[0]!.url) })
      expect(there.title).toBe(`${SPEC_NAME}: Requirements`)
      for (const part of ['500 euros', '<ri:attachment ri:filename="', 'WHEN a buyer pays THE SYSTEM SHALL ask for the card number.']) expect(there.body).toContain(part)
      await picture(page, 'publish-relay-spec')
    })

    await test.step('a Confluence that does not answer: the spec says so and goes on by itself; Check now does not have to wait', async () => {
      await plant.ask({ do: 'away', is: true })
      const client = clientOf(team)
      await client.call('specs.phases.reopen', { params: { orgId: team.orgId, specId: target.spec.id, phase: 'requirements' }, body: { reason: 'The limit changes' } })
      await expect(approvedNotice(page)).toHaveCount(0)
      await chooseMode(page, 'editing')
      await expect(page.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'editing')
      await caretAtEndOf(page, 'ask for the card number.')
      await page.keyboard.type(' Cards of all banks.')
      await untilStored(team, target.documents.requirements!, (markdown) => markdown.includes('Cards of all banks.'), 'the new sentence')
      await approve(team, target)
      await showTab(page, 'history')
      await expect(line(page).locator('[data-publication-problem="unreachable"]')).toBeVisible({ timeout: PUBLISH_MS })
      await expect(line(page).locator('[data-publication-next]')).toBeVisible()
      await expectNoSeriousViolations(page)
      await line(page).screenshot({ path: test.info().outputPath('publish-relay-away.png') })
      await plant.ask({ do: 'away', is: false })
      await show(page, team)
      await place(page).locator('[data-publish-action="check"]').click()
      await expect(page.locator('[data-publish-notice]')).toBeVisible({ timeout: 30_000 })
      const { documents } = await publicationOf(team, target)
      const id = pageIdOf(documents[0]!.url)
      await expect.poll(async () => (await plant.ask<PageThere>({ do: 'page', id })).body, { timeout: PUBLISH_MS, intervals: [1_000] }).toContain('Cards of all banks.')
    })

    await test.step('nothing is asked about the other space, nothing is deleted, and the token is on no page', async () => {
      const seen = await plant.ask<Array<{ method: string; path: string }>>({ do: 'seen' })
      expect(seen.length).toBeGreaterThan(0)
      expect(seen.filter((s) => /SALES/i.test(s.path) || s.method === 'DELETE')).toEqual([])
      const shown = `${await page.content()}${plant.said}`
      expect(Object.values(plant.tokens).filter((token) => shown.includes(token))).toEqual([])
    })

    await test.step('removing the relay names the place that nothing is published to any more', async () => {
      await card(page, 'Plant network').locator('[data-connection-action="remove"]').click()
      const remove = page.locator('dialog[data-settings-dialog="remove-connection"]')
      await expect(remove.locator('[data-connection-places]')).toHaveText(w('relay.removeWith', { names: 'Wiki of the plant' }))
      await expectNoSeriousViolations(page)
      await pictureOfDialog(page, 'publish-relay-remove')
      await page.keyboard.press('Escape')
      await expect(remove).toHaveCount(0)
    })
  } finally {
    plant.close()
  }
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 320, height: 720 } })
  test('by keyboard alone: choose the relay and the space, and add it; nothing is cut off', async ({ page, browser, specsTeam }) => {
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
      await page.locator('[data-publish-action="add"]').focus()
      await page.keyboard.press('Enter')
      await add(page).locator('[data-choice="kind:confluence_datacenter"]').focus()
      await page.keyboard.press('Space')
      await add(page).locator('[data-choice="reach:internet"]').focus()
      await page.keyboard.press('ArrowDown')
      await expect(add(page).locator('[data-choice="reach:relay"]')).toBeChecked()
      await expect(choice(page, `Wiki ${plant.tag}`).getByRole('radio')).toBeChecked()
      await field(page, 'name').focus()
      await page.keyboard.type('Wiki of the plant')
      expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('dialog[open]')].map((e) => e.scrollWidth - e.clientWidth))).toEqual([0, 0])
      await expectNoSeriousViolations(page)
      await pictureOfDialog(page, 'publish-relay-phone')
      await page.keyboard.press('Enter')
      await expect(place(page)).toHaveAttribute('data-publish-target-state', 'ok', { timeout: 30_000 })
      await expect(page.locator('[data-publish-notice]')).toBeFocused()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
      await expectNoSeriousViolations(page)
    } finally {
      plant.close()
    }
  })
})
