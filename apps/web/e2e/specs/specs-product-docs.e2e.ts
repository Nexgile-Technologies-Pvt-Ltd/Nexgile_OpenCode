/**
 * SPC-08's product and steering documents on the local stack (a fresh organisation per test, SPC-16's `specsTeam`).
 *
 * - Front matter (step 3): the document page opens on the Front matter tab; File match with `src/**\/*.ts` keeps an
 *   unknown key and a comment line and the desktop's reader gets `fileMatch` and the pattern from the stored text; Auto
 *   without a description shows the panel's error and a description clears it; typing over the front matter is refused
 *   with where to change it; a Commenter (Suggesting) reads the fields but cannot change them; front matter with an
 *   alias chain is "too large or complex to edit here", stays as it is and the tab keeps answering. axe finds no
 *   serious or critical issue on the panel.
 * - Offline (C19): a File match set while offline and a paragraph another person typed meanwhile are both in the
 *   document once the first is back; two people setting Inclusion at once, one offline, give two lines (never a value
 *   of letters from both): not valid YAML, said in both panels and the Checks tab, and Replace with these fields
 *   writes the four. An inclusion that is none of the four (`Manual`) is said with what agents read (Always);
 *   choosing Manual writes it and Ctrl+Z takes it back.
 * - Size rules (step 4): a steering document that grows past 256 KB shows the size message and the stored Markdown
 *   stays at the last text within the limit; a 20,000-character `always` document shows the 16,000-character warning
 *   and a `manual` one does not.
 * - Checks (step 5): a criterion typed as `the system should respond fast` is underlined and listed as not EARS and
 *   vague within 1 s of the last key, and rewriting it in EARS clears both, while input to paint stays under SPC-03's
 *   50 ms (in Chromium, the target's browser; the others log it); Insert EARS criterion with Unwanted behaviour adds
 *   `4. IF <unwanted condition> THEN THE <system> SHALL <response>` and three `SPEC_PLACEHOLDER` findings; the Checks
 *   tab lists Auto without a description (`SPEC_FRONT_MATTER_DESCRIPTION`) until there is one, and an alias chain
 *   (`SPEC_FRONT_MATTER_COMPLEX`); a checks worker that throws shows "Checks unavailable" with Retry, takes the
 *   underlines away, typing still reaches another person, and Retry shows the findings again. axe finds no serious or
 *   critical issue on the tab and the dialog.
 * - Traceability (step 7): with 14 criteria and tasks naming 12, the Checks tab reads "12 of 14 criteria covered" and
 *   lists the two others with `SPEC104` (choosing one selects it); the traceability route answers the same; from
 *   tasks.md, after a task for one of them, "13 of 14".
 * - The Product page (step 9): a Commenter sees it empty without the buttons; the owner's "Set up product documents"
 *   makes the seven documents (three steering, four product) and a second starter set makes none; New document says
 *   a taken name under the name and opens a new one's page; axe at each step; with the `specs.enabled` kill switch
 *   off for the organisation the page is off and a starter set answers 403 `feature_disabled` and makes nothing.
 */
import type { Page } from '@playwright/test'
import type { ProjectDocumentSummary } from '@nexgile/platform-client'
import { parseSteeringContent } from '@nexgile/spec-model/steering/front-matter'
import { frontMatterOfMarkdown, frontMatterProblem } from '@nexgile/spec-model/steering/front-matter-rules'
import { platformScript } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { OFFLINE_ERRORS } from '../support/guards.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { expectOpenTab, goToProjectTab } from './support/project-tabs.ts'
import { addProjectMember, clientOf, createProject, expect, HAS_NEW_SCREENS, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, collabStatus, editorContent, editorMarkdown, editorSpec, openDocument, p95, seedDocument, selectText, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { openPanel, SIDE_PANEL } from './support/side-panel.ts'
import { pressTool } from './support/own-bar.ts'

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
  // the pages of before open with it
  await openPanel(page, 'front-matter')
}

const panel = (page: Page) => page.locator('[data-front-matter-panel]')
const field = (page: Page, name: string) => page.locator(`[data-front-matter-field="${name}"]`)
/** A finding in the Checks tab, by code and (when given) its 1-based line. */
const finding = (page: Page, code: string, line?: number) => page.locator(`[data-checks-panel] [data-check-code="${code}"]${line === undefined ? '' : `[data-check-line="${line}"]`}`)
const underline = (page: Page, code: string) => page.locator(`[data-spec-editor-content] .spec-check[data-check-code~="${code}"]`)

