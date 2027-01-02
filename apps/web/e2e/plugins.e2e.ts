/**
 * CTL-14 (#2394): the page "Plugins" on the local stack: which plugins a company uses, where they come from, and what a newer version does that the one in use
 * does not.
 *
 * - Not there while the switch is off. An Owner says which plugins may be used, adds one from a file, decides about it, sees what its newer version does in a
 *   short line and in full, takes it over, and goes back to the older one. An Editor and a Viewer see nothing of the page.
 * - A repository and a marketplace: what is in them comes by itself, waits, is allowed and is forbidden.
 * - What cannot be taken says why in words, and nothing of it stays.
 * - Two tabs, no answer, a sign-in that ends.
 * - By keyboard alone at 360 px, in light and dark, and with 1,000 plugins on the list.
 * - On the page "Rule sets" the first few stand beside the sets.
 */
import { writeFile } from 'node:fs/promises'
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { pressUntilFocused } from './support/keys.ts'
import { gotoReady } from './support/load.ts'
import { signInAs, signInEnds } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { hookFiles, manyPlugins, pluginFile, pluginFiles, pluginRulesOn, putPlugin, sendPlugin } from './support/plugins.ts'
import { makeSet, ruleSetsOn } from './support/rule-sets.ts'
import { en } from './support/session-checks.ts'
import { clientOf, expect, test, type SpecsTeam } from './specs/support/specs-fixtures.ts'

const [ADMIN, EDITOR, VIEWER] = ['admin@acme.test', 'editor@acme.test', 'viewer@acme.test']
const words = (key: string, values?: Record<string, string | number>) => en(`web.settings.plugins.${key}`, values)
const settings = (team: SpecsTeam) => `/o/${team.orgSlug}/settings/plugins`
const card = (page: Page) => page.locator('section[aria-labelledby="settings-plugins"]')
const markets = (page: Page) => page.locator('section[aria-labelledby="settings-marketplaces"]')
const row = (page: Page, name: string) => card(page).locator(`[data-plugin="${name}"]`)
const standing = (page: Page, name: string) => row(page, name).locator('[data-plugin-standing]')
const dialog = (page: Page) => page.locator('dialog[open]')
const said = (page: Page) => card(page).locator('[data-plugins-said]')
const showPage = (page: Page, team: SpecsTeam) => gotoReady(page, settings(team), () => expect(card(page)).toBeVisible())
const on = (team: SpecsTeam) => pluginRulesOn(clientOf(team), { id: team.orgId, slug: team.orgSlug })
const listOf = async (team: SpecsTeam) => (await clientOf(team).call('orgPlugins.list', { params: { orgId: team.orgId } })).plugins
const TICKETS = (version: string) => pluginFiles('tickets', version, version === '2.0.0' ? {} : hookFiles('api.tickets.test'), 'Reads and writes tickets')
/** A picture for the issue, when `NEXGILE_PICTURES` names a folder. */
const picture = async (page: Page, name: string) => { 
  if (!process.env.NEXGILE_PICTURES) return
  const size = page.viewportSize()!
  await page.setViewportSize({ width: size.width, height: 1400 })
  await page.screenshot({ path: `${process.env.NEXGILE_PICTURES}/${name}.png` })
  await page.setViewportSize(size)
}

/** Opens "Add" and picks what comes: a file, a repository, a marketplace, or only a name that is forbidden. */
async function adds(page: Page, kind: 'file' | 'repository' | 'marketplace' | 'forbid'): Promise<void> {
  await card(page).locator('[data-plugin-add]').click()
  await dialog(page).locator(`[data-choice="what:${kind}"]`).check()
}
async function addsFile(page: Page, name: string, files: Record<string, string>): Promise<void> {
  await adds(page, 'file')
  await dialog(page).locator('input[type="file"]').setInputFiles(pluginFile(name, files))
  await dialog(page).locator('[data-plugin-add-submit]').click()
}

