/**
 * SPC-03's offline copy and sign-in journeys on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - AC6: going offline (Playwright's `setOffline`; the page closes its socket on the browser's `offline` event),
 *   typing 200 characters and coming back sends them; reloading while the document cannot connect (its ticket
 *   requests fail) shows them from IndexedDB, and they are sent once it can; the status line shows each state.
 * - AC13: a person demoted to Commenter while offline with unsent edits comes back: the banner offers **Copy my
 *   unsent text**, the clipboard holds their text, the stored Markdown does not, and their editor shows the server's
 *   text in Suggesting (a test controller registered through the page's development hook, as SPC-04 will).
 * - AC14: the session cookie deleted while the person types shows `signedOut`; signed in again as the same person, the
 *   text typed meanwhile is stored; another person signing in in that browser removes the first one's offline copies.
 */
import type { Page } from '@playwright/test'
import { stack } from '../support/stack.ts'
import { en } from '../support/session-checks.ts'
import { signInAs } from '../support/people.ts'
import { addProjectMember, expect, test } from './support/specs-fixtures.ts'
import { holds } from '../support/waits.ts'
import { caretAtEndOf, collabStatus, databases, editorContent, editorSpec, offlineCopySaved, openDocument, REGISTRIES_GLOBAL, storedMarkdown, untilStored } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
/** The browser's messages while it is offline or a request is cut on purpose. */
const OFFLINE_ERRORS = /net::ERR_INTERNET_DISCONNECTED|net::ERR_FAILED|net::ERR_NETWORK_CHANGED/
/** SPC-02's provider waits up to 30 s between tries (with jitter); coming back may take that long. */
const BACK_WITHIN = 45_000

/** Every value `[data-collab-status]` takes on the page from now on. */
async function recordStatuses(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const seen: string[] = []
    ;(window as unknown as { __statuses: string[] }).__statuses = seen
    const read = () => {
      const now = document.querySelector('[data-collab-status]')?.getAttribute('data-collab-status') ?? ''
      if (seen.at(-1) !== now) seen.push(now)
    }
    read()
    new MutationObserver(read).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-collab-status'] })
  })
  return () => page.evaluate(() => (window as unknown as { __statuses: string[] }).__statuses)
}

/** 200 characters, starting with a space. */
const TWO_HUNDRED = ` ${Array.from({ length: 50 }, (_, i) => `o${String(i).padStart(2, '0')}`).join(' ')}`

test('AC6: offline typing is kept and sent when back, also across a reload; the status line shows each state', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(OFFLINE_ERRORS)
  expect(TWO_HUNDRED).toHaveLength(200)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const documentId = target.documents.requirements!
  const other = team.people[EDITOR]!.page
  await openDocument(page, team, target, 'requirements')
  await openDocument(other, team, target, 'requirements')
  const statuses = await recordStatuses(page)

  await caretAtEndOf(page, 'so that <benefit>')
  await page.context().setOffline(true)
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'offline')
  await expect(collabStatus(page).getByRole('status')).toHaveText(en('specs.editor.status.offline'))
  await page.keyboard.type(TWO_HUNDRED)
  await expect(editorContent(page)).toContainText('o49')
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'offline')
  await holds(async () => (await editorContent(other).textContent())?.includes('o00 o01') ?? false, false, 2_000, 'the offline text at the other person')

  await page.context().setOffline(false)
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced', { timeout: BACK_WITHIN })
  await expect(collabStatus(page).getByRole('status')).toHaveText(en('specs.editor.status.saved'))
  await expect(editorContent(other)).toContainText(TWO_HUNDRED.trim())
  await untilStored(team, documentId, md => md.includes(TWO_HUNDRED.trim()), 'the 200 characters typed offline')
  const seen = await statuses()
  expect(seen[0]).toBe('synced')
  expect(seen).toContain('offline')
  expect(seen.at(-1)).toBe('synced')

  // offline again, then a reload while the document still cannot connect: the copy in IndexedDB is shown
  await page.context().setOffline(true)
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'offline')
  await page.keyboard.type(' typed-before-the-reload')
  await offlineCopySaved(page, `nexgile-spec-${team.owner.userId}-${documentId}`)
  await page.route(/\/collab-ticket$/, route => route.abort())
  await page.context().setOffline(false)
  await page.reload()
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(editorContent(page)).toContainText('typed-before-the-reload')
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'offline')
  await expect(editorContent(other)).not.toContainText('typed-before-the-reload')
  await page.unroute(/\/collab-ticket$/)
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced', { timeout: BACK_WITHIN })
  await expect(editorContent(other)).toContainText('typed-before-the-reload')
  const stored = await untilStored(team, documentId, md => md.includes('typed-before-the-reload'), 'the text typed before the reload')
  // once each: nothing was sent twice
  expect(stored.split('typed-before-the-reload')).toHaveLength(2)
  expect(stored.split(TWO_HUNDRED.trim())).toHaveLength(2)
})