test('the Front matter tab: File match keeps unknown keys and comments; Auto needs a description; typing over everything leaves it; a Commenter only reads', async ({ page, browser, specsTeam }) => {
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
  await expectNoSeriousViolations(page, { include: SIDE_PANEL })

  // Auto without a description: the error, and the Checks tab's warning; a description clears both
  await field(page, 'inclusion').selectOption('auto')
  await expect(page.locator('[data-front-matter-issue="description_required"]')).toBeVisible()
  await expect(field(page, 'patterns')).toHaveCount(0)
  await openPanel(page, 'checks')
  await expect(finding(page, 'SPEC_FRONT_MATTER_DESCRIPTION', 1)).toContainText(en('specs.productDocs.checks.descriptionRequired'))
  await openPanel(page, 'front-matter')
  await field(page, 'description').fill('The technical ground rules')
  await field(page, 'description').press('Tab')
  await expect(page.locator('[data-front-matter-issue]')).toHaveCount(0)
  await openPanel(page, 'checks')
  await expect(page.locator('[data-checks-panel]')).toHaveAttribute('data-checks-status', 'ready')
  await expect(finding(page, 'SPEC_FRONT_MATTER_DESCRIPTION')).toHaveCount(0)
  await openPanel(page, 'front-matter')
  const auto = await untilStored(team, doc.id, md => md.includes('description: The technical ground rules'), 'the description')
  expect(parseSteeringContent(auto)).toMatchObject({ inclusion: 'auto', description: 'The technical ground rules' })
  expect(auto).not.toContain('fileMatchPattern')
  expect(auto).toContain('owner: platform-team\n')

  // Select all and type: the text is replaced and the front matter stays as it was
  await editorContent(page).focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Our own text')
  const replaced = await untilStored(team, doc.id, md => md.includes('Our own text'), 'the text that was typed over everything')
  expect(replaced).toBe(`${auto.slice(0, auto.indexOf('\n---\n') + 5)}\n# Our own text\n`)
  await expect(page.locator('[data-edit-refused]')).toHaveCount(0)

  // With the keyboard alone: whoever comes into the document stands in its text, not in the front matter
  await page.reload()
  await expect(editorContent(page)).toHaveAttribute('contenteditable', 'true')
  await editorContent(page).focus()
  // the editor sets the caret a moment after the focus arrives (ProseMirror waits 20 ms), which no person outruns
  await expect.poll(() => page.evaluate(() => window.getSelection()?.anchorNode?.parentElement?.closest('h1')?.textContent ?? null)).toBe('Our own text')
  await page.keyboard.type('Typed first. ')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' Typed last.')
  const typed = await untilStored(team, doc.id, md => md.includes('Typed last.'), 'the typed text')
  expect(typed).toMatch(/\n---\n\n# Typed first\. .*[\s\S]* Typed last\.\n$/)
  // And back: the first place of the text is behind the front matter, which the browser's own key does not know
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.type('Before all. ')
  await untilStored(team, doc.id, md => md.includes('\n---\n\n# Before all. Typed first. '), 'the words typed after Ctrl+Home')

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
  await openPanel(page, 'checks')
  await expect(finding(page, 'SPEC_FRONT_MATTER_COMPLEX', 1)).toContainText(en('specs.productDocs.checks.frontMatterComplex'))
  const again = Date.now()
  expect(await page.evaluate(() => 1 + 1)).toBe(2)
  expect(Date.now() - again).toBeLessThan(1000)
})

const EDITOR = 'editor@acme.test'

