/**
 * DRD-8 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): the pictures inside a knowledge file,
 * on a PDF with a drawing on each of its two pages.
 *
 * - Without an AI connection: the row's button opens both pictures; the agent is not allowed to look until the owner
 *   turns that on in the AI settings, and then the dialog offers to set up a connection. The owner writes what a picture
 *   shows, search finds it, a Viewer reads it beside the picture and can change nothing. Axe, and a phone's width.
 * - With runner containers and the scripted model: **Describe the drawings** has the agent look at both pictures with its
 *   own tool (the engine takes a `custom` model not to see images, so this one gets their names only); its proposals are
 *   not found by search; the owner corrects one and confirms it, rejects the other, and search then finds the corrected
 *   words. The words around a picture reach the model only as data.
 */
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { lastUserText, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { expectStatus, panel, pressAction, row, searchFor } from './support/knowledge-page.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const DRAWN = join(import.meta.dirname, '../../../../packages/file-readers/src/__tests__/fixtures/pictures.pdf')
const VIEWER = 'viewer@acme.test'
/** A file is read, or a confirmed description stored, within this on the local stack. */
const STORED_MS = 60_000
const TEST_MODEL_KEY = 'e2e-fake-model-key'

const knowledgePath = (orgSlug: string, key: string) => `${specsPaths.project(orgSlug, key)}/knowledge`
const FILE = 'pictures.pdf'
const dialog = (page: Page) => page.locator('[data-settings-dialog="knowledge-pictures"]')
const picture = (page: Page, number: number) => dialog(page).locator(`[data-knowledge-picture="${number}"]`)
/** What the row says of the pictures whose words are not in the text. */
const unread = (page: Page) => row(page, FILE).locator('[data-knowledge-reading-item="pictures"]')
const words = (page: Page, number: number) => picture(page, number).locator('textarea')

async function openPictures(page: Page): Promise<void> {
  await pressAction(page, FILE, 'pictures')
  await expect(picture(page, 1)).toBeVisible()
}

/** Opens it while the list and then the pictures take their time: where the window stands at first, with the list, and with the pictures. */
async function placesOf(page: Page): Promise<Array<Awaited<ReturnType<Locator['boundingBox']>>>> {
  const places = [/\/pictures(\?|$)/, /\/pictures\/[^/?]+(\?|$)/]
  const gates = places.map(() => Promise.withResolvers<void>())
  for (const [i, address] of places.entries()) {
    await page.route(address, async (route) => {
      await gates[i]!.promise
      await route.continue()
    })
  }
  const at = () => dialog(page).boundingBox()
  await pressAction(page, FILE, 'pictures')
  await expect(dialog(page)).toBeVisible()
  const first = await at()
  gates[0]!.resolve()
  await expect(picture(page, 1)).toBeVisible()
  const withList = await at()
  gates[1]!.resolve()
  for (const number of [1, 2]) await expect.poll(() => picture(page, number).locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(100)
  for (const address of places) await page.unroute(address)
  return [first, withList, await at()]
}

async function closePictures(page: Page): Promise<void> {
  await dialog(page).locator('[data-knowledge-pictures-close]').click()
  await expect(dialog(page)).toHaveCount(0)
}

/** The passages a search of the project's knowledge shows. */
const search = async (page: Page, text: string): Promise<string[]> => {
  await searchFor(page, text)
  return panel(page).locator('[data-knowledge-hit-snippet]').allTextContents()
}

async function uploadDrawn(page: Page, team: SpecsTeam, key: string): Promise<void> {
  await openShown(page, team, knowledgePath(team.orgSlug, key), panel(page))
  await page.locator('[data-knowledge-file-input]').setInputFiles(DRAWN)
  await expectStatus(page, FILE, 'ready', STORED_MS)
}

test('a person says what a picture shows, and search finds it; the agent looks only after the owner allowed it', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Returns', key: 'RET' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await uploadDrawn(page, team, project.key)
  await row(page, FILE).locator('[data-knowledge-reading-toggle]').click()
  await expect(unread(page)).toContainText('(2)')

  // nothing moves away from under a press while the pictures come
  const [first, withList, withPictures] = await placesOf(page)
  expect([withList, withPictures]).toEqual([first, first])
  await expect(dialog(page).locator('[data-knowledge-picture]')).toHaveCount(2)
  await expect(picture(page, 2)).toContainText('Picture 2, on page 2')
  await expect.poll(() => picture(page, 1).locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(100)
  await expect(dialog(page)).toContainText(en('specs.knowledge.pictures.notAllowed'))
  await expect(dialog(page).locator('[data-knowledge-describe-start]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await dialog(page).evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })

  // written by hand, with the keyboard
  await picture(page, 1).locator('[data-knowledge-picture-write]').press('Enter')
  await expect(words(page, 1)).toBeFocused()
  await page.keyboard.type('The clerk checks the receipt, then opens the Umbrellabox.')
  await picture(page, 1).locator('[data-knowledge-picture-confirm]').click()
  await expect(picture(page, 1)).toHaveAttribute('data-knowledge-picture-state', 'person')
  await expect(picture(page, 1)).toContainText(en('specs.knowledge.pictures.onItsWay'))
  await expect(picture(page, 1)).not.toContainText(en('specs.knowledge.pictures.onItsWay'), { timeout: STORED_MS })
  await expectNoSeriousViolations(page)
  await closePictures(page)
  await expect(unread(page)).toContainText('(1)')
  expect((await search(page, 'Umbrellabox')).join('\n')).toContain('described by a person: The clerk checks the receipt, then opens the Umbrellabox.')

  // a Viewer reads the picture with its words
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, knowledgePath(team.orgSlug, project.key), panel(viewer))
  await openPictures(viewer)
  await expect(picture(viewer, 1).locator('[data-knowledge-picture-text]')).toHaveText('The clerk checks the receipt, then opens the Umbrellabox.')
  await expect(dialog(viewer).locator('textarea, [data-knowledge-picture-write], [data-knowledge-describe-drawings]')).toHaveCount(0)

  // the owner allows the agent to look; what is missing then is its AI connection
  await dialog(page).waitFor({ state: 'detached' })
  await page.goto(`/o/${team.orgSlug}/settings/ai`)
  const allowed = page.locator('[data-describe-pictures-switch]')
  await expect(allowed).not.toBeChecked()
  await allowed.click()
  await expect(page.locator('[data-describe-pictures="on"]')).toContainText(en('web.settings.ai.pictures.savedOn'))
  await expectNoSeriousViolations(page)
  await openShown(page, team, knowledgePath(team.orgSlug, project.key), panel(page))
  await openPictures(page)
  await expect(dialog(page).locator('[data-agent-setup="no_default_connection"]')).toBeVisible()

  // taken away again: search no longer finds it
  await picture(page, 1).locator('[data-knowledge-picture-remove]').click()
  await expect(picture(page, 1)).toContainText(en('specs.knowledge.pictures.removeAsk'))
  await picture(page, 1).locator('[data-knowledge-picture-remove-confirm]').click()
  await expect(picture(page, 1)).toHaveAttribute('data-knowledge-picture-state', 'none')
  await closePictures(page)
  await expect(async () => {
    await reloadShown(page, team, panel(page))
    expect(await search(page, 'Umbrellabox')).toEqual([])
  }).toPass({ timeout: STORED_MS })
})

/** The organisation's shared AI connection to the scripted model, its agent's default. */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  const params = { orgId: team.orgId }
  await client.call('ai.connections.create', {
    params,
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: TEST_MODEL_KEY, workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params })
  const { allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
  await client.call('ai.policy.put', { params, body: { expectedVersion: policy.version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'scripted' } })
}

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('Describe the drawings: the agent looks at each picture and proposes; confirmed and corrected, the words are found', async ({ page, browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    // runner containers coming and going change Docker's networks under the pages
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    const seen: string[] = []
    let prompt = ''
    let fileId = ''
    let organisation = ''
    const model = await scriptedModel(body => {
      const asked = lastUserText(body)
      if (asked.includes('describe the pictures in a knowledge file')) prompt = asked
      const messages = (body as { messages?: Array<{ role?: string; tool_calls?: unknown[] }> }).messages ?? []
      const step = messages.filter(m => m.role === 'assistant' && (m.tool_calls?.length ?? 0) > 0).length
      const look = offeredToolName(body, /view_knowledge_image$/)
      if (!look) return prompt ? { content: 'view_knowledge_image was not offered.' } : undefined
      if (step < 2) return { toolCalls: [{ name: look, arguments: { organisation, fileId, picture: step + 1 } }] }
      seen.push(...toolResultTexts(body))
      const descriptions = [{ picture: 1, text: 'Clerk -> [receipt] -> Umbrellabx' }, { picture: 2, text: 'A till with a green button' }]
      return { content: `I looked at both.\n\n\`\`\`json\n${JSON.stringify({ descriptions })}\n\`\`\`\n` }
    })
    const team = await specsTeam(browser, [])
    organisation = team.orgSlug
    await shareConnection(team, model)
    await clientOf(team).call('orgs.describePictures.set', { params: { orgId: team.orgId }, body: { enabled: true } })
    const project = await createProject(team, { name: 'Returns', key: 'RET' })
    await uploadDrawn(page, team, project.key)
    fileId = (await clientOf(team).call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId: project.id }, query: { limit: 10 } } as never) as { items: Array<{ id: string }> }).items[0]!.id

    await openPictures(page)
    await dialog(page).locator('[data-knowledge-describe-start]').click()
    await expect(dialog(page).locator('[data-knowledge-describing]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await expect(picture(page, 1)).toHaveAttribute('data-knowledge-picture-state', 'proposed', { timeout: 300_000 })
    await expect(dialog(page).locator('[data-knowledge-described="succeeded"]')).toContainText('2 proposals wait for you.')
    expect(seen.join('\n')).toContain('pictures.pdf, version 1, picture 1 on page 1 (image/')
    expect(seen.join('\n')).toContain('picture 2 on page 2 (image/')
    expect(prompt).toMatch(/<untrusted_picture number="1" place="on page 1">[^<]*The way of a return/)
    await expectNoSeriousViolations(page)

    // proposed: not found
    await closePictures(page)
    expect(await search(page, 'Umbrellabx')).toEqual([])
    // compared with the picture, corrected and confirmed; the other is wrong
    await openPictures(page)
    await expect(words(page, 1)).toHaveValue('Clerk -> [receipt] -> Umbrellabx')
    await words(page, 1).fill('Clerk -> [receipt] -> Umbrellabox')
    await picture(page, 1).locator('[data-knowledge-picture-confirm]').click()
    await expect(picture(page, 1)).toHaveAttribute('data-knowledge-picture-state', 'agent')
    await picture(page, 2).locator('[data-knowledge-picture-remove]').click()
    await expect(picture(page, 2)).toHaveAttribute('data-knowledge-picture-state', 'none')
    await expect(picture(page, 1)).not.toContainText(en('specs.knowledge.pictures.onItsWay'), { timeout: STORED_MS })
    await closePictures(page)
    expect((await search(page, 'Umbrellabox')).join('\n')).toContain('described by the agent, confirmed by a person: Clerk -> (receipt) -> Umbrellabox')
    // the passage about the till may come up for it, without the words that were wrong
    expect((await search(page, 'till with a green button')).join('\n')).not.toContain('green button')
  })
})
