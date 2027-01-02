/**
 * KNW-1: who sees what on the new Knowledge page, files that need somebody, connected systems, many files, slow answers and small screens
 * (a fresh organisation per test).
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import {
  addFiles, aboutOf, barAction, barTitle, DESK, dialogOf, expectLines, fileOf, fixture, folderPageOf, giveName, homeOf, knowledgeShop, linesOf, md, menuOf, noWiderThanScreen, openRowMenu, READ_MS, rowAction, rowOf, stripOf,
  type KnowledgeShop,
} from './support/knowledge-shop.ts'
import { clientOf, createSpec, expect, openShown, reloadShown, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ADMIN = 'admin@acme.test'
/** What the server says of the files; the parts of the app itself have the word in their addresses too. */
const ANSWERS = /\/api\/.*\/knowledge/
const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const start = async (page: Page, team: SpecsTeam, shop: KnowledgeShop) => {
  await page.setViewportSize(DESK)
  await openShown(page, team, shop.path, homeOf(page))
}
const signOf = (page: Page, name: string) => rowOf(page, name).locator('.tree-sign')
const only = (page: Page) => page.locator('[data-tree-only]')
/** What the middle says that somebody has to do. */
const needsOf = (page: Page) => homeOf(page).locator('section').filter({ has: page.getByRole('heading', { name: 'Needs somebody' }) })

test('files that need somebody: one sign, the reason on their page, what to do, and a filter for each kind', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of 409/)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  await start(page, team, shop)
  const contacts = 'Name,E-Mail\nAnna Brandtner,anna.brandtner@web-post.net\nMaja van der Meulen,maja.meulen@web-post.net\n'
  const files = [
    md('Fine.md'),
    { name: 'locked.pdf', mimeType: 'application/pdf', buffer: fixture('locked/rate-limits.pdf', '').buffer },
    { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nthis is no document\n') },
    { name: 'contacts.csv', mimeType: 'text/csv', buffer: Buffer.from(contacts) },
    // a made-up key in the form of a real one
    md('keys.md', `The key is AKIA${'Z7Q2M4X8K5T9W3B6'}.`),
  ]
  await addFiles(page, files)

  await test.step('what became of them stands in one box, and each has one sign', async () => {
    await expect(page.locator('[data-knowledge-added-without-text]')).toHaveAttribute('data-knowledge-added-without-text', '4')
    await expectLines(page, ['Ours', '  broken.pdf [Could not be read]', '  contacts.csv [Personal data to decide about]', '  Fine.md', '  keys.md [Holds a secret]', '  locked.pdf [Could not be read]'])
    await expectNoSeriousViolations(page)
    await page.getByRole('button', { name: 'See why: broken.pdf' }).click()
    await expect(barTitle(page)).toHaveText('broken.pdf')
    // the reason stays in sight until somebody closes it
    await expect(stripOf(page)).toContainText('5 files added.')
    await page.locator('[data-knowledge-added-close]').click()
    await expect(page.locator('[data-knowledge-added]')).toHaveCount(0)
    await expect(barTitle(page)).toBeFocused()
  })

  await test.step('it could not be read: why, and once more', async () => {
    await expect(page.locator('[data-bar-part="state"]')).toHaveText('Could not be read')
    await expect(fileOf(page).locator('[data-knowledge-reason]')).toContainText('The file could not be converted to text.')
    await barAction(page, 'Read it again')
    // it says the same before and after, so what is looked at first is that it is being read
    await expect.poll(() => fileOf(page).getAttribute('data-knowledge-file-status'), { intervals: [50] }).toBe('processing')
    await expect(fileOf(page)).toHaveAttribute('data-knowledge-file-status', 'failed', { timeout: READ_MS })
    await expect(signOf(page, 'broken.pdf')).toHaveAttribute('title', 'Could not be read')
    await openRowMenu(page, 'broken.pdf')
    // while it is read once more there is nothing to try again: the line comes back with the answer
    await expect.poll(() => menuOf(page), { timeout: READ_MS }).toEqual(['Read it again', 'Rename', 'Move…', 'Make a copy', 'Move up', 'Move down', 'Move under the one before', 'Move one level up', 'Delete', 'Open in a new tab'])
    await page.keyboard.press('Escape')
  })

  await test.step('it wants a password: a wrong one is told, the right one opens it', async () => {
    await rowOf(page, 'locked.pdf').getByRole('link').click()
    await expect(fileOf(page).locator('[data-knowledge-reason]')).toContainText('This file needs a password to open')
    const enter = async (password: string) => {
      await fileOf(page).locator('[data-knowledge-password-ask]').click()
      await page.locator('[data-knowledge-password]').fill(password)
      await page.keyboard.press('Enter')
    }
    await enter('walnut-77')
    await expect(fileOf(page).locator('[data-knowledge-reason]')).toContainText('The password was not right', { timeout: READ_MS })
    await enter('maple-42')
    await expect(fileOf(page)).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: READ_MS })
    await expect(fileOf(page)).toContainText('600 requests a minute')
    await expect(signOf(page, 'locked.pdf')).toHaveCount(0)
  })

  await test.step('the middle counts what waits, and leads to those files alone', async () => {
    await page.getByRole('link', { name: 'Knowledge', exact: true }).click()
    await expect(needsOf(page)).toContainText('1 file could not be read')
    await expect(needsOf(page)).toContainText('1 file with personal data waits for a decision')
    await needsOf(page).getByText('1 file was not taken, because it holds a secret').click()
    await expect(only(page)).toHaveValue('secret')
    await expectLines(page, ['keys.md [Holds a secret]'])
    await rowOf(page, 'keys.md').getByRole('link').click()
    await expect(fileOf(page).locator('[data-knowledge-reason]')).toContainText('looks like a secret')
    await expect(fileOf(page)).not.toContainText('AKIA')
  })

  await test.step('personal data: decided on the page of the file', async () => {
    await only(page).selectOption('personal_data')
    await rowOf(page, 'contacts.csv').getByRole('link').click()
    await expect(fileOf(page).locator('[data-personal-data-words]')).toContainText('Not stored yet')
    await fileOf(page).locator('[data-personal-data-decide]').click()
    await page.locator('[data-settings-dialog="personal-data"] [data-personal-data-store]').click()
    await expect(fileOf(page)).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: READ_MS })
    await expect(fileOf(page)).not.toContainText('anna.brandtner')
    // nothing is left of this kind: the filter says so, and goes away with its cross
    await expect(page.locator('[data-tree-found]')).toHaveText('Nothing matches.')
    await page.locator('[data-tree-filter-button]').click()
    await expectLines(page, ['Ours', '  broken.pdf [Could not be read]', '  contacts.csv', '  Fine.md', '  keys.md [Holds a secret]', '  locked.pdf'])
  })
})