test('offline: front matter set while offline merges with the other person\'s typing; an Inclusion both changed is said and fixed', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(OFFLINE_ERRORS)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Offline front matter', key: 'OF' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const other = team.people[EDITOR]!.page

  // a File match set offline, and the other person's paragraph meanwhile: both are kept
  const one = await projectDoc(team, project.id, 'one', OWNED)
  await openProjectDoc(page, team, 'OF', 'one')
  await openProjectDoc(other, team, 'OF', 'one')
  await page.context().setOffline(true)
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'offline')
  await expect(field(page, 'inclusion')).toBeEnabled()
  await field(page, 'inclusion').selectOption('fileMatch')
  await field(page, 'patterns').fill('src/**/*.ts')
  await field(page, 'patterns').press('Tab')
  await caretAtEndOf(other, 'Use Bun for everything.')
  await other.keyboard.press('Enter')
  await other.keyboard.type('Typed while the owner was away.')
  await untilStored(team, one.id, md => md.includes('Typed while the owner was away.'), "the other person's paragraph")
  await page.context().setOffline(false)
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced', { timeout: 45_000 })
  await expect(field(other, 'inclusion')).toHaveValue('fileMatch')
  await expect(editorContent(page)).toContainText('Typed while the owner was away.')
  const merged = await untilStored(team, one.id, md => md.includes('inclusion: fileMatch') && md.includes('Typed while the owner was away.'), 'both changes')
  expect(parseSteeringContent(merged)).toMatchObject({ inclusion: 'fileMatch', fileMatchPattern: ['src/**/*.ts'] })
  expect(merged).toContain('# who looks after this file\n')
  expect(merged).toContain('owner: platform-team\n')

  // Manual offline while the other chooses Auto: the line both changed becomes two (never one of letters from each),
  // which is not valid YAML; both panels and the Checks tab say so, and Replace with these fields writes the four
  const two = await projectDoc(team, project.id, 'two', '---\ninclusion: always\n---\n\n# Two\n\nBody.\n')
  await openProjectDoc(page, team, 'OF', 'two')
  await openProjectDoc(other, team, 'OF', 'two')
  await page.context().setOffline(true)
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'offline')
  await field(page, 'inclusion').selectOption('manual')
  await field(other, 'inclusion').selectOption('auto')
  await field(other, 'description').fill('Rules for the API')
  await field(other, 'description').press('Tab')
  await untilStored(team, two.id, md => md.includes('description: Rules for the API'), "the other person's Auto")
  await page.context().setOffline(false)
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced', { timeout: 45_000 })
  const both = await untilStored(team, two.id, md => md.includes('manual'), 'both changes')
  const lines = frontMatterOfMarkdown(both)!.split('\n')
  expect(frontMatterProblem(lines.join('\n'))).toBe('invalid')
  // every line is one person's, or the two people's lines run together where the CRDT put them side by side
  for (const line of lines) expect(['inclusion: manual', 'inclusion: auto', 'description: Rules for the API', 'inclusion: manualinclusion: auto', 'inclusion: autoinclusion: manual', 'description: Rules for the APIinclusion: manual']).toContain(line)
  for (const person of [page, other]) await expect(person.locator('[data-front-matter-too-complex="invalid"]')).toContainText(en('specs.productDocs.frontMatter.invalid'))
  await openPanel(page, 'checks')
  await expect(finding(page, 'SPEC_FRONT_MATTER_INVALID', 1)).toContainText(en('specs.productDocs.checks.frontMatterInvalid'))
  await openPanel(page, 'front-matter')
  await page.locator('[data-front-matter-replace]').click()
  await expect(page.locator('[data-front-matter-too-complex]')).toHaveCount(0)
  await field(page, 'inclusion').selectOption('manual')
  await expect(field(other, 'inclusion')).toHaveValue('manual')
  await expect(other.locator('[data-front-matter-too-complex]')).toHaveCount(0)
  const fixed = await untilStored(team, two.id, md => frontMatterProblem(frontMatterOfMarkdown(md)) === null && /^inclusion: manual$/m.test(md), 'Manual')
  expect(parseSteeringContent(fixed).inclusion).toBe('manual')

  // an inclusion that is none of the four (a capital): said in the panel and the Checks tab, read as Always; choosing
  // Manual writes it, and Ctrl+Z in the document takes it back
  const three = await projectDoc(team, project.id, 'three', '---\ninclusion: Manual\nowner: platform-team\n---\n\n# Three\n\nBody.\n')
  await openProjectDoc(page, team, 'OF', 'three')
  await expect(page.locator('[data-front-matter-issue="unknown_inclusion"]')).toHaveText(en('specs.productDocs.frontMatter.errors.unknownInclusion').replace('{{value}}', 'Manual'))
  await expect(field(page, 'inclusion')).toHaveValue('')
  await expectNoSeriousViolations(page, { include: '[data-front-matter-panel]' })
  await openPanel(page, 'checks')
  await expect(finding(page, 'SPEC_FRONT_MATTER_INCLUSION', 2)).toContainText(en('specs.productDocs.checks.unknownInclusion').replace('{{value}}', 'Manual'))
  await openPanel(page, 'front-matter')
  await field(page, 'inclusion').selectOption('manual')
  await expect(page.locator('[data-front-matter-issue="unknown_inclusion"]')).toHaveCount(0)
  await untilStored(team, three.id, md => md.includes('inclusion: manual\nowner: platform-team\n'), 'Manual')
  await caretAtEndOf(page, 'Body.')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator('[data-front-matter-issue="unknown_inclusion"]')).toBeVisible()
  await untilStored(team, three.id, md => md.includes('inclusion: Manual\nowner: platform-team\n'), 'Manual back to as written')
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
  // focused, and ProseMirror's selection in the last paragraph: a selection set without the focus sometimes left
  // WebKit's keys going nowhere (the text never stored)
  await caretAtEndOf(page, 'End.')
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
    // Firefox's ClipboardEvent drops the clipboardData it is given: set it on the event (as pasteHtml does)
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    if (event.clipboardData !== data) Object.defineProperty(event, 'clipboardData', { value: data })
    document.querySelector('[data-spec-editor-content]')!.dispatchEvent(event)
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