test('AC13: demoted to Commenter while offline with unsent edits: Copy my unsent text, the server\'s text in Suggesting', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const documentId = target.documents.requirements!
  const person = team.people[EDITOR]!
  const editor = person.page
  person.consoleGuard.allow(OFFLINE_ERRORS)
  await person.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: stack.web })
  await openDocument(editor, team, target, 'requirements')
  // SPC-04 registers the real controller; until then a test one makes Suggesting usable
  await editor.evaluate((name) => {
    const w = window as unknown as Record<string, { registerSuggestModeController(c: unknown): () => void }>
    w[name]!.registerSuggestModeController({ enable: () => undefined, disable: () => undefined })
  }, REGISTRIES_GLOBAL)
  expect(await editor.locator('[data-editor-mode]').getAttribute('data-editor-mode')).toBe('editing')

  await caretAtEndOf(editor, 'so that <benefit>')
  await person.context.setOffline(true)
  await expect(collabStatus(editor)).toHaveAttribute('data-collab-status', 'offline')
  await editor.keyboard.type(' UNSENT-WORDS-OF-THE-EDITOR')
  await addProjectMember(team, target.project.id, EDITOR, 'commenter')
  await person.context.setOffline(false)

  const banner = editor.locator('[data-unsent-banner]')
  await expect(banner).toBeVisible({ timeout: BACK_WITHIN })
  await expect(banner).toContainText(en('specs.editor.status.unsentNotSaved'))
  await banner.locator('[data-copy-unsent]').click()
  await expect(banner.locator('[data-copy-result]')).toHaveText(en('specs.editor.status.copied'))
  const clipboard = await editor.evaluate(() => navigator.clipboard.readText())
  expect(clipboard).toContain('UNSENT-WORDS-OF-THE-EDITOR')

  // the editor shows the server's text, in Suggesting, and the server never took the words
  await expect(editorContent(editor)).not.toContainText('UNSENT-WORDS-OF-THE-EDITOR')
  await expect(editor.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
  await expect.poll(() => editor.locator('[data-mode-picker] [data-mode]').evaluateAll(els => els.map(e => e.getAttribute('data-mode')))).toEqual(['suggesting', 'viewing'])
  // SPC-02 stores the Markdown 2 s after a change: 3 s without the words
  await holds(async () => (await storedMarkdown(team, documentId)).includes('UNSENT-WORDS-OF-THE-EDITOR'), false, 3_000, 'the unsent words in the stored Markdown')
  await banner.locator('[data-dismiss-unsent]').click()
  await expect(banner).toHaveCount(0)
})

test('AC14: the session cookie deleted while typing shows signedOut; the same person signed in again sends the text; another person removes the copies', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const documentId = target.documents.requirements!
  const person = team.people[EDITOR]!
  const editor = person.page
  person.consoleGuard.allow(OFFLINE_ERRORS)
  // the ticket's 401 (the editor's signedOut) and the tab's own 401s once its session is gone
  person.consoleGuard.allow(/status of 401 \(Unauthorized\)/)
  const path = `/o/${team.orgSlug}/specs/${target.project.key}/s/${target.spec.slug}/requirements`
  await openDocument(editor, team, target, 'requirements')
  await caretAtEndOf(editor, 'so that <benefit>')
  await editor.keyboard.type(' typed-while-signed-in')
  await untilStored(team, documentId, md => md.includes('typed-while-signed-in'), 'the text typed before')

  // the cookie goes; the next connection (after a network blip) asks for a ticket and gets 401
  await person.context.clearCookies()
  await person.context.setOffline(true)
  await expect(collabStatus(editor)).toHaveAttribute('data-collab-status', 'offline')
  await editor.keyboard.type(' typed-while-signed-out')
  await person.context.setOffline(false)
  await expect(collabStatus(editor)).toHaveAttribute('data-collab-status', 'signed-out', { timeout: BACK_WITHIN })
  await expect(collabStatus(editor).getByRole('status')).toHaveText(en('specs.editor.status.signedOut'))
  await expect(collabStatus(editor).locator('[data-sign-in-again]')).toHaveAttribute('href', `/sign-in?returnTo=${encodeURIComponent(path)}`)
  await editor.keyboard.type(' and-more')
  await expect(editorContent(editor)).toContainText('typed-while-signed-out and-more')
  expect(await storedMarkdown(team, documentId)).not.toContain('typed-while-signed-out')
  const editorCopies = `nexgile-spec-${person.userId}-`
  expect(await databases(editor, editorCopies)).toEqual([`${editorCopies}${documentId}`])
  await offlineCopySaved(editor, `${editorCopies}${documentId}`)

  // the same person signs in again: what they typed meanwhile is sent from the offline copy
  await signInAs(editor, EDITOR, path)
  await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(collabStatus(editor)).toHaveAttribute('data-collab-status', 'synced', { timeout: BACK_WITHIN })
  const stored = await untilStored(team, documentId, md => md.includes('typed-while-signed-out and-more'), 'the text typed while signed out')
  expect(stored.split('typed-while-signed-out')).toHaveLength(2)

  // another person in the same browser: the editor's copies are gone
  await signInAs(editor, team.owner.email, path)
  await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => databases(editor, editorCopies)).toEqual([])
  expect(await databases(editor, `nexgile-spec-${team.owner.userId}-`)).toEqual([`nexgile-spec-${team.owner.userId}-${documentId}`])
})