test('who may only read, a file for one person, and the same people on a phone', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  // the file that a colleague may not see
  consoleGuard.allow(/\/knowledge\/[0-9a-f-]{36}/)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const shop = await knowledgeShop(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
  const client = clientOf(team)
  const tag = randomUUID().slice(0, 8)
  const space = { key: `K${tag.toUpperCase()}`, name: `Board ${tag}` }
  for (const [command, body] of [['space', { space: space.key, name: space.name }], ['page', { space: space.key, title: `Merger ${tag}`, body: `<p>The zanzibar${tag} offer is 74 euros.</p>` }]] as const) {
    const made = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify({ product: 'cloud', ...body }) })
    expect(made.ok).toBe(true)
  }
  await client.call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'confluence_cloud', name: 'Wiki', address: 'https://fabrikam.atlassian.net/wiki', credential: { token: 'made-up-confluence-cloud-token' }, places: [] } })
  await setFlag('specs.knowledge_connected_sources', '--allow-org', team.orgSlug)
  await expect.poll(async () => (await client.call('flags.org', { params: { orgId: team.orgId } })).flags['specs.knowledge_connected_sources'], { timeout: 30_000 }).toBe(true)
  await start(page, team, shop)
  await addFiles(page, [md('For all.md')])

  await test.step('a system is connected from the button of the tree, for one person', async () => {
    // while no system is connected the start page does not speak of them
    await expect(page.locator('[data-knowledge-systems]')).toHaveCount(0)
    await page.locator('[data-tree-add-button]').click()
    await page.locator('[data-tree-add="connect"]').click()
    await expect(page.locator('[data-knowledge-connect-page]')).toBeVisible()
    await expect(page.locator('[data-knowledge-connect-page] [data-knowledge-systems-connect]')).toBeVisible()
    await expect(barTitle(page)).toHaveText('Connect a system')
    await expectNoSeriousViolations(page)
    await page.locator('[data-knowledge-connect]').click()
    const spaces = page.locator('[data-place-picker="space"]')
    await spaces.getByRole('searchbox').fill(space.key)
    await spaces.getByLabel(space.name).check()
    await page.locator('[data-choose-count]').click()
    await expect(page.locator('[data-choose-step="counted"]')).toBeVisible({ timeout: 60_000 })
    await page.locator('[data-choice="readers:people"]').check()
    await page.locator('[data-person-input]').fill(EDITOR)
    await page.locator('[data-person-option]').first().click()
    await page.locator('[data-choose-start]').click()
    await expect(page.locator('[data-knowledge-connected]')).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: 90_000 })
  })

  await test.step('who may read it sees it below its source, and nobody else sees it or that it is there', async () => {
    const [editor, viewer] = [team.people[EDITOR]!.page, team.people[VIEWER]!.page]
    await start(editor, team, shop)
    await rowOf(editor, space.name).locator('[data-tree-toggle]').click()
    await expectLines(editor, ['Ours', '  For all.md', 'Connected', `  ${space.name}`, `    Merger ${tag}.html`])
    await rowOf(editor, `Merger ${tag}.html`).getByRole('link').click()
    await expect(fileOf(editor)).toContainText('74 euros')
    await expect(aboutOf(editor)).toContainText(`From ${space.name}`)
    await openRowMenu(editor, `Merger ${tag}.html`)
    expect(await menuOf(editor)).toEqual(['Delete', 'Open in a new tab'])
    await editor.keyboard.press('Escape')
    const address = editor.url()

    await start(viewer, team, shop)
    await expect(rowOf(viewer, space.name)).toBeVisible()
    if (await rowOf(viewer, space.name).locator('[data-tree-toggle]').count()) await rowOf(viewer, space.name).locator('[data-tree-toggle]').click()
    await expect.poll(() => linesOf(viewer)).not.toContain(`    Merger ${tag}.html`)
    await expect(viewer.getByText(`Merger ${tag}.html`)).toHaveCount(0)
    team.people[VIEWER]!.consoleGuard.allow(/\/knowledge\/[0-9a-f-]{36}/)
    await openShown(viewer, team, address, viewer.locator('[data-knowledge-file-gone]'))
    await expect(viewer.getByText(`Merger ${tag}.html`)).toHaveCount(0)
    await viewer.locator('[data-tree-filter-button]').click()
    await viewer.locator('[data-tree-search]').fill(`zanzibar${tag}`)
    await expect(viewer.locator('[data-knowledge-search-page="done"]')).toBeVisible({ timeout: 15_000 })
    await expect(viewer.locator('[data-knowledge-search-page]')).not.toContainText('74 euros')
  })

  await test.step('who may only read has nothing to change', async () => {
    const viewer = team.people[VIEWER]!.page
    await start(viewer, team, shop)
    await expect(viewer.locator('[data-tree-add-button], [data-knowledge-file-input]')).toHaveCount(0)
    await rowOf(viewer, 'For all.md').hover()
    await expect(rowOf(viewer, 'For all.md').locator('.tree-menu button')).toHaveCount(0)
    await rowOf(viewer, 'For all.md').focus()
    await viewer.keyboard.press('Alt+ArrowDown')
    await rowOf(viewer, 'For all.md').getByRole('link').click()
    await viewer.locator('[data-bar-part="menu"]').click()
    expect(await menuOf(viewer)).toEqual(['Show what was decided', 'About this file', 'Copy link'])
    await viewer.keyboard.press('Escape')
    await expect(aboutOf(viewer).getByRole('button')).toHaveCount(0)
    await expectNoSeriousViolations(viewer)
  })

  await test.step('the source has its page, and its row says when it waits for somebody', async () => {
    await rowOf(page, space.name).getByRole('link').click()
    await expect(page.locator('[data-knowledge-source-page]')).toBeVisible()
    await expect(barTitle(page)).toHaveText(space.name)
    await expect(page.locator('[data-knowledge-connected]')).toHaveCount(1)
    await expectNoSeriousViolations(page)
    // the emails about a source lead to `#sources`
    await openShown(page, team, `${shop.path}#sources`, homeOf(page))
    await expect(page.locator('#sources')).toBeFocused()
    await homeOf(page).getByRole('link', { name: space.name }).click()
    await expect(page.locator('[data-knowledge-source-page]')).toBeVisible()
  })
})

