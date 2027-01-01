/**
 * KNW-2: pages inside pages. A folder becomes a page, pages are made below it (from the menus and with "/page" in the text), moved, copied,
 * deleted and brought back with everything below them, downloaded as folders, and stay closed where only some people may open them.
 */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import type { KnowledgeTreeRef } from '@nexgile/platform-client'
import { strFromU8, unzipSync } from 'fflate'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { GONE_FILE } from './support/knowledge-page.ts'
import { barAction, barTitle, DESK, dialogOf, expectLines, fileOf, folderPageOf, giveName, homeOf, knowledgeShop, menuOf, noWiderThanScreen, openRowMenu, rowAction, rowOf, stripOf, type KnowledgeShop } from './support/knowledge-shop.ts'
import { collabStatus, editorContent } from './support/spec-editor.ts'
import { clientOf, expect, openShown, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const MEMBER = 'member@acme.test'

const open = (page: Page, name: string) => rowOf(page, name).getByRole('link').click()
const below = (page: Page) => page.locator('[data-knowledge-pages-below]')
const news = (page: Page) => page.locator('[data-knowledge-news]')
const start = async (page: Page, team: SpecsTeam, path: string) => {
  await page.setViewportSize(DESK)
  await openShown(page, team, path, barTitle(page))
}
/** Moves something with its window: the row of the place is chosen, and saved. */
const moveTo = async (page: Page, place: string) => {
  await dialogOf(page, 'knowledge-move').getByRole('radio', { name: place }).check()
  await page.locator('[data-knowledge-move-save]').click()
}

/** Makes pages as the server's own question does, for tests that begin with some. */
function pagesOf(shop: KnowledgeShop) {
  const params = { orgId: shop.team.orgId, placeId: shop.project.id }
  const client = clientOf(shop.team)
  return {
    params,
    make: async (name: string, under: KnowledgeTreeRef | null = null, markdown = `About ${name}.\n`) => {
      const { file } = await client.call('specs.knowledge.tree.createPage', { params, body: { name, under, markdown } })
      return { ref: { fileId: file.id } satisfies KnowledgeTreeRef, id: file.id, name: file.name }
    },
  }
}

test('a folder becomes a page, gets pages below it, moves with them, and all of it comes back after deleting', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(GONE_FILE)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  const folder = await shop.folder('Research')
  await shop.folder('Archive')
  await start(page, team, `${shop.path}?folder=${folder}`)

  await test.step('Write something here: the same place, now with a text', async () => {
    await expect(folderPageOf(page)).toBeVisible()
    await page.locator('[data-knowledge-write]').dblclick()
    await expect(fileOf(page)).toBeVisible()
    await expect(barTitle(page)).toHaveText('Research')
    await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced', { timeout: 30_000 })
    await editorContent(page).click()
    await page.keyboard.type('What people told us.')
    await expect(editorContent(page)).toContainText('What people told us.')
    // pressed twice: one page
    expect((await shop.files()).map((file) => file.name)).toEqual(['Research'])
    // the address of the folder leads to its page
    const here = page.url()
    await page.goto(`${new URL(here).origin}${shop.path}?folder=${folder}`)
    await expect(page).toHaveURL(here)
    await expect(editorContent(page)).toContainText('What people told us.')
  })

  await test.step('two pages below it, one from the row and one from the text', async () => {
    await rowAction(page, 'Research', 'New page')
    await expect(dialogOf(page, 'knowledge-note')).toContainText('It goes in Research')
    await giveName(page, 'Interviews')
    await expect(barTitle(page)).toHaveText('Interviews')
    await expect(rowOf(page, 'Research')).toHaveAttribute('aria-expanded', 'true')

    await open(page, 'Research')
    await expect(below(page).getByRole('link', { name: 'Interviews' })).toBeVisible()
    await editorContent(page).click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('/page')
    await page.getByRole('option', { name: 'Page below this one' }).click()
    await giveName(page, 'Survey')
    const link = editorContent(page).getByRole('link', { name: 'Survey' })
    await expect(link).toHaveAttribute('href', new RegExp(`${shop.path}/[0-9a-f-]{36}$`))
    // the person writes on behind the link
    await expect(editorContent(page)).toBeFocused()
    await page.keyboard.type('has the numbers.')
    await expect(editorContent(page)).toContainText('Survey has the numbers.')
    await expect(link).toHaveText('Survey')
    await expect(below(page).getByRole('link')).toHaveText(['Interviews', 'Survey'])
    await expectNoSeriousViolations(page)
  })

  await test.step('the order is free, and holds after a reload and in another tab', async () => {
    await expectLines(page, ['Ours', '  Archive', '  Research', '    Interviews', '    Survey'])
    await rowAction(page, 'Survey', 'Move up')
    await expectLines(page, ['Ours', '  Archive', '  Research', '    Survey', '    Interviews'])
    await page.reload()
    await expectLines(page, ['Ours', '  Archive', '  Research', '    Survey', '    Interviews'])
    const second = await page.context().newPage()
    await second.setViewportSize(DESK)
    await second.goto(page.url())
    await expectLines(second, ['Ours', '  Archive', '  Research', '    Survey', '    Interviews'])
    await expect(below(second).getByRole('link')).toHaveText(['Survey', 'Interviews'])
    await second.close()
  })

  await test.step('into another folder, with everything below it', async () => {
    const address = page.url()
    await barAction(page, 'Move…')
    await expect(dialogOf(page, 'knowledge-move')).toContainText('Move Research')
    await moveTo(page, 'Archive')
    await expect(dialogOf(page, 'knowledge-move')).toHaveCount(0)
    await expectLines(page, ['Ours', '  Archive', '    Research', '      Survey', '      Interviews'])
    expect(page.url()).toBe(address)
    await expect(editorContent(page).getByRole('link', { name: 'Survey' })).toBeVisible()
  })

  await test.step('deleted with what is below it, after its number was told; brought back from the message', async () => {
    // somebody else reads a page below it meanwhile
    const reader = await page.context().newPage()
    await reader.goto(new URL((await rowOf(page, 'Survey').getByRole('link').getAttribute('href'))!, page.url()).href)
    await expect(barTitle(reader)).toHaveText('Survey')
    await barAction(page, 'Delete')
    await expect(page.locator('[data-knowledge-delete-counts]')).toContainText('2 pages')
    await expectNoSeriousViolations(page)
    await page.locator('[data-knowledge-delete-confirm]').click()
    await expect(news(page)).toContainText('Research was deleted, with 2 pages below it.')
    await expectLines(page, ['Ours', '  Archive'])
    expect(await shop.files()).toEqual([])
    await expect(reader.locator('[data-knowledge-file-gone]')).toBeVisible()
    await news(page).getByRole('button', { name: 'Bring back' }).click()
    await expect(barTitle(page)).toHaveText('Research')
    // and has it again without loading the page anew
    await expect(editorContent(reader)).toBeVisible()
    await expect(reader.locator('[data-knowledge-file-gone]')).toHaveCount(0)
    await reader.close()
    await expect(news(page)).toContainText('Research is back.')
    await expectLines(page, ['Ours', '  Archive', '    Research', '      Survey', '      Interviews'])
    await expect(editorContent(page)).toContainText('Survey has the numbers.')
    await editorContent(page).getByRole('link', { name: 'Survey' }).click()
    // a link in the text opens as every link in an editor does
    await expect(page.getByText('Survey').first()).toBeVisible()
  })

  await test.step('later from the list of what was deleted; for good after a question', async () => {
    for (const name of ['Survey', 'Interviews']) {
      await rowAction(page, name, 'Delete')
      await page.locator('[data-knowledge-delete-confirm]').click()
      await expect(news(page)).toContainText(`${name} was deleted.`)
    }
    await start(page, team, shop.path)
    await barAction(page, 'Deleted')
    await expect(barTitle(page)).toHaveText('Deleted')
    const gone = page.locator('[data-knowledge-deletion]')
    await expect(gone).toHaveCount(2)
    await expect(gone.first()).toContainText('Interviews')
    await expectNoSeriousViolations(page)
    await page.getByRole('button', { name: 'Delete for good: Survey' }).click()
    await page.locator('[data-knowledge-delete-confirm]').click()
    await expect(gone).toHaveCount(1)
    await page.getByRole('button', { name: 'Bring back Interviews' }).click()
    await expect(barTitle(page)).toHaveText('Interviews')
    await expectLines(page, ['Ours', '  Archive', '    Research', '      Interviews'])
  })
})