test('an Owner adds a plugin from a file, sees what its newer version does, takes it over and goes back', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  await gotoReady(page, `/o/${team.orgSlug}/settings/general`, () => expect(page.locator('main h1').first()).toBeVisible())
  await expect(page.locator('[data-settings-nav="plugins"]')).toHaveCount(0)

  await on(team)
  await showPage(page, team)
  await expect(card(page)).toContainText(words('empty'))
  await expect(card(page).locator('[data-segment="all"]')).toHaveAttribute('aria-pressed', 'true')
  await expectNoSeriousViolations(page)
  await picture(page, '01-empty')

  await card(page).locator('[data-segment="list"]').click()
  await expect(said(page)).toHaveText(words('said.which', { which: words('which.list') }))

  await addsFile(page, 'tickets', TICKETS('2.0.0'))
  // it is read and stands there with what it may do, and nobody has it before somebody says so
  await expect(dialog(page)).toContainText('tickets-go')
  await expect(dialog(page)).toContainText(words('detail.noneUsed'))
  await expect(dialog(page).locator('input[type="radio"]:checked')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await picture(page, '02-first-look')
  await dialog(page).getByRole('radio', { name: words('standing.recommended') }).check()
  await dialog(page).locator('[data-plugin-save]').dblclick()
  await expect(dialog(page)).toContainText(words('detail.isUsed'))
  await page.keyboard.press('Escape')
  await expect(standing(page, 'tickets')).toHaveAttribute('data-plugin-standing', 'recommended')
  await expect(row(page, 'tickets')).toContainText('2.0.0')

  // the newer one waits below it, with what it does that the one in use does not
  await addsFile(page, 'tickets', TICKETS('2.1.0'))
  await expect(dialog(page)).toContainText('api.tickets.test')
  await picture(page, '03-newer-in-the-dialog')
  await page.keyboard.press('Escape')
  const news = row(page, 'tickets').locator('[data-plugin-news]')
  await expect(news).toContainText('tickets 2.1.0')
  await expect(news).toContainText('New: 1 hook, program node, address api.tickets.test')
  await expect(row(page, 'tickets')).toContainText('tickets 2.0.0')
  expect((await listOf(team))[0]).toMatchObject({ name: 'tickets', used: { version: '2.0.0' }, news: { version: '2.1.0' } })
  await expectNoSeriousViolations(page)
  await picture(page, '04-newer-on-the-list')

  await row(page, 'tickets').locator('[data-plugin-take-over]').click()
  await expect(dialog(page)).toContainText('PostToolUse')
  await expectNoSeriousViolations(page)
  await picture(page, '05-take-over')
  await dialog(page).locator('button[type="submit"]').dblclick()
  await expect(said(page)).toHaveText(words('said.used', { name: 'tickets', version: '2.1.0' }))
  await expect(news).toHaveCount(0)
  expect((await listOf(team))[0]).toMatchObject({ used: { version: '2.1.0' }, news: null })

  // and back
  await row(page, 'tickets').locator('[data-plugin-open]').click()
  await dialog(page).locator('[data-plugin-use="1"]').click()
  await expect(dialog(page).last()).toContainText(words('use.oldTitle', { name: 'tickets', version: '2.0.0' }))
  await dialog(page).last().locator('button[type="submit"]').click()
  await expect.poll(async () => (await listOf(team))[0]?.used?.version).toBe('2.0.0')
  // the question goes a moment after the server has done it, and Escape is for the window behind it
  await expect(dialog(page)).toHaveCount(1)
  await picture(page, '06-back-again')
  await page.keyboard.press('Escape')

  // only a name, and what is taken from the list
  await adds(page, 'forbid')
  await dialog(page).locator('[data-plugin-name]').fill('Shady Plugin')
  await dialog(page).locator('[data-plugin-add-submit]').click()
  await expect(dialog(page)).toContainText(words('problem.name'))
  await dialog(page).locator('[data-plugin-name]').fill('shady-plugin')
  await dialog(page).locator('[data-plugin-add-submit]').click()
  await expect(said(page)).toHaveText(words('said.forbidden', { name: 'shady-plugin' }))
  await expect(standing(page, 'shady-plugin')).toHaveAttribute('data-plugin-standing', 'forbidden')
  await row(page, 'shady-plugin').locator('[data-plugin-open]').click()
  await dialog(page).locator('[data-plugin-remove]').click()
  await expect(dialog(page).last()).toContainText(words('remove.forbiddenText'))
  await dialog(page).last().locator('button[type="submit"]').click()
  await expect(row(page, 'shady-plugin')).toHaveCount(0)

  // an Admin has the same page; an Editor and a Viewer have none, and the platform says so too
  await showPage(team.people[ADMIN]!.page, team)
  await expect(row(team.people[ADMIN]!.page, 'tickets')).toBeVisible()
  for (const email of [EDITOR, VIEWER]) {
    const theirs = team.people[email]!
    await gotoReady(theirs.page, `/o/${team.orgSlug}/settings/general`, () => expect(theirs.page.locator('main h1').first()).toBeVisible())
    await expect(theirs.page.locator('[data-settings-nav="plugins"]')).toHaveCount(0)
    expect((await theirs.page.request.get(`/api/v1/orgs/${team.orgId}/plugins`)).status()).toBe(403)
  }
})