test('on a phone the list comes first and a file is a page; nothing is cut at 390 and 320 pixels and at 200 %', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  await start(page, team, shop)
  const long = `${'A very long name of a file that somebody gave without thinking of others '.repeat(3).slice(0, 197)}.md`
  await addFiles(page, [md('Short.md'), md(long), md(`${'W'.repeat(190)}.md`)])
  await expect.poll(async () => (await linesOf(page)).length).toBe(4)

  for (const width of [390, 320]) {
    await test.step(`${width} pixels`, async () => {
      await page.setViewportSize({ width, height: 700 })
      await openShown(page, team, shop.path, page.locator('.document-tree'))
      await expect(rowOf(page, 'Short.md')).toBeInViewport()
      await noWiderThanScreen(page)
      await expectNoSeriousViolations(page)
      const heights = await page.locator('.document-tree > li').evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height))
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(24)
      await rowOf(page, long).getByRole('link').click()
      await expect(fileOf(page)).toBeInViewport()
      await expect(page.locator('.document-tree')).not.toBeInViewport()
      await noWiderThanScreen(page)
      await expectNoSeriousViolations(page)
      await barAction(page, 'About this file')
      await expect(aboutOf(page)).toBeInViewport()
      await noWiderThanScreen(page)
      await page.keyboard.press('Escape')
    })
  }

  await test.step('over the text and on a phone, "+" and the menu of a row stand at their buttons, and the list stays behind them', async () => {
    const add = page.locator('[data-tree-add-button]')
    for (const [width, height] of [[900, 700], [320, 700]] as const) {
      await page.setViewportSize({ width, height })
      await openShown(page, team, shop.path, page.locator('[data-document-frame]'))
      if (!(await add.isVisible())) await page.locator('[data-frame-open-tree]').click()
      await add.click()
      await expect.poll(async () => Math.abs((await page.getByRole('menu').boundingBox())!.y - (await add.boundingBox())!.y)).toBeLessThan(60)
      await page.keyboard.press('Escape')
      await expect(add).toBeFocused()
      await openRowMenu(page, 'Short.md')
      await expect(rowOf(page, 'Short.md')).toBeInViewport()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menu')).toHaveCount(0)
      await expect(rowOf(page, 'Short.md')).toBeInViewport()
      // a page made from here is what shows then
      await add.click()
      await page.locator('[data-tree-add="page"]').click()
      await giveName(page, `Made at ${width}`)
      await expect(barTitle(page)).toHaveText(`Made at ${width}`)
      await expect(page.locator('.document-tree')).not.toBeInViewport()
    }
  })

  await test.step('a sentence is searched on the phone: the names stand first, and one press leads to what the files say', async () => {
    await openShown(page, team, shop.path, page.locator('.document-tree'))
    await page.locator('[data-tree-filter-button]').click()
    await page.locator('[data-tree-search]').fill('customer said')
    await page.locator('[data-knowledge-passages]').click()
    await expect(page.locator('[data-knowledge-search-page="done"]')).toBeInViewport()
    await noWiderThanScreen(page)
  })

  await test.step('who reads in the middle and makes the words as large as they go stays there', async () => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openShown(page, team, shop.path, page.locator('.document-tree'))
    const link = page.locator('[data-knowledge-home]').locator('a, button').first()
    await link.focus()
    await page.setViewportSize({ width: 320, height: 200 })
    await expect(page.locator('[data-document-frame][data-phone]')).toBeVisible()
    await expect(link).toBeFocused()
    await expect(page.locator('.document-tree')).toBeHidden()
    // where the focus stands in the list, it is the list that stays
    await page.setViewportSize({ width: 1280, height: 800 })
    const row = rowOf(page, 'Short.md')
    // the list comes back a moment after the window is wide again
    await expect(row).toBeVisible()
    await row.focus()
    await page.setViewportSize({ width: 320, height: 200 })
    await expect(page.locator('[data-document-frame][data-phone]')).toBeVisible()
    await expect(row).toBeFocused()
  })

  await test.step('dark, and as large as 200 % on a screen of 1440 pixels', async () => {
    for (const [width, height] of [[720, 450], [1280, 800], [1440, 900]] as const) {
      await page.setViewportSize({ width, height })
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        await openShown(page, team, shop.path, page.locator('.document-tree:visible, [data-knowledge-home]:visible').first())
        // the files are what one comes for: they show wherever two parts have room
        await expect(page.locator('.document-tree')).toBeVisible({ visible: width > 720 })
        await noWiderThanScreen(page)
        await expectNoSeriousViolations(page)
      }
    }
  })
})

