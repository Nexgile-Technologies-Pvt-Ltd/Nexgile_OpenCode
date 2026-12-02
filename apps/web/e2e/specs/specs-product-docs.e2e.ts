/**
 * SPC-08's product and steering documents on the local stack (a fresh organisation per test, SPC-16's `specsTeam`).
 *
 * - Front matter (step 3): the document page opens on the Front matter tab; File match with `src/**\/*.ts` keeps an
 *   unknown key and a comment line and the desktop's reader gets `fileMatch` and the pattern from the stored text; Auto
 *   without a description shows the panel's error and a description clears it; typing over the front matter is refused
 *   with where to change it; a Commenter (Suggesting) reads the fields but cannot change them; front matter with an
 *   alias chain is "too large or complex to edit here", stays as it is and the tab keeps answering. axe finds no
 *   serious or critical issue on the panel.
 * - Size rules (step 4): a steering document that grows past 256 KB shows the size message and the stored Markdown
 *   stays at the last text within the limit; a 20,000-character `always` document shows the 16,000-character warning
 *   and a `manual` one does not.
 * - Checks (step 5): a criterion typed as `the system should respond fast` is underlined and listed as not EARS and
 *   vague within 1 s of the last key, and rewriting it in EARS clears both, while input to paint stays under SPC-03's
 *   50 ms; Insert EARS criterion with Unwanted behaviour adds `4. IF <unwanted condition> THEN THE <system> SHALL
 *   <response>` and three `SPEC_PLACEHOLDER` findings; the Checks tab lists Auto without a description
 *   (`SPEC_FRONT_MATTER_DESCRIPTION`) until there is one, and an alias chain (`SPEC_FRONT_MATTER_COMPLEX`); a checks
 *   worker that throws shows "Checks unavailable" with Retry, takes the underlines away, typing still reaches another
 *   person, and Retry shows the findings again. axe finds no serious or critical issue on the tab and the dialog.
 */
import type { Page } from '@playwright/test'
import type { ProjectDocumentSummary } from '@nexgile/platform-client'
import { parseSteeringContent } from '@nexgile/spec-model/steering/front-matter'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, collabStatus, editorContent, editorMarkdown, editorSpec, openDocument, p95, seedDocument, selectText, storedMarkdown, untilStored } from './support/spec-editor.ts'

const COMMENTER = 'member@acme.test'

const OWNED = '---\n# who looks after this file\ninclusion: always\nowner: platform-team\n---\n\n# Technology\n\nUse Bun for everything.\n'

/** A steering or product document of the project, its text seeded before anyone opens it. */
async function projectDoc(team: SpecsTeam, projectId: string, name: string, markdown: string, kind: 'steering' | 'product' = 'steering'): Promise<ProjectDocumentSummary> {
  const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind, name, title: name } })
  await seedDocument(team, doc.id, markdown)
  return doc
}

async function openProjectDoc(page: Page, team: SpecsTeam, key: string, name: string): Promise<void> {
  await page.goto(`${specsPaths.project(team.orgSlug, key)}/product/${name}`)
  await expect(page.locator(`[data-project-doc="${name}"]`)).toBeVisible()
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
}

const panel = (page: Page) => page.locator('[data-front-matter-panel]')
const field = (page: Page, name: string) => page.locator(`[data-front-matter-field="${name}"]`)
const checksTab = (page: Page) => page.locator('[data-side-panel-tab="checks"]')
const frontMatterTab = (page: Page) => page.locator('[data-side-panel-tab="front-matter"]')
/** A finding in the Checks tab, by code and (when given) its 1-based line. */
const finding = (page: Page, code: string, line?: number) => page.locator(`[data-checks-panel] [data-check-code="${code}"]${line === undefined ? '' : `[data-check-line="${line}"]`}`)
const underline = (page: Page, code: string) => page.locator(`[data-spec-editor-content] .spec-check[data-check-code~="${code}"]`)

