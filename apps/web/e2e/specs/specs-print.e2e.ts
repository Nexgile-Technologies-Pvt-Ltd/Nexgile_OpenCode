/**
 * A page on paper (Ctrl+P, `apps/web/src/print.css`): the shell is as high as the window and its areas scroll by
 * themselves, so the paper used to hold the first screen of a page, cut off at the right, with the agent's panel over it.
 *
 * - A design document of 40 sections, open beside the agent, in the dark theme: the PDF holds each section, in their
 *   order, on several A4 sheets, with nothing of the agent, the tabs or the header; every letter is dark.
 * - The usage page of the organisation's settings: the last part of the page is there, the menu of the settings is not.
 * - The pages of a project that scroll sideways or beside the text: the board has every column, the roadmap is a list with its dates,
 *   the scope has every requirement, Knowledge has its name and its files, a file of it has its name, the contents take the paper that is chosen, and names are
 *   there in full. Bars and switches keep the colour that says what they say, in the dark theme too.
 */
import { pdfFile } from '../../../platform-api/src/doc-files/__tests__/pdf-files.ts'
import { en } from '../support/session-checks.ts'
import { buildBigProject } from './support/big-project.ts'
import { clientOf, createProject, createSpec, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'
import { addFiles } from './support/knowledge-shop.ts'
import { editorContent, seedDocument } from './support/spec-editor.ts'

const A4 = { format: 'A4', printBackground: true, margin: { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' } } as const
const SECTIONS = Array.from({ length: 40 }, (_, n) => n + 1)

test('a page is printed whole, without the bars and the panels around it', async ({ page, browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'Playwright makes a PDF in Chromium only')
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Print', key: 'PR' })
  const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'system_design', name: 'paper', title: 'Paper', scope: 'service' } })
  await seedDocument(team, doc.id, `# Paper\n\n${SECTIONS.map(n => `## Section ${n}\n\nThis is what section ${n} says, in a sentence or two. It goes on for a while, so that it takes a second line.\n`).join('\n')}`)

  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(`${specsPaths.project(team.orgSlug, 'PR')}/design/paper`)
  await expect(editorContent(page)).toContainText('This is what section 40 says')
  await page.keyboard.press('Alt+j')
  await expect(page.locator('[data-agent-drawer]')).toBeVisible()
  const printed = async () => {
    const file = await pdfFile(new Uint8Array(await page.pdf(A4)))
    return { sheets: file.pages.length, text: file.pages.map(p => p.text).join(' ').replace(/\s+/g, ' ') }
  }
  const paper = await printed()
  expect(paper.sheets).toBeGreaterThan(2)
  expect([...paper.text.matchAll(/This is what section (\d+) says/g)].map(m => Number(m[1]))).toEqual(SECTIONS)
  for (const word of [en('specs.agent.chat.questionLabel'), en('specs.project.tabs.items')]) expect(paper.text).not.toContain(word)

  // black on white: no light letter, no dark area
  await page.emulateMedia({ media: 'print', colorScheme: 'dark' })
  const wrong = await page.locator('#main').evaluate(main => [...main.querySelectorAll('*')].filter((x) => {
    const parts = (of: string) => (of.match(/[\d.]+/g) ?? []).map(Number)
    const [r = 255, g = 255, b = 255, a = 1] = parts(getComputedStyle(x).backgroundColor)
    return x.checkVisibility() && ((a > 0 && Math.min(r, g, b) < 190) || Math.max(...parts(getComputedStyle(x).color).slice(0, 3)) > 90)
  }).map(x => x.outerHTML.slice(0, 120)))
  expect(wrong).toEqual([])
  await page.emulateMedia({ media: null, colorScheme: null })

  await page.goto(`/o/${team.orgSlug}/settings/usage`)
  await expect(page.getByRole('heading', { name: en('web.settings.usage.daily.title') })).toBeVisible()
  const usage = await printed()
  expect(usage.text).toContain(en('web.settings.usage.daily.title'))
  expect(usage.text).not.toContain(en('web.settings.audit.title'))
})

test('the pages of a project that scroll by themselves are whole on paper, with their names, their dates and their colours', async ({ browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'Playwright makes a PDF in Chromium only')
  test.setTimeout(180_000)
  const shop = await buildBigProject(browser, specsTeam)
  const { team, project } = shop
  const page = team.owner.page
  const base = specsPaths.project(team.orgSlug, project.key)
  const LONG = 'A basket that was begun on a phone is found again on every other device of the same customer, whichever comes first'
  const params = { orgId: team.orgId, projectId: project.id }
  // more requirements than a column of the scope draws at once
  const till = await createSpec(team, project.id, { name: 'Sell in the shop', type: 'feature' })
  const MANY = Array.from({ length: 60 }, (_, n) => `Way to pay ${n + 1}`)
  await seedDocument(team, till.documents.find((one) => one.kind === 'requirements')!.id, `# Requirements Document\n\n## Requirements\n\n${MANY.map((title, n) => `### Requirement ${n + 1}: ${title}\n\n**User Story:** As a customer, I want this.\n\n#### Acceptance Criteria\n\n1. THE SYSTEM SHALL offer way ${n + 1}.\n`).join('\n')}`)
  await clientOf(team).call('specs.workItems.create', { params, body: { title: LONG, dueDate: new Date().toISOString().slice(0, 10) } })
  const items = (await clientOf(team).call('specs.workItems.list', { params, query: { limit: 100 } })).items
  const paper = async (path: string, shown: string, media: 'light' | 'dark' = 'light') => {
    await page.emulateMedia({ colorScheme: media })
    await openShown(page, team, base + path, page.locator(shown).first())
    // a folder is read on its own
    await expect(page.locator('#main').getByText(en('specs.knowledge.loading'), { exact: true })).toHaveCount(0)
    const file = await pdfFile(new Uint8Array(await page.pdf(A4)))
    return { size: file.pages[0]!, text: file.pages.map((p) => p.text).join(' ').replace(/\s+/g, ' ') }
  }

  // every column, also those that are beside the screen, and a name in full
  const board = await paper('/items/board', '[data-board-card]')
  for (const status of ['backlog', 'ready', 'inProgress', 'inReview'] as const) expect(board.text).toContain(en(`specs.workItems.status.${status}`))
  for (const item of items.filter((one) => one.status === 'in_progress')) expect(board.text).toContain(item.title!)
  expect(board.text).toContain(LONG)
  expect(board.text).not.toContain(en('specs.views.board.moveTo'))
  expect((await paper('/items', '.work-title')).text).toContain(LONG)

  // the chart is months wide and draws only what is in view: a list with the dates in its place
  const roadmap = await paper('/items/roadmap', '[data-roadmap-bar]')
  const dated = items.filter((one) => one.dueDate)
  expect(dated.length).toBeGreaterThan(20)
  for (const item of dated) expect(roadmap.text).toContain(`${item.key} ${item.title}`)
  expect(roadmap.text).toContain(en('specs.workItems.field.dueDate'))
  expect(roadmap.text).not.toContain(en('specs.views.roadmap.zoom'))
  await expect(page.locator('[data-roadmap-paper]')).toHaveCount(0)

  const scope = await paper('/scope', '[data-scope-card]')
  for (const column of ['must', 'should', 'could', 'notNow', 'unsorted'] as const) expect(scope.text).toContain(en(`specs.scope.column.${column}`))
  await expect(page.locator('[data-scope-column="unsorted"] [data-scope-more]')).toBeVisible()
  for (const title of MANY) expect(scope.text).toContain(`${title} `)

  const knowledge = await paper('/knowledge', '[data-knowledge-tree]')
  expect(knowledge.text.trim().startsWith(en('specs.project.tabs.knowledge'))).toBe(true)
  for (const name of ['Kick-off with customer service', 'Tax in 9 countries', 'Words we use']) expect(knowledge.text).toContain(name)

  // a file that is no note has its name in the bar only
  await openShown(page, team, `${base}/knowledge`, page.locator('[data-knowledge-tree]'))
  await addFiles(page, [{ name: 'Prices of the till.csv', mimeType: 'text/csv', buffer: Buffer.from('article,price\nBasket,90\n') }])
  const prices = async () => (await clientOf(team).call('specs.knowledge.project.list', { params, query: { limit: 100 } })).items.find((one) => one.name === 'Prices of the till.csv')
  await expect.poll(async () => (await prices())?.status, { timeout: 60_000 }).toBe('ready')
  const file = await paper(`/knowledge/${(await prices())!.id}`, '[data-knowledge-file-page] :text("Basket")')
  expect(file.text.trim()).toMatch(/^Prices of the till\.csv /)
  expect(file.text).toContain('Basket')

  // upright, on the paper that was chosen
  const contents = await paper('/contents', '[data-full-index-page]')
  expect(contents.size.height).toBeGreaterThan(contents.size.width)

  // a bar that nobody sees says nothing
  for (const colorScheme of ['light', 'dark'] as const) {
    await openShown(page, team, `${base}/feedback/themes/THM-1`, page.locator('#main .bg-accent:empty').first())
    await page.emulateMedia({ media: 'print', colorScheme })
    const bar = page.locator('#main .bg-accent:empty').first()
    await expect(bar).toHaveCSS('print-color-adjust', 'exact')
    await expect(bar).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await page.emulateMedia({ media: null, colorScheme: null })
  }
})