test('WLK-1: once the first documents of a new product are read the page says what comes next, on a phone too, until something is specified', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  // no model is connected here: the agent opens and says so
  consoleGuard.allow(/status of 409/)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const shop = await knowledgeShop(team, { [VIEWER]: 'viewer' })
  const next = page.locator('[data-knowledge-next]')
  const go = next.getByRole('button', { name: en('specs.agent.getStarted.planButton'), exact: true })
  await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
  await start(page, team, shop)
  await addFiles(page, [md('Before the switch.md')])
  await expect(next, 'without the switch the page is as it was').toHaveCount(0)

  await setFlag('specs.full_depth', '--remove-deny-org', team.orgSlug, '--allow-org', team.orgSlug)
  await expect(async () => {
    await openShown(page, team, shop.path, homeOf(page))
    await expect(go).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  await expect(next).toContainText(en('specs.knowledge.strip.plan'))
  await expectNoSeriousViolations(page)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await go.scrollIntoViewIfNeeded()
    await expect(go).toBeInViewport({ ratio: 1 })
    await noWiderThanScreen(page)
  }
  await page.setViewportSize(DESK)
  // the brief is in another language than the pages will be: said before the first of them is written, and changed with one press
  const inGerman = 'Die Bücherei verleiht Bücher und Filme. Wer ein Buch zurückgibt, bekommt eine Nachricht, und das nächste Buch liegt für die Leserin bereit. '
  await rowAction(page, 'Before the switch.md', 'Delete')
  await page.locator('[data-knowledge-delete-confirm]').click()
  await expect(rowOf(page, 'Before the switch.md')).toHaveCount(0)
  await addFiles(page, [{ name: 'Wunsch.md', mimeType: 'text/markdown', buffer: Buffer.from(`# Wunsch\n\n${inGerman.repeat(6)}\n`) }])
  await openShown(page, team, shop.path, next)
  await expect(next).toContainText('What you added is in German, but the agent will write in English')
  await expectNoSeriousViolations(page)
  await next.getByRole('button', { name: 'Write in German', exact: true }).click()
  await expect(next.getByRole('status')).toHaveText('The agent writes in German.')
  expect((await clientOf(team).call('specs.writingStandard.get', { params: shop.params })).language).toBe('de')
  await go.click()
  await expect(page.locator('[data-agent-drawer]').filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 })

  // who may only read plans nothing
  const reader = team.people[VIEWER]!.page
  await openShown(reader, team, shop.path, homeOf(reader))
  await expect(rowOf(reader, 'Wunsch.md')).toBeVisible()
  await expect(reader.locator('[data-knowledge-next]')).toHaveCount(0)
  // the product is specified already: the files are knowledge like any other
  await createSpec(team, shop.project.id, { name: 'Made by hand', type: 'feature' })
  await openShown(page, team, shop.path, homeOf(page))
  await expect(rowOf(page, 'Wunsch.md')).toBeVisible()
  await expect(next).toHaveCount(0)
})