test('a marketplace and a repository: what is in them comes by itself, waits, is allowed and is forbidden', async ({ page, browser, specsTeam, fakeGithub, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of (?:400|409|422)/)
  const team = await specsTeam(browser, [])
  await on(team)
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['hello-world', 'specs-demo'] })
  const [shop, single] = repositories as [(typeof repositories)[number], (typeof repositories)[number]]
  const under = (folder: string, files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([path, text]) => [`${folder}/${path}`, text]))
  const lists = (...names: string[]) => ({ '.claude-plugin/marketplace.json': JSON.stringify({ name: 'team-tools', owner: { name: 'The team' }, plugins: names.map((name) => ({ name, source: `./plugins/${name}` })) }) })
  await fakeGithub.pushCommit(shop.fullName, { ...lists('style', 'deploy', 'lost'), ...under('plugins/style', pluginFiles('style')), ...under('plugins/deploy', pluginFiles('deploy', '1.0.0', hookFiles('deploy.tools.test'))) }, 'A marketplace of the team')
  await fakeGithub.pushCommit(single.fullName, under('tools/notes', pluginFiles('notes', '0.3.0')), 'A plugin in a folder')
  const connected = (await clientOf(team).call('repositories.list', { params: { orgId: team.orgId }, query: { limit: 100 } })).items
  const at = (fullName: string) => connected.find((one) => one.fullName === fullName)!.htmlUrl

  await showPage(page, team)
  await markets(page).locator('[data-market-add]').click()
  await dialog(page).locator('[data-plugin-address]').fill(at(single.fullName))
  await dialog(page).locator('[data-plugin-add-submit]').click()
  await expect(dialog(page)).toContainText(words('problem.noMarketplace'))
  await dialog(page).locator('[data-plugin-address]').fill(at(shop.fullName))
  await expectNoSeriousViolations(page)
  await dialog(page).locator('[data-plugin-add-submit]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(markets(page).locator('[data-market="team-tools"]')).toBeVisible()
  // without a look of the person at it: the page follows while it is read
  await expect(markets(page).locator('[data-market-state="read"]')).toContainText('2 plugins', { timeout: 30_000 })
  await expect(markets(page).locator('[data-market-left-out="1"]')).toBeVisible()
  await expect(standing(page, 'style')).toHaveAttribute('data-plugin-standing', 'waits')
  await expect(standing(page, 'deploy')).toHaveAttribute('data-plugin-standing', 'waits')
  await markets(page).locator('[data-market-left-out] summary').click()
  await expect(markets(page).locator('[data-market-left-out]')).toContainText('lost')
  await expectNoSeriousViolations(page)
  await picture(page, '10-marketplace')

  // one is decided by hand, and the rest with the marketplace
  await row(page, 'deploy').locator('[data-plugin-decide]').click()
  await expect(dialog(page)).toContainText('deploy.tools.test')
  await dialog(page).getByRole('radio', { name: words('standing.forbidden') }).check()
  await dialog(page).locator('[data-plugin-save]').click()
  await expect(dialog(page).locator('[data-plugin-said]')).not.toBeEmpty()
  await page.keyboard.press('Escape')
  await markets(page).locator('[data-market-allow]').click()
  await dialog(page).locator('button[type="submit"]').click()
  await expect(standing(page, 'style')).toHaveAttribute('data-plugin-standing', 'allowed')
  await expect(standing(page, 'deploy')).toHaveAttribute('data-plugin-standing', 'forbidden')

  // a newer one and a new plugin come with the next look, and wait
  await fakeGithub.pushCommit(shop.fullName, { ...lists('style', 'deploy', 'lost', 'tests'), ...under('plugins/style', pluginFiles('style', '1.1.0', hookFiles('style.tools.test'))), ...under('plugins/tests', pluginFiles('tests')) }, 'More of it')
  await markets(page).locator('[data-market-look]').click()
  await expect(row(page, 'style').locator('[data-plugin-news]')).toContainText('style.tools.test', { timeout: 30_000 })
  await expect(standing(page, 'tests')).toHaveAttribute('data-plugin-standing', 'waits')
  await expect(row(page, 'style')).toContainText('style 1.0.0')
  expect((await listOf(team)).find(({ name }) => name === 'style')).toMatchObject({ used: { version: '1.0.0' }, news: { version: '1.1.0' } })

  // only those of this marketplace, and back to all
  await adds(page, 'repository')
  await dialog(page).locator('[data-plugin-address]').fill(`${at(single.fullName)}/tree/main/tools/notes`)
  await dialog(page).locator('[data-plugin-add-submit]').click()
  await expect(dialog(page)).toContainText('notes-go', { timeout: 20_000 })
  await dialog(page).getByRole('radio', { name: words('standing.everybody') }).check()
  await dialog(page).locator('[data-plugin-save]').click()
  await expect(dialog(page)).toContainText(words('detail.isUsed'))
  await picture(page, '11-from-a-repository')
  await page.keyboard.press('Escape')
  await markets(page).locator('[data-market-show]').click()
  await expect(row(page, 'notes')).toHaveCount(0)
  await expect(row(page, 'tests')).toBeVisible()
  await card(page).getByRole('button', { name: words('show.allMarketplaces') }).click()
  await expect(row(page, 'notes')).toBeVisible()
  await expect(standing(page, 'notes')).toHaveAttribute('data-plugin-standing', 'everybody')

  // forbidden: all of it
  await markets(page).locator('[data-market-forbid]').click()
  await dialog(page).locator('button[type="submit"]').click()
  for (const name of ['style', 'deploy', 'tests']) await expect(standing(page, name)).toHaveAttribute('data-plugin-standing', 'forbidden')
  await expect(standing(page, 'notes')).toHaveAttribute('data-plugin-standing', 'everybody')
  await picture(page, '12-marketplace-forbidden')
  // one of it alone is not allowed while its marketplace is forbidden, and that is said
  await row(page, 'style').locator('[data-plugin-open]').click()
  await dialog(page).getByRole('radio', { name: words('standing.allowed') }).check()
  await dialog(page).locator('[data-plugin-save]').click()
  await expect(dialog(page)).toContainText(words('problem.marketplaceForbidden'))
  await page.keyboard.press('Escape')
  // removed: what somebody said about one of them stays, the others go
  await markets(page).locator('[data-market-remove]').click()
  await dialog(page).locator('button[type="submit"]').click()
  await expect(markets(page).locator('[data-market]')).toHaveCount(0)
  await expect(row(page, 'tests')).toHaveCount(0)
  await expect(standing(page, 'deploy')).toHaveAttribute('data-plugin-standing', 'forbidden')
})