test('the Front matter tab: File match keeps unknown keys and comments; Auto needs a description; typing over it is refused; a Commenter only reads', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Product docs', key: 'PD' })
  await addProjectMember(team, project.id, COMMENTER, 'commenter')
  const doc = await projectDoc(team, project.id, 'tech', OWNED)

  await openProjectDoc(page, team, 'PD', 'tech')
  await expect(page.locator('[data-side-panel-body="front-matter"]')).toBeVisible()
  await expect(panel(page)).toHaveAttribute('data-front-matter-access', 'edit')
  await expect(field(page, 'inclusion')).toHaveValue('always')

  // File match: the patterns field and its error, then the pattern
  await field(page, 'inclusion').selectOption('fileMatch')
  await expect(page.locator('[data-front-matter-issue="patterns_required"]')).toBeVisible()
  await field(page, 'patterns').fill('src/**/*.ts')
  await field(page, 'patterns').press('Tab')
  await expect(page.locator('[data-front-matter-issue]')).toHaveCount(0)
  const stored = await untilStored(team, doc.id, md => md.includes('fileMatchPattern'), 'the file pattern')
  expect(stored).toContain('# who looks after this file\n')
  expect(stored).toContain('owner: platform-team\n')
  expect(stored.endsWith('\n# Technology\n\nUse Bun for everything.\n')).toBe(true)
  const read = parseSteeringContent(stored)
  expect({ inclusion: read.inclusion, patterns: read.fileMatchPattern }).toEqual({ inclusion: 'fileMatch', patterns: ['src/**/*.ts'] })
  await expectNoSeriousViolations(page, { include: '[data-side-panel]' })

  // Auto without a description: the error, and the Checks tab's warning; a description clears both
  await field(page, 'inclusion').selectOption('auto')
  await expect(page.locator('[data-front-matter-issue="description_required"]')).toBeVisible()
  await expect(field(page, 'patterns')).toHaveCount(0)
  await checksTab(page).click()
  await expect(finding(page, 'SPEC_FRONT_MATTER_DESCRIPTION', 1)).toContainText(en('specs.productDocs.checks.descriptionRequired'))
  await frontMatterTab(page).click()
  await field(page, 'description').fill('The technical ground rules')
  await field(page, 'description').press('Tab')
  await expect(page.locator('[data-front-matter-issue]')).toHaveCount(0)
  await checksTab(page).click()
  await expect(page.locator('[data-checks-panel]')).toHaveAttribute('data-checks-status', 'ready')
  await expect(finding(page, 'SPEC_FRONT_MATTER_DESCRIPTION')).toHaveCount(0)
  await frontMatterTab(page).click()
  const auto = await untilStored(team, doc.id, md => md.includes('description: The technical ground rules'), 'the description')
  expect(parseSteeringContent(auto)).toMatchObject({ inclusion: 'auto', description: 'The technical ground rules' })
  expect(auto).not.toContain('fileMatchPattern')
  expect(auto).toContain('owner: platform-team\n')

  // Select all and type: the front matter would go, so nothing changes, and the page says where to change it
  await editorContent(page).focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('x')
  await expect(page.locator('[data-edit-refused="specs.productDocs.frontMatter.usePanel"]')).toHaveText(en('specs.productDocs.frontMatter.usePanel'))
  await holds(() => storedMarkdown(team, doc.id), auto, 3_000, 'the stored Markdown')

  // A Commenter: Suggesting, and the fields read only
  const commenter = team.people[COMMENTER]!.page
  await openProjectDoc(commenter, team, 'PD', 'tech')
  await expect(commenter.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
  await expect(panel(commenter)).toHaveAttribute('data-front-matter-access', 'suggesting')
  await expect(commenter.locator('[data-front-matter-read-only="suggesting"]')).toHaveText(en('specs.productDocs.frontMatter.readOnlySuggesting'))
  await expect(field(commenter, 'inclusion')).toBeDisabled()
  await expect(field(commenter, 'inclusion')).toHaveValue('auto')
})

