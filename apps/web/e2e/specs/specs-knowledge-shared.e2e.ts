/**
 * SRC-8 (#911): one source of the organisation for chosen projects, on the local stack and its made-up Confluence, with the
 * real worker copying:
 *
 * - An Admin connects a space for two of three projects. People of both find its words, a person of the third finds nothing,
 *   reads nothing of it on the page and gets 404 on the file's address. The Admin takes one project out: the words are gone
 *   there at once, a work item there says "No longer shared with this project" without a name, and the other project notices
 *   nothing. Two connections with a page of the same name are told apart by their names, in the list and in the search.
 * - The Admin of a project asks for documents in their own words; the Owner reads the words and shares a source from there.
 * - By keyboard alone at 320 px: choose projects, save, and the focus is back where it was; nothing is cut off.
 * axe on each step. Every test makes spaces of its own on the shared fake, so tests can run beside each other.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { openSource, panel, searchFor, sharedSources } from './support/knowledge-page.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ADMIN = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
const MEMBER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const words = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.${key}`, values)

async function order<T>(command: 'space' | 'page', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify({ product: 'cloud', ...body }) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

interface Space {
  key: string
  name: string
  /** The one page of the space. */
  title: string
}

/** A space of this test alone, with one page that says `text`. */
async function ownSpace(name: string, title: string, text: string): Promise<Space> {
  const tag = randomUUID().slice(0, 8)
  const space = { key: `S${tag.toUpperCase()}`, name: `${name} ${tag}`, title }
  await order('space', { space: space.key, name: space.name })
  await order('page', { space: space.key, title, body: `<p>${text}</p>` })
  return space
}

/** An organisation with the feature and connections of these names, all to the made-up Confluence. */
async function shop(team: SpecsTeam, connections: readonly string[]) {
  const client = clientOf(team)
  for (const name of connections) {
    await client.call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'confluence_cloud', name, address: 'https://fabrikam.atlassian.net/wiki', credential: { token: 'made-up-confluence-cloud-token' }, places: [] } })
  }
  await setFlag('specs.knowledge_connected_sources', '--allow-org', team.orgSlug)
  await expect.poll(async () => (await client.call('flags.org', { params: { orgId: team.orgId } })).flags['specs.knowledge_connected_sources'], { timeout: 30_000 }).toBe(true)
}