test('what cannot be taken says why, two people at once, no answer, and a sign-in that ends', async ({ page, browser, specsTeam, consoleGuard }, testInfo) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of (?:400|401|404|409|413|415|422|500)|net::ERR_/)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }])
  await on(team)
  await showPage(page, team)
  const problem = () => dialog(page).getByRole('alert')
  const send = () => dialog(page).locator('[data-plugin-add-submit]').click()
  await adds(page, 'file')
  await send()
  await expect(dialog(page)).toContainText(words('add.noFile'))
  const large = testInfo.outputPath('large.tar')
  await writeFile(large, Buffer.alloc(80 * 1024 * 1024))
  const wrong: Array<[string, string | { name: string; mimeType: string; buffer: Buffer }, string | RegExp]> = [
    ['no archive', { name: 'notes.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') }, words('problem.noArchive')],
    ['empty', { name: 'empty.zip', mimeType: 'application/zip', buffer: Buffer.alloc(0) }, words('add.emptyFile')],
    ['80 MB', large, /This file has 80\.0\sMB/],
    ['no plugin', pluginFile('x', { 'readme.md': 'Nothing here' }), words('problem.noPlugin')],
    ['a key in it', pluginFile('keys', pluginFiles('keys', '1.0.0', { 'commands/send.md': `Use the key AKIA${'QYLPMN5HHHFPZAM2'} to send\n` })), /commands\/send\.md/],
  ]
  for (const [what, file, says] of wrong) {
    await dialog(page).locator('input[type="file"]').setInputFiles(file)
    await send()
    await expect(dialog(page), what).toContainText(says, { timeout: 20_000 })
  }
  await expectNoSeriousViolations(page)
  await picture(page, '20-a-key-in-it')
  await dialog(page).locator('[data-choice="what:repository"]').check()
  for (const [address, says] of [['', 'problem.noAddress'], ['what is this', 'problem.noAddress'], ['https://me:word@github.com/acme/tools', 'problem.password'], ['https://10.0.0.7/acme/tools', 'problem.ownNetwork']] as const) {
    await dialog(page).locator('[data-plugin-address]').fill(address)
    await send()
    await expect(dialog(page), address).toContainText(words(says), { timeout: 20_000 })
  }
  await page.keyboard.press('Escape')
  expect(await listOf(team)).toEqual([])

  // a name that is taken by one of another place, and the way to it
  const client = clientOf(team)
  await client.call('orgPlugins.forbid', { params: { orgId: team.orgId }, body: { name: 'tickets' } })
  await sendPlugin(client, { id: team.orgId }, 'style', pluginFiles('style'))
  await showPage(page, team)
  await adds(page, 'forbid')
  await dialog(page).locator('[data-plugin-name]').fill('style')
  await send()
  await expect(dialog(page)).toContainText(words('problem.nameTaken'))
  await dialog(page).locator('[data-plugin-there]').click()
  await expect(dialog(page)).toContainText('style-go')

  // an Admin is faster
  const style = (await listOf(team)).find(({ name }) => name === 'style')!
  await clientOf(team, team.people[ADMIN]!).call('orgPlugins.update', { params: { orgId: team.orgId, pluginId: style.id }, body: { standing: 'forbidden', expectedVersion: style.revision } })
  await dialog(page).getByRole('radio', { name: words('standing.allowed') }).check()
  await dialog(page).locator('[data-plugin-save]').click()
  await expect(problem()).toHaveText(words('problem.changedMeanwhile'))
  await expect(standing(page, 'style')).toHaveAttribute('data-plugin-standing', 'forbidden')
  await dialog(page).getByRole('radio', { name: words('standing.allowed') }).check()
  await dialog(page).locator('[data-plugin-save]').click()
  await expect(standing(page, 'style')).toHaveAttribute('data-plugin-standing', 'allowed')
  await page.keyboard.press('Escape')

  // no connection, a failure, a slow answer: one sentence, what was picked stays, and pressed twice it is one request
  const post = /\/plugins\/forbidden$/
  await adds(page, 'forbid')
  await dialog(page).locator('[data-plugin-name]').fill('another-one')
  for (const answer of ['500', 'offline'] as const) {
    await page.route(post, (route) => (answer === '500' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x' } }) }) : route.abort('internetdisconnected')))
    await send()
    await expect(problem()).toBeVisible()
    await expect(dialog(page).locator('[data-plugin-name]')).toHaveValue('another-one')
    await page.unroute(post)
  }
  let sent = 0
  let goOn!: () => void
  const held = new Promise<void>((resolve) => { goOn = resolve })
  await page.route(post, async (route) => { sent += 1; await held; return route.fallback() })
  await send()
  await dialog(page).locator('[data-plugin-add-submit]').click({ force: true })
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeVisible()
  goOn()
  await expect(standing(page, 'another-one')).toHaveAttribute('data-plugin-standing', 'forbidden')
  expect(sent).toBe(1)
  await page.unroute(post)

  // what holds in general is saved without a button, so a slow answer is said there
  const which = /\/plugin-rules$/
  const held2 = new Promise<void>((resolve) => { goOn = resolve })
  await page.route(which, async (route) => { await held2; return route.fallback() })
  await card(page).locator('[data-segment="list"]').click()
  await expect(card(page).locator('[data-plugins-saving]')).toHaveText(en('web.settings.network.saving'))
  await expect(card(page).locator('[data-plugins-which]')).toHaveAttribute('data-plugins-which', 'all')
  goOn()
  await expect(card(page).locator('[data-plugins-which]')).toHaveAttribute('data-plugins-which', 'list')
  await expect(card(page).locator('[data-plugins-saving]')).toBeEmpty()
  await page.unroute(which)

  await adds(page, 'repository')
  const typed = 'https://github.com/acme/a-long-address-of-a-repository'
  await dialog(page).locator('[data-plugin-address]').fill(typed)
  await signInEnds(page, dialog(page).locator('[data-plugin-add-submit]'))
  await signInAs(page, team.owner.email, settings(team))
  await expect(page.locator('[data-kept-typing] [data-kept-words]').filter({ hasText: typed })).toBeVisible()
  expect((await listOf(team)).map(({ name }) => name).sort()).toEqual(['another-one', 'style', 'tickets'])
})

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true })

  test('by keyboard alone at 360 px, in light and dark', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [])
    await on(team)
    const client = clientOf(team)
    const org = { id: team.orgId }
    await putPlugin(client, org, 'tickets', 'recommended', TICKETS('2.0.0'))
    await putPlugin(client, org, 'a-plugin-with-a-name-that-is-as-long-as-the-name-of-one-may-be64', 'everybody')
    await sendPlugin(client, org, 'tickets', TICKETS('2.1.0'))
    await sendPlugin(client, org, 'notes', pluginFiles('notes', null))
    await page.setViewportSize({ width: 360, height: 740 })
    await showPage(page, team)
    /** Nothing reaches past the edge, a thumb hits everything, and both themes can be read. */
    const isGood = async (parts: readonly Locator[]) => {
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme })
        for (const part of parts) {
          await part.scrollIntoViewIfNeeded()
          expect({ colorScheme, ...(await onPhone(page)) }).toEqual({ colorScheme, wide: [], small: [] })
        }
        await expectNoSeriousViolations(page)
      }
    }
    await isGood([card(page).locator('h2').first(), row(page, 'tickets'), markets(page).locator('[data-market-add]')])
    await picture(page, '30-phone')
    await pressUntilFocused(row(page, 'tickets').locator('[data-plugin-take-over]'), 'Tab', 60)
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toContainText('api.tickets.test')
    await isGood([dialog(page).locator('button[type="submit"]')])
    await picture(page, '31-phone-take-over')
    await pressUntilFocused(dialog(page).locator('button[type="submit"]'), 'Tab', 10)
    await page.keyboard.press('Enter')
    await expect(said(page)).toHaveText(words('said.used', { name: 'tickets', version: '2.1.0' }))
    await pressUntilFocused(row(page, 'tickets').locator('[data-plugin-open]'), 'Tab', 60)
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toContainText(words('detail.versions'))
    await isGood([dialog(page).locator('h2').first(), dialog(page).locator('[data-plugin-version="1"]')])
    await picture(page, '32-phone-plugin')
    await page.keyboard.press('Escape')
    await expect(row(page, 'tickets').locator('[data-plugin-open]')).toBeFocused()
    await pressUntilFocused(card(page).locator('[data-plugin-add]'), 'Shift+Tab', 60)
    await page.keyboard.press('Enter')
    for (const kind of ['file', 'repository', 'marketplace', 'forbid'] as const) {
      await expect(dialog(page).locator(`[data-choice="what:${kind}"]`)).toBeFocused()
      await expect(dialog(page).locator(`[data-choice="what:${kind}"]`)).toBeChecked()
      await isGood([dialog(page).locator('[data-plugin-add-submit]')])
      if (kind !== 'forbid') await page.keyboard.press('ArrowDown')
    }
    await picture(page, '33-phone-add')
    await pressUntilFocused(dialog(page).locator('[data-plugin-name]'), 'Tab', 5)
    await page.keyboard.type('shady')
    await page.keyboard.press('Enter')
    await expect(standing(page, 'shady')).toHaveAttribute('data-plugin-standing', 'forbidden')
  })
})