test('an alias chain is too complex to edit here: the text stays and the tab keeps answering', async ({ page, browser, specsTeam }) => {
  test.setTimeout(90_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Hostile', key: 'HF' })
  const lines = ['inclusion: manual', 'a0: &a0 [x, x, x, x, x, x, x, x, x, x]']
  for (let i = 1; i < 10; i++) lines.push(`a${i}: &a${i} [${Array(10).fill(`*a${i - 1}`).join(', ')}]`)
  const markdown = `---\n${lines.join('\n')}\n---\n\n# Bomb\n\nBody.\n`
  const doc = await projectDoc(team, project.id, 'bomb', markdown)

  await openProjectDoc(page, team, 'HF', 'bomb')
  await expect(page.locator('[data-front-matter-too-complex="too_complex"]')).toContainText(en('specs.productDocs.frontMatter.tooComplex'))
  await expect(field(page, 'inclusion')).toBeDisabled()
  const started = Date.now()
  expect(await page.evaluate(() => 1 + 1)).toBe(2)
  expect(Date.now() - started).toBeLessThan(1000)
  await holds(() => storedMarkdown(team, doc.id), markdown, 3_000, 'the stored Markdown')
  // the Checks tab says so too, and the tab still answers
  await checksTab(page).click()
  await expect(finding(page, 'SPEC_FRONT_MATTER_COMPLEX', 1)).toContainText(en('specs.productDocs.checks.frontMatterComplex'))
  const again = Date.now()
  expect(await page.evaluate(() => 1 + 1)).toBe(2)
  expect(Date.now() - again).toBeLessThan(1000)
})

test('size rules: past 256 KB the size message and the last valid text; a 20,000-character always document shows the 16,000-character warning', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Sizes', key: 'SZ' })

  // 16,000 characters reach a chat
  await projectDoc(team, project.id, 'long', `---\ninclusion: always\n---\n\n# Long\n\n${'word '.repeat(4000)}\n`)
  await projectDoc(team, project.id, 'manual-long', `---\ninclusion: manual\n---\n\n# Long\n\n${'word '.repeat(4000)}\n`, 'product')
  await openProjectDoc(page, team, 'SZ', 'long')
  await expect(page.locator('[data-prompt-too-long]')).toContainText(en('specs.productDocs.promptTooLong', { max: '16,000', count: '20,00' }).replace(/\.$/, ''))
  await openProjectDoc(page, team, 'SZ', 'manual-long')
  await expect(page.locator('[data-prompt-too-long]')).toHaveCount(0)

  // 256 KB: a document just under it, then typing past it
  const head = '---\ninclusion: manual\n---\n\n# Big\n\n'
  const line = `${'x'.repeat(99)}\n\n`
  let body = ''
  while (Buffer.byteLength(head + body + line) <= 256 * 1024 - 200) body += line
  // 20 bytes under the limit: the last paragraph is "End." after padding
  const pad = 256 * 1024 - 20 - Buffer.byteLength(`${head}${body}End.\n`) - 2
  const markdown = `${head}${body}${'y'.repeat(pad)}\n\nEnd.\n`
  expect(Buffer.byteLength(markdown)).toBe(256 * 1024 - 20)
  const big = await projectDoc(team, project.id, 'big', markdown, 'product')
  await openProjectDoc(page, team, 'SZ', 'big')
  await page.evaluate(() => {
    const root = document.querySelector('[data-spec-editor-content]')!
    const last = [...root.querySelectorAll('p')].pop()!
    const range = document.createRange()
    range.selectNodeContents(last)
    range.collapse(false)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
  })
  await page.keyboard.type(' twelve chars')
  // stored within the limit, then the next growth is past it
  await untilStored(team, big.id, md => md.includes('End. twelve chars'), 'the text within the limit')
  await page.keyboard.type(` ${'more '.repeat(10)}`)
  // the room refuses growth once it has found the text past the limit (when it next writes the Markdown): keep typing
  await expect
    .poll(
      async () => {
        await page.keyboard.type('m')
        return collabStatus(page).getAttribute('data-collab-status')
      },
      { message: 'the size status', timeout: 30_000, intervals: [1000] },
    )
    .toBe('too-large')
  await expect(collabStatus(page)).toContainText(en('specs.productDocs.status.tooLarge'))
  const stored = await storedMarkdown(team, big.id)
  expect(Buffer.byteLength(stored)).toBeLessThanOrEqual(256 * 1024)
  expect(stored).toContain('End. twelve chars')

  // a paste that would pass 256 KB is refused with the document's own limit
  await openProjectDoc(page, team, 'SZ', 'long')
  await editorContent(page).focus()
  await page.evaluate((text) => {
    const data = new DataTransfer()
    data.setData('text/plain', text)
    document.querySelector('[data-spec-editor-content]')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, 'p'.repeat(250 * 1024))
  await expect(page.locator('[data-paste-refused]')).toHaveText(en('specs.productDocs.pasteTooLarge'))
})

const REQUIREMENTS = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'Checks while people type.',
  '',
  '## Requirements',
  '',
  '### Requirement 1: Sign in',
  '',
  '**User Story:** As a person, I want to sign in, so that I see my work.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN the user signs in THEN THE system SHALL show the dashboard within 2 seconds',
  '2. IF the password is wrong THEN THE system SHALL show an error',
  '3. WHILE the user is signed in THE system SHALL show their name',
  '',
  '### Requirement 2: Sign out',
  '',
  '**User Story:** As a person, I want to sign out, so that nobody else uses my account.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN the user signs out THEN THE system SHALL show the sign-in page',
  '',
].join('\n')

