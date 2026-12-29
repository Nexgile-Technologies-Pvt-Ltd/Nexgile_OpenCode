/**
 * QAL-2 (#1955) on the local stack: the access to the repository ends in the middle. The GitHub App is taken away from the repository, comes
 * back, is suspended and is let in again, while a project has fifteen differences between its code and its documents.
 *
 * - Nothing that waits goes away, and no page says that code and documents agree, or that no repository is connected.
 * - Each page says which repository, why and since when; who can repair it has the link, everybody else reads who can.
 * - A difference can be answered meanwhile. When the access is back the words are gone and everything goes on.
 */
import type { Page } from '@playwright/test'
import type { DifferenceOverview } from '@nexgile/platform-client'
import { BEHIND, behindTheCode, sideways, wellMade } from './support/differences.ts'
import { clientOf, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const PLACES = BEHIND.length + 2
const unread = (page: Page) => page.locator('main [data-unread-repositories]')
const list = (page: Page) => page.locator('[data-differences-ready]')

test('QAL-2: while the app may not read the repository, nothing goes away and every page says so; it goes on when the access is back', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const app = await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })
  const installation = app.githubInstallationId
  const shop = await behindTheCode(team, fakeGithub, { [EDITOR]: 'editor' }, { repository: app.repositories[0]! })
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: shop.project.id }
  const overview = (): Promise<DifferenceOverview> => client.call('specs.differences.overview', { params, query: { show: 'waiting' } })
  const whyNow = async () => (await client.call('specs.repositories.list', { params, query: {} })).items.map((r) => r.unread?.why ?? null)
  const say = async (event: string, why: string | null) => {
    await fakeGithub.sendWebhook(event, undefined, { installation })
    await expect.poll(whyNow, { timeout: 60_000 }).toEqual([why])
  }
  const { page } = team.owner
  const { page: eddie } = team.people[EDITOR]!
  const root = specsPaths.project(team.orgSlug, 'SHOP')
  const open = (who: Page, path: string, shown: ReturnType<Page['locator']>) => openShown(who, team, `${root}${path}`, shown)
  await page.setViewportSize({ width: 1440, height: 900 })
  const name = (await overview()).checked!.repository!

  await open(page, '/differences', list(page))
  await expect(list(page)).toHaveAttribute('data-differences', String(PLACES))
  await expect(unread(page)).toHaveCount(0)

  await test.step('the app is taken away from the repository', async () => {
    await say('installation_repositories.removed', 'removed')
    await open(page, '/differences', list(page))
    await expect(list(page)).toHaveAttribute('data-differences', String(PLACES))
    await expect(unread(page).locator('[data-unread-why="removed"]')).toHaveText(new RegExp(`^${name} left its Git connection today at \\d{1,2}:\\d{2}`))
    await expect(unread(page).locator('[data-unread-means]')).toHaveText('What stands here about its code is from the last time Nexgile could read it.')
    await expect(unread(page).locator('[data-unread-repair]')).toHaveAttribute('href', `/o/${team.orgSlug}/settings/git`)
    await expect(unread(page).locator('[data-unread-take-out]')).toHaveAttribute('href', `${root}/settings/repositories`)
    await wellMade(page)
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await sideways(page)).toBeLessThanOrEqual(0)
    await wellMade(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    // who cannot repair it reads who can
    await open(eddie, '/differences', list(eddie))
    await expect(unread(eddie).locator('[data-unread-ask]')).toHaveText('An owner or admin can repair this in Settings, Git.')
    await expect(unread(eddie).getByRole('link')).toHaveCount(0)
  })

  await test.step('a difference keeps both its sides, says that the code is from before, and can be answered', async () => {
    const { items } = await overview()
    const number = items.find((d) => d.group === 'designs')!.number
    await open(page, `/differences/${number}`, page.locator('[data-difference-side="code"]'))
    await expect(page.locator('[data-difference-side="code"] [data-difference-unread="removed"]')).toHaveText('Nexgile cannot read this repository now. The code said this when it was read last.')
    await expect(page.locator('[data-difference-side="code"] [data-difference-says="code"]')).not.toBeEmpty()
    await expect(page.locator('main')).not.toContainText('Only one side is still there')
    await wellMade(page)
    const all = items.map(({ number, version }) => ({ number, version }))
    expect((await client.call('specs.differences.decideTogether', { params, body: { answer: 'code_wrong', differences: all } })).done).toHaveLength(PLACES)
  })

  await test.step('nothing waits any more: nobody says that both agree', async () => {
    await open(page, '/differences', page.locator('[data-differences-unknown]'))
    await expect(page.locator('[data-differences-unknown]')).toHaveText(/^Nobody can say now whether code and documents say the same\. Last checked today at \d{1,2}:\d{2}/)
    await expect(page.locator('[data-differences-same], [data-differences-no-code]')).toHaveCount(0)
    await expect(unread(page)).toHaveCount(1)
    await wellMade(page)
  })

  await test.step('the pages about the code do not say that no repository is connected', async () => {
    for (const path of ['/unused-code', '/uses', '/old-system']) {
      await open(page, path, unread(page))
      await expect(unread(page).locator('[data-unread-why]')).toContainText(name)
      await expect(page.locator('[data-config-no-repository], [data-uses-no-repository]')).toHaveCount(0)
      await wellMade(page)
    }
    await open(page, '/settings/repositories', page.locator('[data-repository-unread="removed"]'))
    await expect(page.locator('[data-repository-unread]')).toHaveText('No longer in its Git connection')
  })

  await test.step('the access is back: the words are gone', async () => {
    await say('installation_repositories.added', null)
    // they were answered while the code could not be read, and the code still has to change: nobody says that both agree
    await open(page, '/differences', page.locator('[data-differences-to-put-right]'))
    await expect(page.locator('[data-differences-to-put-right]')).toHaveAttribute('data-differences-to-put-right', String(PLACES))
    await expect(unread(page)).toHaveCount(0)
    await open(page, '/old-system', page.locator('main h1'))
    await expect(unread(page)).toHaveCount(0)
  })

  await test.step('the app is suspended, and let in again', async () => {
    await say('installation.suspend', 'suspended')
    await open(page, '/differences', page.locator('[data-differences-unknown]'))
    await expect(unread(page).locator('[data-unread-why="suspended"]')).toHaveText(new RegExp(`^The GitHub App was suspended on GitHub today at .*, so ${name} cannot be read\\.$`))
    await expect(unread(page).locator('[data-unread-take-out]')).toHaveCount(0)
    for (const [who, words] of [[page, 'The GitHub App is suspended on GitHub, so it cannot be read'], [eddie, 'The GitHub App is suspended on GitHub, so it cannot be read']] as const) {
      await open(who, '/settings/repositories', who.locator('[data-repository-unread="suspended"]'))
      await expect(who.locator('[data-repository-unread]')).toHaveText(words)
      // nobody read it yet, and the next question does not read it either: neither is promised, and there is nothing to press
      await expect(who.locator('[data-repositories-settings]')).not.toContainText('The agent reads it with the next question')
      await expect(who.getByRole('button', { name: 'Read it now' })).toHaveCount(0)
    }
    await expect(page.locator('[data-repositories-repair]').getByRole('link', { name: 'Open the Git settings' })).toHaveAttribute('href', `/o/${team.orgSlug}/settings/git`)
    await expect(eddie.locator('[data-repositories-repair]')).toHaveText('An owner or admin can repair this in Settings, Git.')
    await expect(eddie.locator('[data-repositories-repair]').getByRole('link')).toHaveCount(0)
    await wellMade(page)
    await wellMade(eddie)
    await say('installation.unsuspend', null)
    await open(page, '/settings/repositories', page.locator('[data-repository-name], [data-repositories-settings]').first())
    await expect(page.locator('[data-repository-unread], [data-repositories-repair]')).toHaveCount(0)
  })
})
