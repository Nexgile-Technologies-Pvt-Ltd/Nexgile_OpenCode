/**
 * LST (epic #2305 of #2293): the pages inside an open workspace, in a real one. `every-page.e2e.ts` and `full-pages.e2e.ts` hold the pages around it against
 * a low window, letters set larger in the browser, a contrast theme and paper; this does it with the app itself, with long names and an answer with a
 * table, code and a long address in it. What it found: in a window of 360 pixels (a laptop at 200 %) the message box could not be reached, with letters of
 * twice the size the signs of a bar lay over each other, a printed chat ended with the first screen or was an empty sheet, and on a phone each list could
 * be pushed aside into an empty page.
 */
import type { Page } from '@playwright/test'
import { lostInHighContrast } from '@nexgile/ui/high-contrast'
import { lostInLowWindow } from '@nexgile/ui/low-window'
import { lostOnPaper } from '@nexgile/ui/on-paper'
import { pdfFile } from '../../platform-api/src/doc-files/__tests__/pdf-files.ts'
import { expect, test } from './support/fixtures.ts'
import { nameOf, slugOf } from './support/full-org.ts'
import { hasLoaded, layoutProblems, standsStill } from './support/layout.ts'
import { setLetters } from './support/letters.ts'
import { littleRoom } from './support/little-room.ts'
import { freshOwner } from './support/notifications.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { sideways } from './support/sideways.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const FOUND = 'What I found in the billing service'
/** An answer with everything that is wider than a phone. */
const ANSWER = [
  `# ${FOUND}`, `The table says it all, and \`${slugOf(0)}\` is the long one.`, '',
  '| File | Lines | What it does |', '|---|---:|---|', ...[0, 1, 2, 3].map((n) => `| src/a/long/way/${slugOf(n)}.ts | ${n * 1234} | ${nameOf(n)} |`), '',
  '```ts', `export const ${'x'.repeat(90)} = 'the end of the line'`, '```', '',
  `- ${nameOf(1)}`, '- https://example.test/a/very/long/address/that/has/no/end/and/goes/on/and/on/and/on/and/on', '', `> ${nameOf(0)}`,
].join('\n')

const PLACES = [
  'allSessions', 'projects', 'workflows', 'automations', 'hooks', 'steering', 'skills', 'sources', 'specs', 'work-items', 'artifacts',
  'settings/app', 'settings/labels', 'settings/modes', 'settings/mcp', 'settings/memory', 'settings/plugins', 'settings/appearance', 'settings/directory', 'settings/skills-marketplace',
]

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.use({ orgOwner: freshOwner('inside') })
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

/** What does not fit, but for an example in a field, a word that is longer than a narrow column, a path or an address, and the head of a table that goes along when its rows are pushed aside. */
async function doesNotFit(page: Page): Promise<string[]> {
  const found = await layoutProblems(page, '[role="textbox"] + div')
  return found.flatMap(({ kind, text, where }) => {
    const [word = '', all = ''] = text.split(' in ', 2)
    return kind === 'cut hint' || (kind === 'outside' && where.startsWith('th>')) || (kind === 'broken word' && (word.length > 12 || /[_/@-]/.test(all))) ? [] : [`${kind}: ${text} (${where})`]
  })
}

test('each page of an open workspace fits a phone, a low window and large letters, and loses nothing in a contrast theme and on paper @slow', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(900_000)
  allowFakeGithubFavicon(consoleGuard)
  const model = await scriptedModel(() => ({ content: ANSWER }))
  const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { name: nameOf(0, 80) })
  const box = page.getByTestId('project-chat-input')
  await box.fill(nameOf(0))
  await box.press('Enter')
  await expect(page.getByText(FOUND).last()).toBeVisible({ timeout: 90_000 })

  const only = process.env.NEXGILE_WALK_ONLY?.split(',')
  const lost: string[] = []
  for (const place of ['chat', ...PLACES]) {
    if (only && !only.includes(place)) continue
    await test.step(place, async () => {
      const look = async (at: string, [width, height]: readonly [number, number], ways: readonly ((page: Page) => Promise<readonly string[]>)[]) => {
        await page.setViewportSize({ width, height })
        await hasLoaded(page)
        await standsStill(page)
        for (const way of ways) lost.push(...(await way(page)).map((one) => `${place}, ${at}: ${one}`))
      }
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(place === 'chat' ? route : place)}`)
      await hasLoaded(page)
      // the colour that somebody gives to a label is theirs, and the dot in it says nothing that the table does not
      await look('at a desk', [1440, 900], [doesNotFit, sideways, async () => (await lostInHighContrast(page)).filter((one) => !(place === 'settings/labels' && one.startsWith('a sign cannot be seen: circle')))])
      await look('on paper', [1440, 900], [lostOnPaper])
      await look('on a phone', [390, 844], [doesNotFit, sideways])
      // at a desk the settings are a dialog, and it was gone when the window got narrow: this test looked at the chat behind it
      if (place.startsWith('settings/')) expect(new URL(page.url()).searchParams.get('route')).toBe(place)
      for (const size of [[640, 360], [320, 256]] as const) await look(`at ${size.join(' x ')}`, size, [lostInLowWindow, sideways, () => littleRoom(page, 0.3, '#main :is(h1, h2):not([role="alert"] *)')])
      await setLetters(page, 32)
      for (const size of [[1280, 900], [390, 844]] as const) await look(`with letters of twice the size at ${size[0]}`, size, [doesNotFit, lostInLowWindow, sideways])
      await setLetters(page, 16)
    })
  }
  expect(lost).toEqual([])
})

test('a long chat is printed whole, from a wide window and from a phone, without what is only for the screen', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, browserName }) => {
  test.skip(browserName !== 'chromium', 'Playwright makes a PDF in Chromium only')
  test.setTimeout(300_000)
  allowFakeGithubFavicon(consoleGuard)
  let answers = 0
  const model = await scriptedModel(() => ({ content: `Answer ${++answers}.\n\n${ANSWER}` }))
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
  await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=allSessions`)
  const box = page.locator('[data-panel-role="content"] [contenteditable="true"]').first()
  // one more than a page draws at first
  const QUESTIONS = 22
  for (let n = 1; n <= QUESTIONS; n++) {
    await box.click()
    await page.keyboard.type(`Question ${n} of many?`)
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-response-footer]').last()).toBeVisible()
    await expect(page.getByText(`Question ${n} of many?`).last()).toBeVisible()
  }
  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    await page.setViewportSize({ width, height })
    await page.reload()
    await hasLoaded(page)
    await expect(page.getByText(`Question ${QUESTIONS} of many?`).last()).toBeVisible()
    const { pages } = await pdfFile(new Uint8Array(await page.pdf({ format: 'A4' })))
    const text = pages.map((sheet) => sheet.text).join(' ').replace(/\s+/g, ' ')
    for (let n = 1; n <= QUESTIONS; n++) expect(text, `${width} pixels wide`).toContain(`Question ${n} of many?`)
    expect(text).toContain('the end of the line')
    expect(text).not.toContain('Favorites')
    expect(text).not.toContain('Describe a task')
  }
})