interface Perf { inputToPaint: number[]; reset(): void }

test('checks while typing: not EARS and a vague word within 1 s, cleared by an EARS rewrite; Insert EARS criterion adds the next number with three placeholders', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {}, 'CK')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  await openDocument(page, team, target, 'requirements', '?perf=1')
  await checksTab(page).click()
  await expect(page.locator('[data-checks-panel]')).toHaveAttribute('data-checks-status', 'ready', { timeout: 15_000 })
  await expect(finding(page, 'EARS_FORM')).toHaveCount(0)

  // AC7: a new criterion 2 of requirement 2 (line 26), timed from the last key
  await caretAtEndOf(page, 'show the sign-in page')
  await page.keyboard.press('Enter')
  await page.evaluate(() => {
    ;(window as unknown as { __specEditorPerf: Perf }).__specEditorPerf.reset()
    // the time of each key, in the page, for the time from the last one to the findings
    document.addEventListener('keydown', () => ((window as unknown as { __lastKeyAt: number }).__lastKeyAt = performance.now()), true)
  })
  await page.keyboard.type('the system should respond fast', { delay: 30 })
  // measured in the page, frame by frame: from the last key to the frame that lists both findings on line 26
  const shownAfter = await page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const started = performance.now()
        const look = () => {
          const panel = document.querySelector('[data-checks-panel]')
          if (panel?.querySelector('[data-check-code="EARS_FORM"][data-check-line="26"]') && panel.querySelector('[data-check-code="EARS005"][data-check-line="26"]')) {
            resolve(performance.now() - (window as unknown as { __lastKeyAt: number }).__lastKeyAt)
          } else if (performance.now() - started > 5_000) reject(new Error('no findings on line 26 within 5 s'))
          else requestAnimationFrame(look)
        }
        look()
      }),
  )
  console.log(`[spc-08] findings shown ${shownAfter.toFixed(0)} ms after the last key`)
  expect(shownAfter).toBeLessThan(1000)
  await expect(finding(page, 'EARS005', 26)).toContainText('fast')
  await expect(underline(page, 'EARS005')).toHaveCount(1)
  await expect(underline(page, 'EARS005')).toContainText('the system should respond fast')
  // typing never waits on the checks: SPC-03's input to paint
  const samples = await page.evaluate(() => [...(window as unknown as { __specEditorPerf: Perf }).__specEditorPerf.inputToPaint])
  expect(samples.length).toBeGreaterThan(20)
  console.log(`[spc-08] input to paint with checks running: p95 ${p95(samples).toFixed(1)} ms over ${samples.length} keys`)
  expect(p95(samples)).toBeLessThan(50)
  // the caret's findings, for a keyboard
  await expect(page.locator('[data-check-at-caret]')).toContainText('EARS005')
  await expectNoSeriousViolations(page, { include: '[data-side-panel]' })

  // rewritten in EARS: both go
  await selectText(page, 'the system should respond fast')
  await page.keyboard.type('WHEN the user signs out twice THEN THE system SHALL show the sign-in page within 2 seconds')
  await expect(finding(page, 'EARS_FORM', 26)).toHaveCount(0, { timeout: 5_000 })
  await expect(finding(page, 'EARS005', 26)).toHaveCount(0)
  await expect(underline(page, 'EARS005')).toHaveCount(0)

  // AC8: Insert EARS criterion under requirement 1 (criteria 1 to 3), Unwanted behaviour
  await caretAtEndOf(page, 'show their name')
  await page.locator('[data-document-action="insert-ears"]').click()
  const dialog = page.locator('[data-insert-ears]')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-insert-ears-where]')).toHaveAttribute('data-insert-ears-where', '4')
  await dialog.locator('[data-ears-pattern="unwanted"]').click()
  await expect(dialog.locator('[data-insert-ears-preview]')).toHaveText('4. IF <unwanted condition> THEN THE <system> SHALL <response>')
  await expectNoSeriousViolations(page, { include: '[data-insert-ears]' })
  await dialog.locator('[data-insert-ears-submit]').click()
  await expect(dialog).toHaveCount(0)
  expect((await editorMarkdown(page, 'requirements')).split('\n')[17]).toBe('4. IF <unwanted condition> THEN THE <system> SHALL <response>')
  await expect(finding(page, 'SPEC_PLACEHOLDER', 18)).toHaveCount(3, { timeout: 5_000 })
  await expect(underline(page, 'SPEC_PLACEHOLDER')).toHaveCount(3)
  // a finding's button selects its text
  await finding(page, 'SPEC_PLACEHOLDER', 18).first().locator('button').click()
  expect(await page.evaluate(() => window.getSelection()?.toString())).toMatch(/^<[a-z ]+>$/)
  await untilStored(team, target.documents.requirements!, md => md.includes('4. IF <unwanted condition> THEN THE <system> SHALL <response>'), 'the inserted criterion')
})