test('checks while typing: not EARS and a vague word within 1 s, cleared by an EARS rewrite; Insert EARS criterion adds the next number with three placeholders', async ({ page, browser, browserName, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {}, 'CK')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  await openDocument(page, team, target, 'requirements', '?perf=1')
  await openPanel(page, 'checks')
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
  console.log(`[spc-08] ${browserName} input to paint with checks running: p95 ${p95(samples).toFixed(1)} ms over ${samples.length} keys`)
  // SPC-03's target is for Chromium; other browsers log their numbers only, as specs-editor-perf.e2e.ts does (CI's
  // WebKit on the development server: p95 58 to 124 ms, Chromium 19 to 28 ms)
  if (browserName === 'chromium') expect(p95(samples), 'input to paint p95 with the checks running (ms)').toBeLessThan(50)
  // the caret's findings, for a keyboard
  await expect(page.locator('[data-check-at-caret]')).toContainText(HAS_NEW_SCREENS ? 'Vague term: fast' : 'EARS005')
  await expectNoSeriousViolations(page, { include: SIDE_PANEL })

  // rewritten in EARS: both go
  await selectText(page, 'the system should respond fast')
  await page.keyboard.type('WHEN the user signs out twice THEN THE system SHALL show the sign-in page within 2 seconds')
  await expect(finding(page, 'EARS_FORM', 26)).toHaveCount(0, { timeout: 5_000 })
  await expect(finding(page, 'EARS005', 26)).toHaveCount(0)
  await expect(underline(page, 'EARS005')).toHaveCount(0)

  // AC8: Insert EARS criterion under requirement 1 (criteria 1 to 3), Unwanted behaviour
  await caretAtEndOf(page, 'show their name')
  await runDocumentAction(page, 'insert-ears')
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
  await openPanel(page, 'checks')
  await expect(finding(page, 'EARS005', 25)).toBeVisible({ timeout: 15_000 })
  await expect(underline(page, 'EARS005')).toHaveCount(1)

  // every run throws in the worker: it is asked about no files at all. The same in the built app, which has no hook for it
  await page.evaluate(() => {
    const send = Worker.prototype.postMessage
    Object.assign(window, { sendAsBefore: () => (Worker.prototype.postMessage = send) })
    Worker.prototype.postMessage = function (this: Worker, message: unknown, ...rest: unknown[]) {
      const asked = message !== null && typeof message === 'object' && 'files' in message ? { ...message, files: null } : message
      return Reflect.apply(send, this, [asked, ...rest]) as void
    }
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

  // the worker is asked as before, Retry: the findings again
  await page.evaluate(() => (window as unknown as { sendAsBefore(): void }).sendAsBefore())
  await page.locator('[data-checks-retry]').click()
  await expect(page.locator('[data-checks-panel]')).toHaveAttribute('data-checks-status', 'ready', { timeout: 10_000 })
  await expect(finding(page, 'EARS005', 25)).toBeVisible()
  await expect(underline(page, 'EARS005')).toHaveCount(1)
})

/** Two requirements of seven criteria each (1.1 to 2.7). */
const TRACE_REQUIREMENTS = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'People sign in and see their work.',
  '',
  ...[1, 2].flatMap(r => [
    `### Requirement ${r}: Part ${r}`,
    '',
    `**User Story:** As a user, I want part ${r}, so that I can work.`,
    '',
    '#### Acceptance Criteria',
    '',
    ...Array.from({ length: 7 }, (_, i) => `${i + 1}. WHEN the user opens page ${r}${i + 1} THEN THE system SHALL show page ${r}${i + 1}`),
    '',
  ]),
].join('\n')

/** One task per criterion but `skip`, the first three done. */
function traceTasks(skip: readonly string[]): string {
  const ids = [1, 2].flatMap(r => Array.from({ length: 7 }, (_, i) => `${r}.${i + 1}`)).filter(id => !skip.includes(id))
  return ['# Implementation Plan', '', ...ids.flatMap((id, i) => [`- [${i < 3 ? 'x' : ' '}] ${i + 1}. Build ${id}`, `  - _Requirements: ${id}_`]), ''].join('\n')
}

test('traceability: 12 of 14 criteria covered, the two others with SPEC104 and selectable; the route answers the same; 13 of 14 after a new task', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {}, 'TR')
  await seedDocument(team, target.documents.requirements!, TRACE_REQUIREMENTS)
  await seedDocument(team, target.documents.tasks!, traceTasks(['1.5', '2.7']))
  await openDocument(page, team, target, 'requirements')
  await openPanel(page, 'checks')
  await expect(page.locator('[data-checks-panel]')).toHaveAttribute('data-checks-status', 'ready', { timeout: 15_000 })
  const trace = page.locator('[data-traceability]')
  await expect(trace.locator('[data-traceability-header]')).toHaveText('12 of 14 criteria covered')
  await expect(trace.locator('[data-trace-uncovered]')).toHaveCount(2)
  await expect(trace.locator('[data-trace-uncovered="1.5"]')).toContainText('SPEC104')
  await expect(trace.locator('[data-trace-uncovered="2.7"]')).toContainText('SPEC104')
  await expect(page.locator('[data-checks-panel] [data-check-code="SPEC104"]')).toHaveCount(2)
  await expectNoSeriousViolations(page, { include: SIDE_PANEL })
  // choosing one selects its criterion
  await trace.locator('[data-trace-uncovered="1.5"] button').click()
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() ?? '')).toContain('show page 15')

  // the route answers the same, for agents
  const answer = await clientOf(team).call('specs.traceability.get', { params: { orgId: team.orgId, specId: target.spec.id } })
  expect({ covered: answer.covered, total: answer.total, uncovered: answer.criteria.filter(c => c.tasks.length === 0).map(c => c.id) }).toEqual({ covered: 12, total: 14, uncovered: ['1.5', '2.7'] })

  // a task for 1.5, then tasks.md: the same section there
  await seedDocument(team, target.documents.tasks!, traceTasks(['2.7']))
  await openDocument(page, team, target, 'tasks')
  await openPanel(page, 'checks')
  await expect(page.locator('[data-traceability-header]')).toHaveText('13 of 14 criteria covered', { timeout: 15_000 })
  await expect(page.locator('[data-trace-uncovered]')).toHaveCount(1)
  await expect(page.locator('[data-trace-uncovered="2.7"] button')).toHaveCount(0)
})