test('@speed a thousand plugins: found within a second, and the next page comes', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  await on(team)
  await putPlugin(clientOf(team), { id: team.orgId }, 'tickets', 'recommended', TICKETS('2.0.0'))
  await manyPlugins({ id: team.orgId }, 'tickets', 999)
  await page.setViewportSize({ width: 1440, height: 900 })
  await showPage(page, team)
  await expect(card(page).locator('[data-chip="everybody"]')).toBeVisible()
  await expect(card(page).locator('[data-plugin]')).toHaveCount(50)
  await isGoodWide(page)
  await picture(page, '34-a-thousand')
  const took: number[] = []
  for (let n = 0; n < 20; n++) {
    const wanted = `plugin-0${100 + n * 7}`
    const from = performance.now()
    await card(page).getByRole('searchbox').fill(wanted)
    await expect(row(page, wanted)).toBeVisible()
    await expect(card(page).locator('[data-plugin]')).toHaveCount(1)
    took.push(performance.now() - from)
  }
  if (await budgetCounts(page)) expect(percentile(took, 95)).toBeLessThan(1_000)
  await card(page).getByRole('searchbox').fill('')
  await expect(card(page).locator('[data-plugin]')).toHaveCount(50)
  await card(page).locator('[data-plugins-more]').click()
  // the last row of the first page comes once more with the second, which shows whether one before it was taken away
  await expect(card(page).locator('[data-plugin]')).toHaveCount(99)
})
const isGoodWide = async (page: Page) => { expect((await onPhone(page)).wide).toEqual([]); await expectNoSeriousViolations(page) }