test('places that cannot be: below itself, a sixth level; two people at the same moment; a question that fails or takes long', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  for (const guard of [consoleGuard, team.people[EDITOR]!.consoleGuard]) guard.allow(/status of (409|500|503)|Failed to load resource/)
  const shop = await knowledgeShop(team, { [EDITOR]: 'editor' })
  const pages = pagesOf(shop)
  let under: KnowledgeTreeRef | null = null
  for (const name of ['One', 'Two', 'Three', 'Four', 'Five']) under = (await pages.make(name, under)).ref
  const loose = await pages.make('Loose')
  await pages.make('Below loose', loose.ref)
  await start(page, team, shop.path)

  await test.step('the places it cannot go to say why', async () => {
    await expect(rowOf(page, 'One')).toBeVisible()
    await rowAction(page, 'One', 'Move…')
    const places = dialogOf(page, 'knowledge-move')
    await expect(places.getByRole('radio', { name: /^The top level/ })).toBeDisabled()
    // five levels fit nowhere else, and what is below a page is no place for it
    await expect(places.getByRole('radio')).toHaveCount(2)
    await expect(places.locator('label', { hasText: 'Loose' })).toContainText('Too deep')
    await expect(places.getByRole('radio', { name: /^Loose/ })).toBeDisabled()
    await page.keyboard.press('Escape')
    await rowAction(page, 'Loose', 'Move…')
    // Loose holds one: below the fourth level that would be a sixth
    await expect(places.getByRole('radio', { name: /^Four/ })).toBeDisabled()
    await expect(places.getByRole('radio', { name: /^Three/ })).toBeEnabled()
    await page.keyboard.press('Escape')
  })

  await test.step('nothing goes below the fifth level', async () => {
    for (const name of ['One', 'Two', 'Three', 'Four']) if ((await rowOf(page, name).getAttribute('aria-expanded')) !== 'true') await rowOf(page, name).locator('[data-tree-toggle]').click()
    await openRowMenu(page, 'Five')
    expect(await menuOf(page)).not.toContain('New page')
    await page.keyboard.press('Escape')
    await open(page, 'Five')
    await expect(barTitle(page)).toHaveText('Five')
    await page.locator('[data-bar-part="menu"]').click()
    expect(await menuOf(page)).not.toContain('New page')
    await page.keyboard.press('Escape')
  })

  await test.step('two people move the same page at the same moment: both screens show one result', async () => {
    const editor = team.people[EDITOR]!.page
    await start(editor, team, shop.path)
    await expect(rowOf(editor, 'Loose')).toBeVisible()
    await rowAction(page, 'Loose', 'Move…')
    await rowAction(editor, 'Loose', 'Move…')
    await dialogOf(page, 'knowledge-move').getByRole('radio', { name: 'Two' }).check()
    await dialogOf(editor, 'knowledge-move').getByRole('radio', { name: 'One' }).check()
    await Promise.all([page, editor].map((who) => who.locator('[data-knowledge-move-save]').click()))
    for (const who of [page, editor]) await expect(dialogOf(who, 'knowledge-move')).toHaveCount(0)
    const level = await clientOf(team).call('specs.knowledge.tree.level', { params: pages.params, query: {} })
    expect(level.items.map((item) => item.name)).toEqual(['One'])
    const path = async (who: Page) => {
      await who.reload()
      await open(who, 'One')
      await expect(below(who)).toBeVisible()
      return below(who).getByRole('link').allTextContents()
    }
    expect(await path(page)).toEqual(await path(editor))
  })

  await test.step('it fails: nothing has moved, and the same press works once the server answers', async () => {
    await page.route(/\/tree\/moves$/, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'down', requestId: 'r' } }) }))
    const before = await clientOf(team).call('specs.knowledge.tree.level', { params: pages.params, query: {} })
    const more = await pages.make('Later')
    await page.reload()
    await rowAction(page, 'Later', 'Move…')
    await moveTo(page, 'One')
    await expect(dialogOf(page, 'knowledge-move').getByRole('alert')).toBeVisible()
    await page.unroute(/\/tree\/moves$/)
    await page.locator('[data-knowledge-move-save]').click()
    await expect(dialogOf(page, 'knowledge-move')).toHaveCount(0)
    const after = await clientOf(team).call('specs.knowledge.tree.level', { params: pages.params, query: {} })
    expect(after.items.map((item) => item.fileId)).toEqual(before.items.map((item) => item.fileId))
    expect(after.items.map((item) => item.fileId)).not.toContain(more.id)
  })

  await test.step('three seconds for every answer: a line says what is done, and pressing twice does it once', async () => {
    await page.route(/\/tree\/(copies|deletions)/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      await route.continue()
    })
    await page.locator('[data-frame-part="tree"]').getByRole('link', { name: 'One', exact: true }).click()
    await barAction(page, 'Make a copy')
    await expect(page.locator('[data-knowledge-working]')).toContainText('Copying One…')
    await barAction(page, 'Make a copy')
    await expect(news(page)).toContainText('is the copy', { timeout: 30_000 })
    const { items } = await clientOf(team).call('specs.knowledge.tree.level', { params: pages.params, query: {} })
    expect(items).toHaveLength(2)
    await page.unroute(/\/tree\/(copies|deletions)/)
  })
})