test('slow answers: a press counts once, a waiting state is shown, and a reload in the middle loses nothing', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  await shop.folder('Research')
  await start(page, team, shop)
  await addFiles(page, [md('One.md'), md('Two.md')])
  const sent: string[] = []
  page.on('request', (request) => request.method() !== 'GET' && request.url().includes('/knowledge') && sent.push(`${request.method()} ${request.url().split('/').at(-1)!.replace(/[0-9a-f-]{36}/, 'id')}`))
  await page.route(ANSWERS, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    await route.continue().catch(() => undefined)
  })

  await test.step('the page is read: it says so', async () => {
    await page.goto(page.url())
    await expect(page.locator('[data-knowledge-tree]').getByText('Loading…')).toBeAttached({ timeout: 20_000 })
    await expectLines(page, ['Ours', '  Research', '  One.md', '  Two.md'])
  })
  await test.step('a folder made with two presses is one folder', async () => {
    await page.locator('[data-tree-add-button]').click()
    await page.locator('[data-tree-add="folder"]').click()
    await page.locator('[data-knowledge-name]').fill('Slow')
    await page.locator('[data-knowledge-name-save]').dblclick()
    await expect(page.locator('[data-knowledge-name-save]')).toBeDisabled()
    await expect(barTitle(page)).toHaveText('Slow', { timeout: 20_000 })
    expect(sent.filter((one) => one === 'POST knowledge-folders')).toHaveLength(1)
  })
  await test.step('a move shows at once and says when it is done or not', async () => {
    await rowAction(page, 'Two.md', 'Move…')
    await dialogOf(page, 'knowledge-move').getByText('Research', { exact: true }).click()
    await page.locator('[data-knowledge-move-save]').dblclick()
    await expect(page.locator('[data-knowledge-move-save]')).toBeDisabled()
    await expect(dialogOf(page, 'knowledge-move')).toHaveCount(0, { timeout: 20_000 })
    expect(sent.filter((one) => one === 'POST moves')).toHaveLength(1)
  })
  await test.step('a file is opened, and the page is loaded again before it is there', async () => {
    await rowOf(page, 'One.md').getByRole('link').click()
    await expect(barTitle(page)).toHaveText('One.md')
    await expect(page.getByText('Opening the file').or(page.locator('[aria-label="Opening the file…"]')).first()).toBeAttached()
    await page.unroute(ANSWERS)
    await page.reload()
    await expect(fileOf(page)).toBeVisible({ timeout: 20_000 })
    await expect(barTitle(page)).toHaveText('One.md')
    await expect(rowOf(page, 'One.md')).toHaveAttribute('aria-current', 'page')
  })
  await test.step('deleted with two presses', async () => {
    sent.length = 0
    await barAction(page, 'Delete')
    await page.locator('[data-knowledge-delete-confirm]').dblclick()
    await expect(homeOf(page)).toBeVisible()
    expect(sent).toEqual(['POST deletions'])
  })
})