test('the Product page: the starter set once, New document, axe, and the kill switch', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  // the taken name's 409 and the switched-off project's 403 are the answers this test asks for
  consoleGuard.allow(/status of 409 \(Conflict\)|status of 403 \(Forbidden\)/)
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Product page', key: 'PP' })
  await addProjectMember(team, project.id, COMMENTER, 'commenter')
  const productPage = `${specsPaths.project(team.orgSlug, 'PP')}/product`

  // a Commenter: the empty page without the buttons
  const commenter = team.people[COMMENTER]!.page
  await commenter.goto(productPage)
  await expect(commenter.locator('[data-product-empty]')).toBeVisible()
  await expect(commenter.locator('[data-set-up-product-docs]')).toHaveCount(0)
  await expect(commenter.locator('[data-new-project-doc]')).toHaveCount(0)

  // AC1: the owner sets up the starter set from the Product tab
  await page.goto(specsPaths.project(team.orgSlug, 'PP'))
  await goToProjectTab(page, 'product')
  await expect(page).toHaveURL(new RegExp(`/specs/PP/product$`))
  await expectOpenTab(page, 'product')
  await expect(page.locator('[data-product-empty]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await pressTool(page, '[data-set-up-product-docs]')
  await expect(page.locator('[data-product-list="steering"] [data-product-doc]')).toHaveCount(3)
  await expect(page.locator('[data-product-list="product"] [data-product-doc]')).toHaveCount(4)
  await expect(page.locator('[data-set-up-product-docs]')).toHaveCount(0)
  const list = () => clientOf(team).call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })
  expect((await list()).items.map(d => d.name).sort()).toEqual(['constraints', 'measures', 'problem', 'product', 'structure', 'tech', 'users'])
  await expect(page.locator('[data-product-doc="tech"] [data-inclusion]')).toHaveAttribute('data-inclusion', 'always')
  await expect(page.locator('[data-product-doc="problem"] [data-inclusion]')).toHaveAttribute('data-inclusion', 'manual')
  const always = (await list()).items.filter(d => d.frontMatter.inclusion === 'always').reduce((sum, d) => sum + d.promptChars, 0)
  await expect(page.locator('[data-always-chars]')).toHaveAttribute('data-always-chars', String(always))
  expect(always).toBeGreaterThan(0)
  await expectNoSeriousViolations(page)
  // a second starter set makes none
  expect(await clientOf(team).call('specs.projectDocs.starterSet', { params: { orgId: team.orgId, projectId: project.id } })).toEqual({ created: [] })
  expect((await list()).items).toHaveLength(7)
  // the Commenter now sees the lists, still without New document
  await commenter.reload()
  await expect(commenter.locator('[data-product-list="steering"] [data-product-doc]')).toHaveCount(3)
  await expect(commenter.locator('[data-new-project-doc]')).toHaveCount(0)

  // New document: a taken name is said under the name; a new one opens its page, on the Product tab
  await page.locator('[data-new-project-doc]').click()
  const dialog = page.locator('[data-settings-dialog="new-project-doc"]')
  await expect(dialog).toBeVisible()
  await dialog.locator('[data-new-project-doc-kind="steering"]').check()
  await dialog.locator('[data-new-project-doc-title]').fill('API rules')
  await dialog.locator('[data-new-project-doc-name]').fill('tech')
  await expectNoSeriousViolations(page, { include: '[data-settings-dialog="new-project-doc"]' })
  await dialog.locator('[data-create-project-doc]').click()
  await expect(dialog.locator('[data-new-project-doc-name-error]')).toHaveText(en('specs.productDocs.errors.nameTaken'))
  await dialog.locator('[data-new-project-doc-name]').fill('Bad Name')
  await dialog.locator('[data-create-project-doc]').click()
  await expect(dialog.locator('[data-new-project-doc-name-error]')).toHaveText(en('specs.productDocs.new.nameRule'))
  await dialog.locator('[data-new-project-doc-name]').fill('api-rules')
  await dialog.locator('[data-create-project-doc]').click()
  await expect(page).toHaveURL(/\/product\/api-rules$/)
  await expect(page.locator('[data-project-doc="api-rules"]')).toBeVisible()
  await expect(page.locator('[data-project-doc="api-rules"]')).toHaveAttribute('data-project-doc-kind', 'steering')
  await expectOpenTab(page, 'product')
  expect((await list()).items).toHaveLength(8)

  // AC17: the specs.enabled kill switch off for this organisation only (`flags kill` would stop every parallel test)
  const empty = await createProject(team, { name: 'Product page off', key: 'PQ' })
  const set = (...extra: string[]) => platformScript(['src/admin/cli.ts', 'flags', 'set', 'specs.enabled', ...extra, '--reason', 'e2e', '--operator', 'e2e@example.test'])
  await set('--deny-org', team.orgSlug)
  try {
    await expect(async () => {
      const refused = await clientOf(team).call('specs.projectDocs.starterSet', { params: { orgId: team.orgId, projectId: empty.id } }).catch((e: unknown) => e)
      expect(refused).toMatchObject({ status: 403, code: 'feature_disabled' })
    }).toPass({ timeout: 60_000 })
    await expect(async () => {
      await page.goto(`${specsPaths.project(team.orgSlug, 'PQ')}/product`)
      await expect(page.getByText(en('web.flags.disabled'))).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 60_000 })
    await expect(page.locator('[data-set-up-product-docs]')).toHaveCount(0)
  } finally {
    await set('--remove-deny-org', team.orgSlug)
  }
  // nothing was made while it was off
  await expect(async () => {
    const items = (await clientOf(team).call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId: empty.id }, query: {} })).items
    expect(items).toEqual([])
  }).toPass({ timeout: 60_000 })
})