test('beside the sets of rules stand the first few, with the same way to take over', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const org = { id: team.orgId, slug: team.orgSlug }
  const sets = `/o/${team.orgSlug}/settings/rule-sets`
  const client = clientOf(team)
  await ruleSetsOn(org)
  await makeSet(client, org, { name: 'Strict', rules: { mode: 'ask' } })
  await gotoReady(page, sets, () => expect(page.locator('[data-rule-set]').first()).toBeVisible())
  await expect(card(page)).toHaveCount(0)

  await on(team)
  for (const [name, standing] of [['tickets', 'recommended'], ['house-style', 'everybody'], ['deploy', 'forbidden'], ['notes', 'allowed'], ['tests', 'allowed'], ['words', 'allowed']] as const) await putPlugin(client, org, name, standing, name === 'tickets' ? TICKETS('2.0.0') : pluginFiles(name))
  await sendPlugin(client, org, 'tickets', TICKETS('2.1.0'))
  await gotoReady(page, sets, () => expect(row(page, 'tickets')).toBeVisible())
  await expect(card(page).locator('[data-plugin]')).toHaveCount(5)
  await isGoodWide(page)
  await picture(page, '40-beside-the-sets')
  await row(page, 'tickets').locator('[data-plugin-take-over]').click()
  await dialog(page).locator('button[type="submit"]').click()
  await expect(said(page)).toHaveText(words('said.used', { name: 'tickets', version: '2.1.0' }))
  await card(page).locator('[data-plugins-whole]').click()
  await expect(page).toHaveURL(new RegExp(`${settings(team)}$`))
  await expect(card(page).locator('[data-plugin]')).toHaveCount(6)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await picture(page, '41-phone-dark')
})