test('what one person changes, another one sees without loading the page again', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const shop = await knowledgeShop(team, { [VIEWER]: 'viewer' })
  const viewer = team.people[VIEWER]!.page
  await start(viewer, team, shop)
  await expect(homeOf(viewer)).toContainText('Give the agent something to read')
  await start(page, team, shop)
  await viewer.evaluate(() => {
    document.body.dataset.e2eSame = 'yes'
  })

  await test.step('a folder and a file in it', async () => {
    await page.locator('[data-tree-add-button]').click()
    await page.locator('[data-tree-add="folder"]').click()
    await giveName(page, 'Interviews')
    await expectLines(viewer, ['Ours', '  Interviews'])
    await rowOf(viewer, 'Interviews').getByRole('link').click()
    await expect(folderPageOf(viewer)).toContainText('Nothing is in this folder yet')
    await addFiles(page, [md('Carpenter.md', 'The saw comes back within 14 days.')])
    await expectLines(viewer, ['Ours', '  Interviews', '    Carpenter.md'])
    await expect(folderPageOf(viewer).getByText('Carpenter.md', { exact: true })).toBeVisible()
  })
  await test.step('another text and another name of the file that is open', async () => {
    await rowOf(viewer, 'Carpenter.md').getByRole('link').click()
    await expect(fileOf(viewer)).toContainText('within 14 days')
    await addFiles(page, [md('Carpenter.md', 'The saw comes back within 30 days.')])
    await expect(fileOf(viewer)).toContainText('within 30 days')
    await rowAction(page, 'Carpenter.md', 'Rename')
    await giveName(page, 'Joiner.md')
    await expect(barTitle(viewer)).toHaveText('Joiner.md')
    await expectLines(viewer, ['Ours', '  Interviews', '    Joiner.md'])
  })
  await test.step('it is moved, and deleted under their eyes', async () => {
    await rowAction(page, 'Joiner.md', 'Move…')
    await dialogOf(page, 'knowledge-move').getByText('The top level', { exact: true }).click()
    await page.locator('[data-knowledge-move-save]').click()
    await expect.poll(() => linesOf(viewer)).toEqual(['Ours', '  Interviews', '  Joiner.md'])
    await rowAction(page, 'Joiner.md', 'Delete')
    await page.locator('[data-knowledge-delete-confirm]').click()
    team.people[VIEWER]!.consoleGuard.allow(/status of 404/)
    await expect(viewer.locator('[data-knowledge-file-gone]')).toBeVisible()
    await expectLines(viewer, ['Ours', '  Interviews'])
    await expectNoSeriousViolations(viewer)
    await viewer.locator('[data-knowledge-file-gone]').getByRole('link').click()
    await expect(homeOf(viewer)).toBeVisible()
  })
  await test.step('a folder is deleted while somebody else types the name of what goes in it', async () => {
    for (const [action, asks, name] of [['New page', 'knowledge-note', 'What people told us'], ['New folder', 'knowledge-folder', 'Joiners']] as const) {
      const folderId = await shop.folder(name)
      await rowAction(page, name, action)
      const field = dialogOf(page, asks).locator('[data-knowledge-name]')
      await field.fill(name)
      await clientOf(team).call('specs.knowledge.folders.delete', { params: { orgId: team.orgId, folderId } })
      await expectLines(page, ['Ours', '  Interviews'])
      // the window stays, with the name
      team.owner.consoleGuard.allow(/status of 404/)
      await page.locator('[data-knowledge-name-save]').click()
      await expect(dialogOf(page, asks).getByRole('alert')).toHaveText(en('specs.knowledge.tree.placeGone', { name }))
      await expect(field).toHaveValue(name)
      await page.keyboard.press('Escape')
      await expect(dialogOf(page, asks)).toHaveCount(0)
      await expectLines(page, ['Ours', '  Interviews'])
    }
  })
  expect(await viewer.evaluate(() => document.body.dataset.e2eSame), 'the page was never loaded again').toBe('yes')
})

