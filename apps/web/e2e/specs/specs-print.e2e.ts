/**
 * A page on paper (Ctrl+P, `apps/web/src/print.css`): the shell is as high as the window and its areas scroll by
 * themselves, so the paper used to hold the first screen of a page, cut off at the right, with the agent's panel over it.
 *
 * - A design document of 40 sections, open beside the agent, in the dark theme: the PDF holds each section, in their
 *   order, on several A4 sheets, with nothing of the agent, the tabs or the header; every letter is dark.
 * - The usage page of the organisation's settings: the last part of the page is there, the menu of the settings is not.
 */
import { pdfFile } from '../../../platform-api/src/doc-files/__tests__/pdf-files.ts'
import { en } from '../support/session-checks.ts'
import { clientOf, createProject, expect, specsPaths, test } from './support/specs-fixtures.ts'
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