test('a page for some people only: others are told how many they cannot open, and what leaves it asks first', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: MEMBER, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  consoleGuard.allow(/status of (404|409)/)
  for (const email of [EDITOR, MEMBER, VIEWER]) team.people[email]!.consoleGuard.allow(/status of (403|404|409)/)
  const shop = await knowledgeShop(team, { [EDITOR]: 'editor', [MEMBER]: 'editor', [VIEWER]: 'viewer' })
  const pages = pagesOf(shop)
  const contracts = await pages.make('Contracts')
  const head = await pages.make('Frame contract', contracts.ref, '# Frame contract\n\n1.1 The shop is open.\n')
  const prices = await pages.make('Prices', head.ref)
  const readable = await pages.make('How we sign', contracts.ref)
  await expect.poll(async () => (await shop.files()).every((file) => file.status === 'ready'), { timeout: 60_000 }).toBe(true)
  await clientOf(team).call('specs.demandLists.create', { params: { orgId: team.orgId, projectId: shop.project.id }, body: { name: 'Frame contract', kind: 'contract', fileIds: [head.id], people: [userIdOf(team, EDITOR)] } })

  await test.step('who may not open it learns the number and nothing else', async () => {
    const viewer = team.people[VIEWER]!.page
    await start(viewer, team, `${shop.path}/${contracts.id}`)
    await expect(below(viewer).getByRole('link')).toHaveText(['How we sign'])
    await expect(below(viewer)).toContainText('1 page you cannot open')
    await expectNoSeriousViolations(viewer)
    // a page below a closed one is as closed, by its address too
    await viewer.goto(`${new URL(viewer.url()).origin}${shop.path}/${prices.id}`)
    await expect(fileOf(viewer)).toHaveCount(0)
    await expect(viewer.getByText('Prices')).toHaveCount(0)
    // a Viewer changes nothing
    await viewer.goto(`${new URL(viewer.url()).origin}${shop.path}/${readable.id}`)
    await expect(barTitle(viewer)).toHaveText('How we sign')
    await expect(viewer.locator('[data-tree-add-button], [data-knowledge-new-below]')).toHaveCount(0)
  })

  await test.step('an Editor who may: out of it only after the question, and back in without one', async () => {
    const editor = team.people[EDITOR]!.page
    await start(editor, team, `${shop.path}/${prices.id}`)
    await expect(barTitle(editor)).toHaveText('Prices')
    await barAction(editor, 'Move…')
    await moveTo(editor, 'Contracts')
    await expect(editor.locator('[data-knowledge-open-to-all]')).toBeVisible()
    await expect(editor.getByText('Let others open Prices?')).toBeVisible()
    await expectNoSeriousViolations(editor)
    await editor.keyboard.press('Escape')
    const stands = async () => (await clientOf(team).call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: prices.id } })).file.folderId
    const before = await stands()
    await barAction(editor, 'Move…')
    await moveTo(editor, 'Contracts')
    await editor.locator('[data-knowledge-open-to-all]').click()
    await expect.poll(stands).not.toBe(before)
    const viewer = team.people[VIEWER]!.page
    await viewer.goto(`${new URL(viewer.url()).origin}${shop.path}/${prices.id}`)
    await expect(barTitle(viewer)).toHaveText('Prices')
  })

  await test.step('an Editor who does not see all of it cannot delete it, and learns the number; its copy leaves the closed page out', async () => {
    const member = team.people[MEMBER]!.page
    await start(member, team, `${shop.path}/${contracts.id}`)
    await expect(below(member)).toContainText('1 page you cannot open')
    await barAction(member, 'Delete')
    await expect(dialogOf(member, 'knowledge-delete')).toContainText('It stays: 1 page in it is only for other people.')
    await expect(member.locator('[data-knowledge-delete-confirm]')).toHaveCount(0)
    await expect(member.getByText('Frame contract')).toHaveCount(0)
    await expectNoSeriousViolations(member)
    await member.keyboard.press('Escape')
    await barAction(member, 'Make a copy')
    await expect(news(member)).toContainText('1 page or file is not in the copy')
    await expect(below(member).getByRole('link')).toHaveText(['How we sign (2)', 'Prices (2)'])
    await expect(below(member)).not.toContainText('you cannot open')
    expect((await shop.files()).filter((file) => file.name.startsWith('Frame contract'))).toHaveLength(1)
  })
})