test('a checks worker that throws: "Checks unavailable" with Retry, no stale underlines, typing still reaches another person, Retry shows the findings again', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const target = await editorSpec(team, { [COMMENTER]: 'editor' }, 'CF')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS.replace('show the sign-in page', 'show the sign-in page quickly'))
  await openDocument(page, team, target, 'requirements')
  const other = team.people[COMMENTER]!.page
  await openDocument(other, team, target, 'requirements')
  await checksTab(page).click()
  await expect(finding(page, 'EARS005', 25)).toBeVisible({ timeout: 15_000 })
  await expect(underline(page, 'EARS005')).toHaveCount(1)

  // the hook: every run throws in the worker
  await page.evaluate(() => {
    ;(window as unknown as Record<string, unknown>).__specChecksFault = 'throw'
  })
  await caretAtEndOf(page, 'show their name')
  await page.keyboard.type(' and photo')
  await expect(page.locator('[data-checks-unavailable]')).toContainText(en('specs.productDocs.checks.unavailable'))
  await expect(page.locator('[data-checks-retry]')).toHaveText(en('specs.productDocs.checks.retry'))
  await expect(underline(page, 'EARS005')).toHaveCount(0)
  await expect(page.locator('[data-checks-panel] [data-check-code]')).toHaveCount(0)
  // typing still reaches the other person
  await expect(editorContent(other)).toContainText('show their name and photo')
  await page.keyboard.type(' today')
  await expect(editorContent(other)).toContainText('show their name and photo today')

  // the hook removed, Retry: the findings again
  await page.evaluate(() => {
    delete (window as unknown as Record<string, unknown>).__specChecksFault
  })
  await page.locator('[data-checks-retry]').click()
  await expect(page.locator('[data-checks-panel]')).toHaveAttribute('data-checks-status', 'ready', { timeout: 10_000 })
  await expect(finding(page, 'EARS005', 25)).toBeVisible()
  await expect(underline(page, 'EARS005')).toHaveCount(1)
})