test('what a colleague adds while the page is still being read is there with the first answer, and what they add later too', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  let answer = () => {}
  const isAnswered = new Promise<void>((resolve) => (answer = resolve))
  await page.route(ANSWERS, async (route) => {
    await isAnswered
    await route.continue().catch(() => undefined)
  })
  await page.setViewportSize(DESK)
  const listens = page.waitForResponse((response) => response.url().includes(`/spec-projects/${shop.params.projectId}/events`))
  await page.goto(shop.path)
  await expect(page.locator('[data-knowledge-tree]').getByText('Loading…')).toBeAttached({ timeout: 20_000 })
  await listens
  // the numbers of the menu are asked for again: the page has heard of the folder
  const hears = page.waitForRequest((request) => request.url().includes('/menu-counts'))
  await shop.folder('Interviews')
  await hears
  answer()
  await expectLines(page, ['Ours', '  Interviews'])
  await shop.folder('Later')
  await expectLines(page, ['Ours', '  Interviews', '  Later'])
})

test('somebody with a part of the project has a list of the files that are linked to their part, and no other', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await knowledgeShop(team)
  const client = clientOf(team)
  await start(page, team, shop)
  await addFiles(page, [md('Parcels.md', 'A parcel that is refused twice goes back.'), md('Prices.md', 'A discount of 12 % is given to nobody.')])
  const feature = await client.call('specs.projectDocs.create', { params: shop.params, body: { kind: 'feature', title: 'Shipping', name: 'shipping' } })
  const spec = await client.call('specs.specs.create', { params: shop.params, body: { name: 'Refused parcels', type: 'feature', flow: 'requirements-first', features: [feature.id] } })
  const documentId = spec.documents.find((document) => document.kind === 'requirements')!.id
  const parcels = (await shop.files()).find((file) => file.name === 'Parcels.md')!
  await client.call('specs.knowledge.links.document.create', { params: { orgId: team.orgId, documentId }, body: { fileId: parcels.id } }, { idempotencyKey: randomUUID() })
  const supplier = team.people[EDITOR]!
  await client.call('specs.areas.put', { params: { ...shop.params, userId: supplier.userId }, body: { role: 'editor', documentIds: [feature.id] } })

  const their = supplier.page
  supplier.consoleGuard.allow(/status of 404/)
  await start(their, team, shop)
  await expect(their.locator('[data-knowledge-list]')).toBeVisible()
  await expectLines(their, ['Parcels.md'])
  await expect(their.locator('[data-tree-add-button], [data-knowledge-file-input]')).toHaveCount(0)
  await expect(homeOf(their)).not.toContainText('Prices')
  await expectNoSeriousViolations(their)
  await rowOf(their, 'Parcels.md').getByRole('link').click()
  await expect(fileOf(their)).toContainText('refused twice')
  await their.locator('[data-bar-part="menu"]').click()
  expect(await menuOf(their)).toEqual(['About this file', 'Copy link'])
  await their.keyboard.press('Escape')
  // the search and the address of the other file say nothing of it
  await their.locator('[data-tree-filter-button]').click()
  await their.locator('[data-tree-search]').fill('discount')
  await expect(their.locator('[data-knowledge-search-page="done"]')).toBeVisible()
  // where the search by meaning runs, it can find their own file, and says that it is by meaning
  const hits = their.locator('[data-knowledge-hit]')
  await expect(hits.filter({ hasNotText: 'Parcels.md' })).toHaveCount(0)
  await expect(hits.filter({ hasNot: their.locator('[data-knowledge-hit-meaning]') })).toHaveCount(0)
  await expect.poll(async () => (await linesOf(their)).filter((line) => !line.includes('Parcels.md'))).toEqual([])
  const prices = (await shop.files()).find((file) => file.name === 'Prices.md')!
  await openShown(their, team, `${shop.path}/${prices.id}`, their.locator('[data-knowledge-file-gone]'))
  await expect(their.getByRole('main')).not.toContainText('Prices.md')
})