const orgPage = (team: SpecsTeam) => `/o/${team.orgSlug}/settings/knowledge`
const projectPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/knowledge`
const connectButton = (page: Page) => page.locator('[data-knowledge-connect]')
const sharedPart = (page: Page) => page.locator('[data-knowledge-shared]')
const rowOf = (page: Page, space: Space) => page.locator('[data-knowledge-connected]').filter({ hasText: space.name })
const answer = (page: Page, value: string) => page.locator(`[data-choice="${value}"]`)
const tick = (page: Page, key: string) => page.locator(`[data-project-tick="${key}"]`)
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="source-sharing"]')

/** Chooses a space for the organisation's files through this connection and lets it be counted. */
async function count(page: Page, space: Space, connection?: string): Promise<void> {
  await connectButton(page).click()
  if (connection) await page.locator('[data-choose-connection]').selectOption({ label: await page.locator('[data-choose-connection] option').filter({ hasText: connection }).innerText() })
  const spaces = page.locator('[data-place-picker="space"]')
  await spaces.getByRole('searchbox').fill(space.key)
  await spaces.getByLabel(space.name).check()
  await page.locator('[data-choose-count]').click()
  await expect(page.locator('[data-choose-step="counted"]')).toBeVisible({ timeout: 60_000 })
}

/** Whoever may open the project may read the files: this test is not about the source's own readers. */
async function startForAll(page: Page, space: Space): Promise<void> {
  await answer(page, 'readers:everyone').check()
  await page.locator('[data-readers-sure]').check()
  await page.locator('[data-choose-start]').click()
  await expect(rowOf(page, space)).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: 90_000 })
}

/** The texts that a search on the knowledge page finds, each with the connection it says it came through. */
async function found(page: Page, team: SpecsTeam, word: string): Promise<Array<{ text: boolean; connection: string }>> {
  await reloadShown(page, team, panel(page))
  const hits = await searchFor(page, word)
  const out: Array<{ text: boolean; connection: string }> = []
  for (const hit of await hits.all()) {
    out.push({ text: (await hit.innerText()).includes(word), connection: (await hit.locator('[data-knowledge-hit-connection]').innerText()).trim() })
  }
  return out.toSorted((a, b) => a.connection.localeCompare(b.connection))
}

test('one library for two of three projects: each finds it, the third learns nothing, and one that is taken out loses it at once', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [
    { email: ADMIN, orgRole: 'admin' },
    { email: EDITOR, orgRole: 'editor' },
    { email: MEMBER, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  await shop(team, ['North', 'South'])
  const word = `kelpforest${randomUUID().slice(0, 8)}`
  const north = await ownSpace('Policies', 'Travel policy', `The ${word} rule: trains before planes.`)
  const south = await ownSpace('Handbook', 'Travel policy', `The ${word} rule: planes before trains.`)
  const [shp, srt, thr] = [await createProject(team, { name: 'Shop', key: 'SHP' }), await createProject(team, { name: 'Sorting', key: 'SRT' }), await createProject(team, { name: 'Third', key: 'THR' })]
  await addProjectMember(team, shp.id, EDITOR, 'editor')
  await addProjectMember(team, srt.id, MEMBER, 'editor')
  await addProjectMember(team, thr.id, VIEWER, 'viewer')
  const admin = team.people[ADMIN]!.page
  const inShop = team.people[EDITOR]!.page
  const inSorting = team.people[MEMBER]!.page
  const inThird = team.people[VIEWER]!.page

  // Connected for two projects; the other connection's space, with a page of the same name, for one
  await openShown(admin, team, orgPage(team), connectButton(admin))
  await count(admin, north, 'North')
  await expect(answer(admin, 'sharing:everyone')).toBeChecked()
  await answer(admin, 'sharing:only').check()
  await expect(admin.locator('[data-projects-count="0"]')).toHaveText(words('sharing.nobodyYet'))
  await tick(admin, 'SHP').check()
  await tick(admin, 'SRT').check()
  await expect(admin.locator('[data-projects-count="2"]')).toHaveText(words('sharing.chosen_other', { number: 2 }))
  await expectNoSeriousViolations(admin)
  await startForAll(admin, north)
  await expect(rowOf(admin, north).locator('[data-knowledge-shared-with="2"]')).toContainText(words('sharing.row.projects_other', { number: 2 }))
  await count(admin, south, 'South')
  await answer(admin, 'sharing:only').check()
  await tick(admin, 'SHP').check()
  await startForAll(admin, south)
  await expect(rowOf(admin, south).locator('[data-knowledge-shared-with="1"]')).toContainText(words('sharing.row.projects_one', { number: 1 }))
  await expectNoSeriousViolations(admin)

  // Each project finds its files, and says through which connection each came
  const client = clientOf(team)
  const hitsIn = async (projectId: string) => (await client.call('specs.knowledge.search', { params: { orgId: team.orgId, projectId }, query: { q: word } })).hits
  await expect.poll(async () => (await hitsIn(shp.id)).length, { timeout: 60_000 }).toBe(2)
  await openShown(inShop, team, projectPage(team, 'SHP'), panel(inShop))
  await openShown(inSorting, team, projectPage(team, 'SRT'), panel(inSorting))
  const both = await found(inShop, team, word)
  expect(both.map((h) => h.text)).toEqual([true, true])
  expect(both[0]!.connection).toContain('North')
  expect(both[1]!.connection).toContain('South')
  expect((await found(inSorting, team, word)).map((h) => h.connection.includes('North'))).toEqual([true])
  await expect(await sharedSources(inShop)).toHaveCount(2)
  const shared = await openSource(inShop, team, projectPage(team, 'SHP'), north.name)
  await shared.locator('[data-knowledge-shared-toggle]').click()
  await expect(shared.locator('[data-knowledge-shared-file]')).toHaveText([/Travel policy/])
  await expectNoSeriousViolations(inShop)

  // The third project: nothing on the page, nothing found, and no file at its address
  const file = (await hitsIn(srt.id))[0]!
  await openShown(inThird, team, projectPage(team, 'THR'), panel(inThird))
  await expect(await sharedSources(inThird)).toHaveCount(0)
  expect(await found(inThird, team, word)).toEqual([])
  for (const name of [north.name, south.name, 'Travel policy']) await expect(inThird.getByText(name)).toHaveCount(0)
  expect((await inThird.request.get(`/api/v1/orgs/${team.orgId}/knowledge/${file.fileId}`)).status()).toBe(404)
  await expectNoSeriousViolations(inThird)

  // A work item of each project rests on the file
  const items = await Promise.all(
    [shp, srt].map(async (project) => {
      const item = await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Book the trains' } })
      await client.call('specs.workItems.addContext', { params: { orgId: team.orgId, key: item.key }, body: { kind: 'knowledge_file', targetId: file.fileId } })
      return specsPaths.item(team.orgSlug, project.key, item.key)
    }),
  )

  // One project is taken out: gone there at once, and the other notices nothing
  await rowOf(admin, north).locator('[data-knowledge-sharing-change]').click()
  await expect(tick(admin, 'SRT')).toBeChecked()
  await tick(admin, 'SRT').uncheck()
  await expect(dialog(admin).locator('[data-sharing-takes]')).toHaveText(words('sharing.dialog.takes'))
  await expectNoSeriousViolations(admin)
  // pressed twice, it is asked for once
  const sent: string[] = []
  admin.on('request', (request) => {
    if (request.method() === 'PATCH' && request.url().endsWith('/projects')) sent.push(request.url())
  })
  await admin.locator('[data-sharing-save]').dblclick()
  await expect(dialog(admin)).toHaveCount(0)
  expect(sent).toHaveLength(1)
  await expect(rowOf(admin, north).locator('[data-knowledge-shared-with="1"]')).toBeVisible()
  expect(await found(inSorting, team, word)).toEqual([])
  expect((await inSorting.request.get(`/api/v1/orgs/${team.orgId}/knowledge/${file.fileId}`)).status()).toBe(404)
  await expect(await sharedSources(inSorting)).toHaveCount(0)
  expect(await found(inShop, team, word)).toHaveLength(2)

  await openShown(inSorting, team, items[1]!, inSorting.locator('[data-context-not-shared]'))
  await expect(inSorting.locator('[data-context-not-shared]')).toContainText(words('notShared.title'))
  await expect(inSorting.getByText('Travel policy')).toHaveCount(0)
  await expectNoSeriousViolations(inSorting)
  await openShown(inShop, team, items[0]!, inShop.locator('[data-context-link]'))
  await expect(inShop.locator('[data-context-link]')).toContainText('Travel policy')
  await expect(inShop.locator('[data-context-not-shared]')).toHaveCount(0)
})

test('the Admin of a project asks for documents, and the Owner reads it and shares a source from there', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  await shop(team, ['Wiki'])
  const word = `mangrove${randomUUID().slice(0, 8)}`
  const space = await ownSpace('Policies', 'Leave policy', `The ${word} rule: thirty days.`)
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  await addProjectMember(team, project.id, EDITOR, 'admin')
  const lead = team.people[EDITOR]!.page

  await openShown(page, team, orgPage(team), connectButton(page))
  await expect(page.locator('[data-knowledge-asks]')).toHaveCount(0)
  await count(page, space)
  await answer(page, 'sharing:only').check()
  await startForAll(page, space)
  await expect(rowOf(page, space).locator('[data-knowledge-shared-with="0"]')).toContainText(words('sharing.row.none'))

  // Nothing is shared yet; an empty question is not sent
  await openShown(lead, team, projectPage(team, 'SHP'), sharedPart(lead))
  await expect(sharedPart(lead)).toContainText(words('shared.introNone'))
  await lead.locator('[data-knowledge-ask-start]').click()
  await expect(lead.locator('[data-knowledge-ask-field]')).toBeFocused()
  await lead.locator('[data-knowledge-ask-send]').click()
  await expect(sharedPart(lead)).toContainText(words('shared.ask.missing'))
  await lead.locator('[data-knowledge-ask-field]').fill('The leave policies of the group 🌴, please')
  await expectNoSeriousViolations(lead)
  await lead.locator('[data-knowledge-ask-send]').click()
  await expect(lead.locator('[data-knowledge-ask-note]')).toContainText('The leave policies of the group 🌴, please')
  // somebody else asks for something else while the Admin changes the words: they are told, and the next press puts theirs in its place (#2523)
  await lead.locator('[data-knowledge-ask-start]').click()
  await lead.locator('[data-knowledge-ask-field]').fill('The leave policies of the group 🌴, please, and soon')
  await clientOf(team).call('specs.knowledgeShared.ask', { params: { orgId: team.orgId, projectId: project.id }, body: { note: 'The travel rules' } })
  team.people[EDITOR]!.consoleGuard.allow('the server responded with a status of 409')
  await lead.locator('[data-knowledge-ask-send]').click()
  await expect(sharedPart(lead)).toContainText(en('specs.meanwhile.changedTo', { now: 'The travel rules' }))
  await expect(lead.locator('[data-knowledge-ask-field]')).toHaveValue('The leave policies of the group 🌴, please, and soon')
  await lead.locator('[data-knowledge-ask-send]').click()
  await expect(lead.locator('[data-knowledge-ask-note]')).toContainText('The leave policies of the group 🌴, please, and soon')

  // The Owner reads the words, and shares the source from there
  await reloadShown(page, team, page.locator('[data-knowledge-asks="1"]'))
  const asked = page.locator('[data-knowledge-asked-by="SHP"]')
  await expect(asked).toContainText('The leave policies of the group 🌴, please')
  await expectNoSeriousViolations(page)
  await asked.locator('[data-knowledge-asked-source]').selectOption({ label: `${space.name} · ${words('source.throughAt', { connection: 'Wiki', at: 'fabrikam.atlassian.net' })}` })
  await asked.locator('[data-knowledge-asked-share]').click()
  await expect(asked).toHaveCount(0)
  await expect(rowOf(page, space).locator('[data-knowledge-shared-with="1"]')).toBeVisible()
  await expect(async () => expect(await found(lead, team, word)).toHaveLength(1)).toPass({ timeout: 60_000 })
  await openShown(lead, team, projectPage(team, 'SHP'), sharedPart(lead))
  await expect(lead.locator('[data-knowledge-ask-note]')).toHaveCount(0)
  await expect(await sharedSources(lead)).toContainText(space.name)

  // A project that somebody archives while it is being ticked: refused in words, not ticked any more, and the rest stays
  const short = await createProject(team, { name: 'Short', key: 'SRT' })
  await reloadShown(page, team, rowOf(page, space))
  await rowOf(page, space).locator('[data-knowledge-sharing-change]').click()
  await tick(page, 'SRT').check()
  await expect(dialog(page).locator('[data-projects-ticked="2"]')).toBeVisible()
  consoleGuard.allow(/knowledge-sources\/[^/]+\/projects/)
  await clientOf(team).call('specs.projects.delete', { params: { orgId: team.orgId, projectId: short.id } })
  await page.locator('[data-sharing-save]').click()
  await expect(dialog(page).getByRole('alert')).toBeVisible()
  await expect(dialog(page).locator('[data-projects-ticked="1"]')).toBeVisible()
  await expect(tick(page, 'SRT')).toHaveCount(0)
  await expect(tick(page, 'SHP')).toBeChecked()
  await page.locator('[data-sharing-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(rowOf(page, space).locator('[data-knowledge-shared-with="1"]')).toBeVisible()
})

test.describe('at 320 px', () => {
  test.use({ viewport: { width: 320, height: 720 } })

  test('by keyboard alone: choose projects and save; nothing is cut off', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const team = await specsTeam(browser, [])
    await shop(team, ['Wiki'])
    const space = await ownSpace('Policies', 'Leave policy', 'Thirty days.')
    await createProject(team, { name: 'Shop', key: 'SHP' })
    await createProject(team, { name: 'A project with a name that is much longer than any of the others here', key: 'LONGER' })
    await openShown(page, team, orgPage(team), connectButton(page))
    await count(page, space)
    await startForAll(page, space)
    await expect(rowOf(page, space).locator('[data-knowledge-shared-with=""]')).toContainText(words('sharing.row.everyone'))

    const press = async (key: string) => page.keyboard.press(key)
    const tabTo = async (target: Locator) => {
      for (let i = 0; i < 80; i++) {
        if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return
        await press('Tab')
      }
      await expect(target).toBeFocused()
    }
    const fits = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
      expect(await page.evaluate(() => [...document.querySelectorAll('[data-dialog-body]')].map((el) => el.scrollWidth - el.clientWidth).filter((n) => n > 0))).toEqual([])
    }
    const change = rowOf(page, space).locator('[data-knowledge-sharing-change]')
    await reloadShown(page, team, rowOf(page, space))
    await fits()
    await tabTo(change)
    await press('Enter')
    await expect(answer(page, 'sharing:everyone')).toBeChecked()
    await tabTo(answer(page, 'sharing:everyone'))
    await press('ArrowDown')
    await expect(answer(page, 'sharing:only')).toBeChecked()
    await tabTo(tick(page, 'LONGER'))
    await press('Space')
    await expect(page.locator('[data-projects-count="1"]')).toBeVisible()
    await fits()
    await expectNoSeriousViolations(page)

    // Escape keeps the old answer
    await press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    await expect(change).toBeFocused()
    await expect(rowOf(page, space).locator('[data-knowledge-shared-with=""]')).toBeVisible()

    await press('Enter')
    await tabTo(answer(page, 'sharing:everyone'))
    await press('ArrowDown')
    await tabTo(tick(page, 'SHP'))
    await press('Space')
    await tabTo(page.locator('[data-sharing-save]'))
    await press('Enter')
    await expect(dialog(page)).toHaveCount(0)
    await expect(rowOf(page, space).locator('[data-knowledge-shared-with="1"]')).toBeVisible()
    await expect(change).toBeFocused()
    await fits()
  })
})
