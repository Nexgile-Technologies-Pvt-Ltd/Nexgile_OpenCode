/**
 * KNW-3: Only you. An Editor keeps pages and files that nobody else sees, not even the owner of the organisation, publishes them into a folder or
 * among the requirements, takes back what nobody else opened, and copies for themselves. Who only reads the project keeps notes, too, and
 * publishes none. The ways in which somebody else could find something of it are tried one by one on the server (`private-areas/__tests__`).
 */
import type { Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { finishCiting, shareConnection } from './support/chat-turns.ts'
import { GONE_FILE, searchFor } from './support/knowledge-page.ts'
import { addFiles, barAction, barTitle, DESK, dialogOf, expectLines, fileOf, giveName, homeOf, knowledgeShop, linesOf, md, menuOf, noWiderThanScreen, openRowMenu, rowAction, rowOf, stripOf, type KnowledgeShop } from './support/knowledge-shop.ts'
import { cards, keepRecording, meetingShop, panelOf, putFound, uploadMeeting, WEEKLY_MEETING } from './support/meeting.ts'
import { showTab } from './support/side-panel.ts'
import { collabStatus, editorContent } from './support/spec-editor.ts'
import { clientOf, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const MEMBER = 'member@acme.test'

const news = (page: Page) => page.locator('[data-knowledge-news]')
const state = (page: Page) => page.locator('[data-bar-part="state"]')
const mine = (page: Page) => page.locator('[data-knowledge-mine]')
const publishing = (page: Page) => dialogOf(page, 'knowledge-publish')
const send = (page: Page) => page.locator('[data-knowledge-publish-save]')
const idIn = (page: Page) => new URL(page.url()).pathname.split('/').at(-1)!
const start = async (page: Page, team: SpecsTeam, path: string) => {
  await page.setViewportSize(DESK)
  await openShown(page, team, path, barTitle(page))
}
const goTo = (page: Page, path: string) => page.goto(`${new URL(page.url()).origin}${path}`)
const isSaved = (page: Page) => expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced', { timeout: 30_000 })
/** Writes at the end of the page that is open; `isNew`: in a paragraph of its own, for the heading is all there is. */
const write = async (page: Page, words: string, isNew = false) => {
  await isSaved(page)
  await editorContent(page).click()
  await page.keyboard.press('Control+End')
  if (isNew) await page.keyboard.press('Enter')
  await page.keyboard.type(words)
  await expect(editorContent(page)).toContainText(words)
  await isSaved(page)
}
/** `from`: what the menu "+" calls it; where the person looks at what is theirs, a new page goes there anyway. */
const newPrivatePage = async (page: Page, name: string, words: string, from: 'mine' | 'page' = 'mine') => {
  await page.locator('[data-tree-add-button]').click()
  await page.locator(`[data-tree-add="${from}"]`).click()
  await expect(dialogOf(page, 'knowledge-note')).toContainText('It goes in My notes')
  await giveName(page, name)
  await expect(barTitle(page)).toHaveText(name)
  await write(page, words, true)
  return idIn(page)
}
const everybodys = async (shop: KnowledgeShop) => (await shop.files()).map((file) => file.name).sort()

test('a page is written where only its person sees it, and published into a folder', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  consoleGuard.allow(/status of 404/)
  const { page: editor, consoleGuard: editorGuard } = team.people[EDITOR]!
  editorGuard.allow(GONE_FILE)
  const shop = await knowledgeShop(team, { [EDITOR]: 'editor' })
  const research = await shop.folder('Research')
  await clientOf(team).call('specs.knowledge.tree.createPage', { params: { orgId: team.orgId, placeId: shop.project.id }, body: { name: 'Prices', under: { folderId: research }, markdown: 'Prices are shown with tax.\n' } })
  await start(editor, team, shop.path)
  await start(page, team, shop.path)

  let ideas = ''
  await test.step('before anything is kept there, the place says what it is for', async () => {
    await expectLines(editor, ['Ours', '  Research', '    Prices', 'Only you', '  My notes'])
    await rowOf(editor, 'My notes').getByRole('link').click()
    await expect(mine(editor)).toHaveAttribute('data-knowledge-mine', 'empty')
    await expect(mine(editor)).toContainText('Only you see what is here, until you publish it.')
    await expect(state(editor)).toHaveText('Only you')
    await expectNoSeriousViolations(editor)
  })

  await test.step('a new page has its sign, and nobody else learns of it', async () => {
    ideas = await newPrivatePage(editor, 'Ideas for payment', 'Pay with the heliotrope card.', 'page')
    await expect(state(editor)).toHaveText('Only you')
    await expect(state(editor).locator('svg')).toBeVisible()
    await expectLines(editor, ['Ours', '  Research', '    Prices', 'Only you', '  My notes', '    Ideas for payment'])
    await showTab(editor, 'connections')
    await expect(editor.locator('[data-knowledge-fact="reach"]')).toContainText('Only you')
    await expectNoSeriousViolations(editor)

    expect(await everybodys(shop)).toEqual(['Prices'])
    await page.reload()
    await expectLines(page, ['Ours', '  Research', '    Prices', 'Only you', '  My notes'])
    await goTo(page, `${shop.path}/${ideas}`)
    await expect(page.locator('[data-knowledge-file-gone]')).toBeVisible()
    await expect(page.getByText('Ideas for payment')).toHaveCount(0)
    await goTo(page, shop.path)
    await expect(homeOf(page)).toBeVisible()
    await searchFor(page, 'heliotrope')
    await expect(page.locator('[data-knowledge-hit], [data-knowledge-named-file]')).toHaveCount(0)
  })

  await test.step('a page below it, a link to a page of everybody, and the same after a reload and in a second tab', async () => {
    await editorContent(editor).click()
    await editor.keyboard.press('Control+End')
    await editor.keyboard.press('Enter')
    await editor.keyboard.type('/page')
    await editor.getByRole('option', { name: 'Page below this one' }).click()
    await expect(dialogOf(editor, 'knowledge-note')).toContainText('It goes in My notes / Ideas for payment')
    await giveName(editor, 'Vouchers')
    await expect(editorContent(editor).getByRole('link', { name: 'Vouchers' })).toBeVisible()
    await isSaved(editor)
    const lines = ['Ours', '  Research', '    Prices', 'Only you', '  My notes', '    Ideas for payment', '      Vouchers']
    await expectLines(editor, lines)
    await editor.reload()
    await expectLines(editor, lines)
    await expect(editorContent(editor)).toContainText('Pay with the heliotrope card.')
    const second = await editor.context().newPage()
    await second.setViewportSize(DESK)
    await second.goto(editor.url())
    await expectLines(second, lines)
    await expect(state(second)).toHaveText('Only you')
    // what is written in one is in the other
    await write(editor, ' Or later.')
    await expect(editorContent(second)).toContainText('Or later.')
    await second.close()
    expect(await everybodys(shop)).toEqual(['Prices'])
  })

  await test.step('its person finds it, with the sign, beside what everybody finds', async () => {
    await expect(async () => {
      const hits = await searchFor(editor, 'heliotrope')
      await expect(hits).toHaveCount(1, { timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    const hit = editor.locator('[data-knowledge-hit]')
    await expect(hit.locator('[data-only-you]')).toHaveText('Only you')
    await expectNoSeriousViolations(editor)
    await searchFor(editor, 'payment')
    await expect(editor.locator('[data-knowledge-named-file]').filter({ hasText: 'Ideas for payment' }).locator('[data-only-you]')).toBeVisible()
    await searchFor(editor, 'prices')
    await expect(editor.locator('[data-knowledge-hit]').first()).toBeVisible()
    await expect(editor.locator('[data-knowledge-hits] [data-only-you]')).toHaveCount(0)
  })

  await test.step('published into a folder: the same address, for everybody', async () => {
    await start(editor, team, `${shop.path}/${ideas}`)
    await editor.locator('[data-knowledge-publish]').click()
    await expect(publishing(editor)).toContainText('Everybody here can read it from then on, and it cannot become private again.')
    await expect(publishing(editor)).toContainText('What is below it stays with you')
    await expectNoSeriousViolations(editor)
    await publishing(editor).getByRole('radio', { name: 'Research' }).check()
    await send(editor).dblclick()
    await expect(news(editor)).toContainText('Ideas for payment is published. Everybody here can read it now.')
    await expect(publishing(editor)).toHaveCount(0)
    expect(idIn(editor)).toBe(ideas)
    await expect(state(editor)).not.toHaveText('Only you')
    await expect(editor.locator('[data-knowledge-publish]')).toHaveCount(0)
    await expect(editorContent(editor)).toContainText('Pay with the heliotrope card.')
    await expect(editorContent(editor)).toContainText('Or later.')
    await expectLines(editor, ['Ours', '  Research', '    Ideas for payment', '    Prices', 'Only you', '  My notes', '    Ideas for payment', '      Vouchers'])
    expect(await everybodys(shop)).toEqual(['Ideas for payment', 'Prices'])
  })

  await test.step('the owner of the organisation reads it now and finds it; what is below it is still private', async () => {
    await goTo(page, `${shop.path}/${ideas}`)
    await expect(barTitle(page)).toHaveText('Ideas for payment')
    await expect(editorContent(page)).toContainText('Pay with the heliotrope card.')
    // its history begins with what was published
    expect((await clientOf(team).call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: ideas } })).versions).toHaveLength(1)
    const child = await editorContent(page).getByRole('link', { name: 'Vouchers' }).getAttribute('href')
    await goTo(page, new URL(child!, page.url()).pathname)
    await expect(page.locator('[data-knowledge-file-gone]')).toBeVisible()
    await expect(page.getByText('Vouchers')).toHaveCount(0)
    await goTo(page, shop.path)
    await expect(async () => {
      await expect(await searchFor(page, 'heliotrope')).toHaveCount(1, { timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    await expect(page.locator('[data-only-you]')).toHaveCount(0)
  })
})

test('kept private and copied, a name that is taken, and a page that becomes a requirement', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  consoleGuard.allow(/status of 404/)
  const { page: editor, consoleGuard: editorGuard } = team.people[EDITOR]!
  editorGuard.allow(/status of (404|409)/)
  const shop = await knowledgeShop(team, { [EDITOR]: 'editor' })
  await start(editor, team, shop.path)
  await start(page, team, shop.path)
  const newPage = async (name: string) => {
    await editor.locator('[data-tree-add-button]').click()
    await editor.locator('[data-tree-add="page"]').click()
    await giveName(editor, name)
    await expect(barTitle(editor)).toHaveText(name)
    await isSaved(editor)
    return idIn(editor)
  }

  await test.step('a page that nobody else opened yet is taken back', async () => {
    await start(editor, team, shop.path)
    const id = await newPage('Second thoughts')
    expect(await everybodys(shop)).toEqual(['Second thoughts'])
    await editor.locator('[data-knowledge-keep-private]').dblclick()
    await expect(news(editor)).toContainText('Only you see Second thoughts now.')
    await expect(state(editor)).toHaveText('Only you')
    expect(idIn(editor)).toBe(id)
    await expectLines(editor, ['Ours', 'Only you', '  My notes', '    Second thoughts'])
    expect(await everybodys(shop)).toEqual([])
    // it is written on as before
    await write(editor, 'Not yet.', true)
    await goTo(page, `${shop.path}/${id}`)
    await expect(page.locator('[data-knowledge-file-gone]')).toBeVisible()
  })

  let read = ''
  await test.step('one that somebody else opened is not; a copy for oneself is the way', async () => {
    await start(editor, team, shop.path)
    read = await newPage('Returns')
    await expect(editor.locator('[data-knowledge-keep-private]')).toBeVisible()
    await goTo(page, `${shop.path}/${read}`)
    await expect(barTitle(page)).toHaveText('Returns')
    await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced', { timeout: 30_000 })
    // the page is open since before that
    const keep = editor.locator('[data-knowledge-keep-private]')
    if (await keep.isVisible()) {
      await keep.click()
      await expect(stripOf(editor).getByRole('alert')).toContainText('Others could read this already, so it cannot become private. Make a private copy.')
    }
    await editor.reload()
    await expect(barTitle(editor)).toHaveText('Returns')
    await expect(keep).toHaveCount(0)
    await barAction(editor, 'Make a private copy')
    await expect(news(editor)).toContainText('Returns is your copy. Only you see it.')
    await expect(state(editor)).toHaveText('Only you')
    expect(idIn(editor)).not.toBe(read)
    await expectLines(editor, ['Ours', '  Returns', 'Only you', '  My notes', '    Returns', '    Second thoughts'])
    expect(await everybodys(shop)).toEqual(['Returns'])
  })

  await test.step('the copy cannot be published under the name of the other, and asks for one', async () => {
    await editor.locator('[data-knowledge-publish]').click()
    await send(editor).click()
    const name = editor.locator('[data-knowledge-publish-name]')
    await expect(name).toHaveValue('Returns')
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expectNoSeriousViolations(editor)
    await name.fill('Returns, second draft')
    await send(editor).click()
    await expect(barTitle(editor)).toHaveText('Returns, second draft')
    expect(await everybodys(shop)).toEqual(['Returns', 'Returns, second draft'])
  })

  await test.step('a page becomes a requirement, and leaves the private place', async () => {
    await rowOf(editor, 'Second thoughts').getByRole('link').click()
    await expect(barTitle(editor)).toHaveText('Second thoughts')
    await editor.locator('[data-knowledge-publish]').click()
    await publishing(editor).locator('[data-knowledge-publish-to="requirements"]').check()
    await expect(publishing(editor).getByRole('radio', { name: 'The top level' })).toBeChecked()
    await expectNoSeriousViolations(editor)
    await send(editor).click()
    await expect(editor).toHaveURL(/\/features\/second-thoughts$/)
    await expect(editorContent(editor)).toContainText('Not yet.')
    await goTo(page, `${specsPaths.project(team.orgSlug, shop.project.key)}/features/second-thoughts`)
    await expect(editorContent(page)).toContainText('Not yet.')
    await start(editor, team, shop.path)
    await expectLines(editor, ['Ours', '  Returns', '  Returns, second draft', 'Only you', '  My notes'])
  })
})

test('files and folders of one\'s own, deleted and brought back; who only reads the project publishes nothing; slow answers', async ({ browser, page, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of 404/)
  const team = await specsTeam(browser, [{ email: MEMBER, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  for (const email of [MEMBER, VIEWER]) team.people[email]!.consoleGuard.allow(/status of 404/)
  const shop = await knowledgeShop(team, { [MEMBER]: 'viewer', [VIEWER]: 'viewer' })
  await clientOf(team).call('specs.knowledge.tree.createPage', { params: { orgId: team.orgId, placeId: shop.project.id }, body: { name: 'Prices', under: null, markdown: 'Prices are shown with tax.\n' } })
  const reader = team.people[MEMBER]!.page
  await start(reader, team, shop.path)

  await test.step('a reader of the project adds a folder and files for themselves alone', async () => {
    await reader.locator('[data-tree-add-button]').click()
    expect((await menuOf(reader)).map((line) => line.trim())).toEqual(['New private page'])
    await reader.keyboard.press('Escape')
    await rowOf(reader, 'My notes').getByRole('link').click()
    await expect(mine(reader)).toContainText('You can read here and not add anything, so it stays with you.')
    await rowAction(reader, 'My notes', 'New folder')
    await giveName(reader, 'Reading')
    await expect(barTitle(reader)).toHaveText('Reading')
    await addFiles(reader, [md('what-i-read.md', 'About the celadon rule.')])
    await expectLines(reader, ['Ours', '  Prices', 'Only you', '  My notes', '    Reading', '      what-i-read.md'])
    await rowOf(reader, 'what-i-read.md').getByRole('link').click()
    await expect(state(reader)).toHaveText('Only you')
    await expect(reader.locator('[data-knowledge-publish], [data-knowledge-keep-private]')).toHaveCount(0)
    await expectNoSeriousViolations(reader)
    await openRowMenu(reader, 'what-i-read.md')
    expect((await menuOf(reader)).join(' ')).not.toContain('Publish')
    await reader.keyboard.press('Escape')
    // of what is everybody's a reader changes nothing
    await rowOf(reader, 'Prices').getByRole('link').click()
    await expect(barTitle(reader)).toHaveText('Prices')
    await expect(state(reader)).not.toHaveText('Only you')
    await barAction(reader, 'Make a private copy')
    await expect(news(reader)).toContainText('Prices is your copy.')
    expect(await everybodys(shop)).toEqual(['Prices'])
  })

  await test.step('who has the view-only role of the organisation has no such place', async () => {
    const viewer = team.people[VIEWER]!.page
    await start(viewer, team, shop.path)
    await expect.poll(() => linesOf(viewer)).toEqual(['Ours', '  Prices'])
    await goTo(viewer, `${shop.path}?show=mine`)
    await expect(mine(viewer)).toContainText('Only people with a role on the whole place can keep something for themselves here.')
    await expect(viewer.locator('[data-tree-add-button]')).toHaveCount(0)
  })

  await test.step('deleted with everything in it, and brought back from a list of its own', async () => {
    await rowAction(reader, 'Reading', 'Delete')
    await reader.locator('[data-knowledge-delete-confirm]').click()
    await expect(news(reader)).toContainText('Reading was deleted, with 1 file below it.')
    await expectLines(reader, ['Ours', '  Prices', 'Only you', '  My notes', '    Prices'])
    await start(page, team, `${shop.path}?show=deleted`)
    await expect(barTitle(page)).toHaveText('Deleted')
    await expect(page.locator('[data-knowledge-deletion]')).toHaveCount(0)
    await rowOf(reader, 'My notes').getByRole('link').click()
    await barAction(reader, 'Deleted')
    await expect(reader).toHaveURL(/show=mine-deleted/)
    await expect(reader.locator('[data-knowledge-deletion]')).toHaveCount(1)
    await reader.getByRole('button', { name: 'Bring back Reading' }).click()
    await expect(news(reader)).toContainText('Reading is back.')
    await expect(rowOf(reader, 'Reading')).toBeVisible()
  })

  await test.step('every answer takes three seconds: it waits in words, and a second press does nothing', async () => {
    await reader.route('**/api/v1/**', async (route) => {
      if (/\/(events|collab)/.test(route.request().url())) return route.fallback()
      await new Promise((done) => setTimeout(done, 3_000))
      await route.fallback()
    })
    await rowOf(reader, 'Prices').last().getByRole('link').click()
    await expect(barTitle(reader)).toHaveText('Prices')
    await goTo(reader, `${shop.path}?show=mine`)
    await expect(mine(reader)).toBeVisible({ timeout: 60_000 })
    await expect(rowOf(reader, 'My notes')).toBeVisible({ timeout: 60_000 })
    await rowAction(reader, 'My notes', 'New page')
    await reader.locator('[data-knowledge-name]').fill('Slowly')
    await reader.locator('[data-knowledge-name-save]').dblclick()
    await expect(barTitle(reader)).toHaveText('Slowly', { timeout: 60_000 })
    await reader.unroute('**/api/v1/**')
    await expect.poll(async () => (await linesOf(reader)).filter((line) => line.includes('Slowly'))).toEqual(['    Slowly'])
  })
})

test('an answer of the agent says which of its sources only its person sees', async ({ page, browser, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  const client = clientOf(team)
  await start(page, team, shop.path)
  const ideas = await newPrivatePage(page, 'Ideas for payment', 'Pay with a heliotrope voucher.')
  const { file: prices } = (await client.call('specs.knowledge.tree.createPage', { params: { orgId: team.orgId, placeId: shop.project.id }, body: { name: 'Prices', under: null, markdown: 'Prices are shown with tax.\n' } }))
  await shareConnection(team, model)
  const { chat } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: shop.project.id }, body: {} }, { idempotencyKey: randomUUID() })
  await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: chat.id }, body: { text: 'How can people pay?' } }, { idempotencyKey: randomUUID() })
  await finishCiting(team.orgId, chat.id, `With a voucher [kb:${ideas}], at prices with tax [kb:${prices.id}].`, undefined, [ideas])
  const item = page.locator(`[data-chat-item="${chat.id}"]`)
  await openShown(page, team, `${specsPaths.project(team.orgSlug, shop.project.key)}/ask`, item)
  await item.click()
  const answer = page.locator('[data-chat-message="agent"]')
  await expect(answer.locator('[data-citation="kb"]')).toHaveCount(2)
  await expect(answer.getByRole('link', { name: 'Only you: Ideas for payment' })).toBeVisible()
  await expect(answer.getByRole('link', { name: /Prices/ })).not.toContainText('Only you')
  await expect(answer.locator('[data-answer-private-files]')).toHaveText('This answer used 1 page that only you see.')
  await expectNoSeriousViolations(page)

  // once it is published, there is nothing to say about it
  await client.call('specs.knowledge.private.publish', { params: { orgId: team.orgId, fileId: ideas }, body: { to: { kind: 'knowledge' } } })
  await page.reload()
  await item.click()
  await expect(answer.locator('[data-citation="kb"]')).toHaveCount(2)
  await expect(answer).not.toContainText('nly you')
})

test('a recording that nobody opened is kept private, with what an agent found in it, and plays for the others once it is published', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { page: editor, consoleGuard: editorGuard } = team.people[EDITOR]!
  editorGuard.allow(GONE_FILE)
  const shop = await meetingShop(team, { [EDITOR]: 'editor' })
  const folder = (await clientOf(team).call('specs.knowledge.project.folders.create', { params: shop.params, body: { name: 'Meetings', parentId: null } })).folder.id
  const file = await uploadMeeting(shop, WEEKLY_MEETING)
  await clientOf(team).call('specs.knowledge.tree.move', { params: { orgId: team.orgId, placeId: shop.project.id }, body: { item: { fileId: file }, under: { folderId: folder } } })
  await keepRecording(shop, file, 310)
  await putFound(shop, file, WEEKLY_MEETING)
  const spoken = (at: Page) => fileOf(at).locator('[data-spoken-line="92"]')
  const plays = async (at: Page) => {
    await at.locator('[data-player-button]').click()
    await expect(at.locator('[data-knowledge-player="playing"]')).toBeVisible()
    await at.locator('[data-player-button]').click()
    await expect(at.locator('[data-knowledge-player="still"]')).toBeVisible()
  }

  await test.step('Keep private stands in the bar of the new recording, beside what was decided in it', async () => {
    await start(page, team, shop.filePath(file))
    await expect(cards(page)).toHaveCount(4)
    await expect(page.locator('[data-knowledge-keep-private]')).toBeVisible()
    await expectNoSeriousViolations(page)
  })

  await test.step('it is private then: the recording plays, and nothing of it is left in the project', async () => {
    await page.locator('[data-knowledge-keep-private]').click()
    await expect(news(page)).toContainText(`Only you see ${WEEKLY_MEETING.file} now.`)
    await expect(state(page)).toHaveText('Only you')
    await expectLines(page, ['Ours', '  Meetings', 'Only you', '  My notes', `    ${WEEKLY_MEETING.file}`])
    await expect(spoken(page)).toContainText('Take the higher number.')
    await plays(page)
    await expect(cards(page)).toHaveCount(0)
    await expect(panelOf(page)).toContainText('Only you can see this file. Publish it first')
    await expectNoSeriousViolations(page)
    await start(editor, team, `${specsPaths.project(team.orgSlug, shop.project.key)}/knowledge`)
    await expectLines(editor, ['Ours', '  Meetings'])
    await expect(await searchFor(editor, 'higher number')).toHaveCount(0)
    await goTo(editor, shop.filePath(file))
    await expect(editor.locator('[data-knowledge-file-gone]')).toBeVisible()
  })

  await test.step('published, everybody hears it, and an agent can look for decisions again', async () => {
    await page.locator('[data-knowledge-publish]').click()
    await publishing(page).getByRole('radio', { name: 'Meetings' }).check()
    await send(page).click()
    await expect(news(page)).toContainText(`${WEEKLY_MEETING.file} is published. Everybody here can read it now.`)
    await expect(page.locator('[data-knowledge-keep-private]')).toHaveCount(0)
    await editor.reload()
    await expect(spoken(editor)).toContainText('Take the higher number.', { timeout: 60_000 })
    await plays(editor)
    await expect(editor.locator('[data-meeting-hint="none"]')).toBeVisible()
    await expectLines(editor, ['Ours', '  Meetings', `    ${WEEKLY_MEETING.file}`])
  })
})

test('on a phone, in the dark, and at 200 %', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(GONE_FILE)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  await shop.folder('Research')
  await start(page, team, shop.path)
  const ideas = await newPrivatePage(page, 'Ideas for payment with a card, a voucher, or later', 'Pay later.')
  for (const width of [390, 320]) {
    await test.step(`${width} pixels wide`, async () => {
      await page.setViewportSize({ width, height: 780 })
      await goTo(page, `${shop.path}?show=mine`)
      await expect(mine(page).getByRole('link', { name: /^Ideas for payment/ })).toBeVisible()
      await noWiderThanScreen(page)
      await expectNoSeriousViolations(page)
      await goTo(page, `${shop.path}/${ideas}`)
      await expect(fileOf(page)).toBeVisible()
      await expect(state(page)).toHaveText('Only you')
      await noWiderThanScreen(page)
      // beside a long name there is no room for the button, so it is in the menu
      await barAction(page, 'Publish')
      await expect(publishing(page).getByRole('radio', { name: 'Research' })).toBeVisible()
      await noWiderThanScreen(page)
      await expectNoSeriousViolations(page)
      await page.keyboard.press('Escape')
      await expect(publishing(page)).toHaveCount(0)
    })
  }
  await test.step('dark, and a window of half the width as with a zoom of 200 %', async () => {
    await page.emulateMedia({ colorScheme: 'dark' })
    for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }, { width: 720, height: 450 }]) {
      await page.setViewportSize(size)
      await goTo(page, `${shop.path}/${ideas}`)
      await expect(state(page)).toHaveText('Only you')
      await noWiderThanScreen(page)
      await expectNoSeriousViolations(page)
      await goTo(page, `${shop.path}?show=mine`)
      await expect(mine(page).getByRole('link', { name: /^Ideas for payment/ })).toBeVisible()
      await noWiderThanScreen(page)
      await expectNoSeriousViolations(page)
    }
  })
})