test('a copy, a download as folders, and the phone', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(GONE_FILE)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  const pages = pagesOf(shop)
  const guide = await pages.make('Guide', null, 'How we work.\n')
  await pages.make('Returns', guide.ref, 'Within 30 days.\n')
  await expect.poll(async () => (await shop.files()).every((file) => file.status === 'ready'), { timeout: 60_000 }).toBe(true)
  await start(page, team, `${shop.path}/${guide.id}`)

  await test.step('the copy has the pages below it, stands beside the page, and is opened', async () => {
    await barAction(page, 'Make a copy')
    await expect(news(page)).toContainText('is the copy, with 1 page below it.')
    await expect(barTitle(page)).toHaveText(/^Guide .+/)
    const name = (await barTitle(page).textContent())!
    await expect(below(page).getByRole('link')).toHaveCount(1)
    await expect(page.locator('.document-tree > li[aria-level="2"]')).toHaveCount(2)
    await rowAction(page, name, 'Delete')
    await page.locator('[data-knowledge-delete-confirm]').click()
    await expect(news(page)).toContainText('was deleted, with 1 page below it.')
    await page.locator('[data-knowledge-news-close]').press('Enter')
    await expect(news(page)).toHaveCount(0)
    await expect(barTitle(page)).toBeFocused()
  })

  await test.step('the download has the pages as folders', async () => {
    await start(page, team, shop.path)
    const [file] = await Promise.all([page.waitForEvent('download'), barAction(page, 'Download specs and pages (.zip)')])
    const files = unzipSync(readFileSync(await savedAt(file)))
    const texts = Object.fromEntries(Object.entries(files).filter(([path]) => path.includes('/knowledge/')).map(([path, bytes]) => [path.slice(path.indexOf('knowledge/')), strFromU8(bytes)]))
    expect(Object.keys(texts).sort()).toEqual(['knowledge/Guide/Returns.md', 'knowledge/Guide/index.md'])
    expect(texts['knowledge/Guide/Returns.md']).toContain('Within 30 days.')
    await expect(page.locator('[data-knowledge-working]')).toHaveCount(0)
    await expect(stripOf(page).getByRole('alert')).toHaveCount(0)
  })

  for (const width of [390, 320]) {
    await test.step(`${width} pixels wide`, async () => {
      await page.setViewportSize({ width, height: 780 })
      await page.goto(`${new URL(page.url()).origin}${shop.path}/${guide.id}`)
      await expect(below(page).getByRole('link', { name: 'Returns' })).toBeVisible()
      await noWiderThanScreen(page)
      await below(page).locator('[data-knowledge-new-below]').click()
      await expect(dialogOf(page, 'knowledge-note')).toBeVisible()
      await noWiderThanScreen(page)
      await page.keyboard.press('Escape')
      await barAction(page, 'Move…')
      await expect(dialogOf(page, 'knowledge-move')).toBeVisible()
      await noWiderThanScreen(page)
      await expectNoSeriousViolations(page)
      await page.keyboard.press('Escape')
    })
  }

  await test.step('dark, and a window of half the width as with a zoom of 200 %', async () => {
    await page.emulateMedia({ colorScheme: 'dark' })
    for (const size of [{ width: 1280, height: 800 }, { width: 720, height: 450 }]) {
      await page.setViewportSize(size)
      await page.goto(`${new URL(page.url()).origin}${shop.path}/${guide.id}`)
      await expect(below(page).getByRole('link', { name: 'Returns' })).toBeVisible()
      await noWiderThanScreen(page)
      await expectNoSeriousViolations(page)
    }
    await page.goto(`${new URL(page.url()).origin}${shop.path}`)
    await expect(homeOf(page)).toBeVisible()
  })
})