test('300 files at once, dropped on a folder: how far it is, the tree stays quick, and what was left out is named', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  await shop.folder('Everything')
  await start(page, team, shop)
  /** Files from the desktop are dropped on `over`. */
  const drop = async (over: string, files: Array<{ name: string; text: string }>) => {
    const data = await page.evaluateHandle((all) => {
      const carried = new DataTransfer()
      for (const { name, text } of all) carried.items.add(new File([text], name, { type: name.endsWith('.md') ? 'text/markdown' : '' }))
      return carried
    }, files)
    await page.locator(over).dispatchEvent('dragover', { dataTransfer: data })
    // a folder says it itself
    const isTold = page.locator('[data-knowledge-drop], [data-drop="inside"]')
    await expect(isTold).toHaveCount(1)
    await page.locator(over).dispatchEvent('drop', { dataTransfer: data })
    await expect(isTold).toHaveCount(0)
  }
  await drop('[data-knowledge-home]', [{ name: 'Loose.md', text: '# Loose' }, { name: 'virus.exe', text: 'MZ' }])
  await expect(page.locator('[data-knowledge-left-out]')).toContainText('virus.exe')
  await expectLines(page, ['Ours', '  Everything', '  Loose.md'])

  const row = await rowOf(page, 'Everything').elementHandle()
  await row!.evaluate((element) => element.setAttribute('data-e2e-over', ''))
  await drop('[data-e2e-over]', Array.from({ length: 300 }, (_, i) => ({ name: `Note ${String(i).padStart(3, '0')}.md`, text: `# Note ${i}\n\nCustomer ${i} said something.\n` })))
  // a hundred at once, and the others after them
  await expect(dialogOf(page, 'knowledge-add-question')).toContainText('You chose 300 files')
  await page.locator('[data-knowledge-add-first]').click()
  const all = page.locator('[data-knowledge-adding-list]')
  // the two files of before are in it as well when the first of them is still being read
  await expect(all).toHaveAttribute('data-knowledge-adding-list', /^10[02]$/)
  const hundred = Number(await all.getAttribute('data-knowledge-adding-list'))
  for (const more of [100, 200]) {
    await page.locator('[data-knowledge-adding-next]').click()
    await expect(all).toHaveAttribute('data-knowledge-adding-list', String(hundred + more), { timeout: 60_000 })
  }
  await expect(page.locator('[data-knowledge-adding-next]')).toHaveCount(0)
  const countIn = async () => (await clientOf(team).call('specs.knowledge.project.folders.list', { params: shop.params })).folders.find((folder) => folder.name === 'Everything')!.fileCount
  await expect.poll(countIn, { timeout: 240_000 }).toBe(300)
  await expect(rowOf(page, 'Note 000.md')).toBeVisible({ timeout: 30_000 })
  // the tree reads them page by page; only the rows in sight are drawn
  const rows = async () => Number(await page.locator('.document-tree').getAttribute('data-tree-rows'))
  const first = await rows()
  expect(first).toBeLessThan(300)
  await rowOf(page, 'Note 000.md').focus()
  await page.keyboard.press('End')
  await expect(page.locator('.document-tree [data-tree-row]:focus')).toHaveText('Loose.md')
  await page.keyboard.press('ArrowUp')
  await expect(page.locator('.document-tree [data-tree-row]:focus')).toHaveText(/^Show \d+ more\s*$/)
  await page.keyboard.press('Enter')
  await expect.poll(rows).toBeGreaterThan(first)
})
