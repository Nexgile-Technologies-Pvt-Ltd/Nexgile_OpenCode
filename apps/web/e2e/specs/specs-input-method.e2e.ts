/**
 * A person who writes Japanese (`packages/ui/src/lib/input-method.ts`): the title of a work item saves with Enter, and the
 * Enter that only picks the word of the input method used to save the half of it. Chromium composes the word itself,
 * as with an input method of the system.
 */
import { itemBox } from './support/item-screen.ts'
import { clientOf, createProject, expect, specsPaths, test } from './support/specs-fixtures.ts'

test('the Enter that picks a Japanese word saves nothing; the next one saves the whole title', async ({ page, browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'only Chromium can be told to compose a word')
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Input', key: 'IM' })
  const client = clientOf(team)
  const item = await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Rooms' } })
  const saves: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'PATCH') saves.push((r.postDataJSON() as { title?: string }).title ?? '')
  })
  await page.goto(specsPaths.item(team.orgSlug, 'IM', item.key))
  const shown = page.locator('[data-item-title], [data-item-field="title"]').first()
  await expect(shown).toBeVisible()
  const title = await itemBox(page, 'title')
  await expect(title).toHaveValue('Rooms')
  await title.fill('')

  const system = await page.context().newCDPSession(page)
  await system.send('Input.imeSetComposition', { text: 'よやく', selectionStart: 3, selectionEnd: 3 })
  await page.keyboard.press('Enter')
  await system.send('Input.insertText', { text: '予約' })
  await expect(title).toHaveValue('予約')
  await page.keyboard.press('Enter')
  await expect.poll(() => saves).toEqual(['予約'])
  await page.reload()
  await expect(shown).toBeVisible()
  await expect(await itemBox(page, 'title')).toHaveValue('予約')
})
