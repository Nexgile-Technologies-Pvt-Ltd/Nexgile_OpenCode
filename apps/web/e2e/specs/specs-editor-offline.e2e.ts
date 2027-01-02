/**
 * SPC-03's offline copy and sign-in journeys on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - AC6: going offline (Playwright's `setOffline`; the page closes its socket on the browser's `offline` event),
 *   typing 200 characters and coming back sends them; reloading while the document cannot connect (its ticket
 *   requests fail) shows them from IndexedDB, and they are sent once it can; the status line shows each state.
 * - The server closes the connection and takes no change for a while (its database only reads): the line says that what is written is
 *   kept, not that the person is offline; they write on, and it is stored once it can be, each word once.
 * - AC13: a person demoted to Commenter while offline with unsent edits comes back: the banner offers **Copy my
 *   unsent text**, the clipboard holds their text, the stored Markdown does not, and their editor shows the server's
 *   text in Suggesting (SPC-04's).
 * - AC14: the session cookie deleted while the person types: the editor says `signedOut` with **Sign in again**, or the
 *   tab goes to sign-in and back to the document (whichever request learns first that the session is gone, see
 *   `sessionEnded`); either way the text typed meanwhile stays in the offline copy, and signed in again as the same
 *   person it is stored; another person signing in in that browser removes the first one's offline copies.
 * - #1116: a paragraph somebody removed while the person typed in it offline: the banner offers those words, and the rest
 *   is stored.
 * - #1883: a browser that does not open its storage, never answers, or has no room left: the document opens and is stored all the same;
 *   offline the line says that nothing is kept, and the browser asks before the page goes.
 * - #1120: a spec or a feature that somebody deletes while the person types in it offline: the page stays, offers those
 *   words, and is "Page not found" once the person let them go.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { stack } from '../support/stack.ts'
import { en } from '../support/session-checks.ts'
import { signInAs } from '../support/people.ts'
import { OFFLINE_ERRORS } from '../support/guards.ts'
import { modesOffered } from './support/document-actions.ts'
import { addProjectMember, clientOf, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'
import { holds } from '../support/waits.ts'
import { caretAtEndOf, collabStatus, databases, editorContent, editorSpec, offlineCopySaved, openDocument, seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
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

test('the server takes no change while somebody writes: the line says that it is kept, and it is stored once that works again', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/503 \(Service Unavailable\)/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const documentId = target.documents.requirements!
  const other = team.people[EDITOR]!.page
  let takesNone = false
  let close = () => {}
  let say = (_isStored: boolean) => {}
  await page.route(/\/collab-ticket$/, route =>
    takesNone
      ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Nothing can be changed or saved at the moment.', requestId: 'made-up', details: { reason: 'no_changes' } } }) })
      : route.fallback(),
  )
  await page.routeWebSocket(/\/collab\b/, (ws) => {
    const server = ws.connectToServer()
    // the service's own word for it: the message `stored` of the connection
    say = (isStored) => ws.send(Buffer.from([4, isStored ? 1 : 0]))
    close = () => {
      void server.close()
      void ws.close({ code: 4503, reason: 'unavailable' })
    }
  })
  await openDocument(page, team, target, 'requirements')
  await openDocument(other, team, target, 'requirements')
  await caretAtEndOf(page, 'so that <benefit>')
  await page.keyboard.type(' written-before')
  await expect(editorContent(other)).toContainText('written-before')

  // connected, and the service only holds what is written: nobody is told "Saved", by the line or by the key that saves elsewhere
  const line = collabStatus(page).getByRole('status')
  await expect(line).toHaveText(en('specs.editor.status.saved'))
  say(false)
  await expect(line).toHaveText(en('specs.editor.status.noChanges'))
  await expect(line).toBeInViewport()
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced')
  await page.keyboard.press('ControlOrMeta+s')
  // beside the notices of other things, such as the colleagues who joined a moment ago
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('specs.editor.status.noChanges') })).toBeVisible()
  await expectNoSeriousViolations(page)
  say(true)
  await expect(line).toHaveText(en('specs.editor.status.saved'))

  takesNone = true
  close()
  await expect(line).toHaveText(en('specs.editor.status.noChanges'), { timeout: 20_000 })
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'offline')
  await page.keyboard.type(' written-meanwhile')
  await expect(editorContent(page)).toContainText('written-before written-meanwhile')
  await expect(page.locator('[data-stored-text]')).toHaveCount(0)
  await offlineCopySaved(page, `nexgile-spec-${team.owner.userId}-${documentId}`)
  await holds(async () => (await editorContent(other).textContent())?.includes('written-meanwhile') ?? false, false, 2_000, 'the kept words at the other person')

  takesNone = false
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced', { timeout: BACK_WITHIN })
  await expect(collabStatus(page).getByRole('status')).toHaveText(en('specs.editor.status.saved'))
  await expect(editorContent(other)).toContainText('written-before written-meanwhile')
  const stored = await untilStored(team, documentId, md => md.includes('written-meanwhile'), 'the words written meanwhile')
  expect(stored.split('written-meanwhile')).toHaveLength(2)
})

/** What the storage of a browser does when its profile is broken, in Safari on a bad day, and on a full disk. */
const BROKEN_STORAGE = {
  'cannot open its storage': () => {
    IDBFactory.prototype.open = () => {
      const request = new EventTarget() as unknown as IDBOpenDBRequest
      Object.defineProperty(request, 'error', { value: new DOMException('Internal error opening backing store for indexedDB.open.', 'UnknownError') })
      setTimeout(() => request.onerror?.({ target: request } as unknown as Event), 5)
      return request
    }
  },
  'gets no answer from its storage': () => {
    IDBFactory.prototype.open = () => new EventTarget() as unknown as IDBOpenDBRequest
  },
  'has no room left in its storage': () => {
    const add = IDBObjectStore.prototype.add
    let copies = 0
    IDBObjectStore.prototype.add = function (...of) {
      const request = add.apply(this, of)
      // the first is the document as it was opened
      if (this.name === 'updates' && ++copies > 1) this.transaction.abort()
      return request
    }
  },
}

for (const [what, breakStorage] of Object.entries(BROKEN_STORAGE))
  test(`a browser that ${what}: the document opens and is stored, and offline the page says that it keeps nothing`, async ({ page, browser, specsTeam, consoleGuard }) => {
    test.setTimeout(120_000)
    consoleGuard.allow(OFFLINE_ERRORS)
    // y-indexeddb leaves the first write that the browser gave up to nobody; there is no second one. In the words of Chromium, Firefox and Safari
    consoleGuard.allow(/AbortError: (The transaction|A request|The operation) was aborted/)
    const team = await specsTeam(browser, [])
    const target = await editorSpec(team, {})
    await page.addInitScript(breakStorage)
    await openDocument(page, team, target, 'requirements')
    await caretAtEndOf(page, 'so that <benefit>')
    await page.keyboard.type(' typed on this computer')
    await untilStored(team, target.documents.requirements!, (markdown) => markdown.includes('typed on this computer'), 'the words typed on this computer')

    await page.context().setOffline(true)
    await expect(collabStatus(page).getByRole('status')).toHaveText(en('specs.editor.status.offlineNotKept'))
    await page.keyboard.type(' and without a network')
    const asked = page.waitForEvent('dialog')
    await page.close({ runBeforeUnload: true })
    const question = await asked
    expect(question.type()).toBe('beforeunload')
    await question.dismiss()
    await expect(editorContent(page)).toContainText('and without a network')

    await page.context().setOffline(false)
    await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced', { timeout: BACK_WITHIN })
    await untilStored(team, target.documents.requirements!, (markdown) => markdown.includes('typed on this computer and without a network'), 'the words typed without a network')
    // all is stored: nobody is asked any more. A storage that says nothing is waited for ten seconds, before the document is asked for
    await page.reload()
    await expect(editorContent(page)).toContainText('and without a network', { timeout: BACK_WITHIN })
  })

test('#1116: words typed offline in a paragraph that somebody removed meanwhile can still be copied', async ({ page, browser, browserName, specsTeam, consoleGuard }) => {
  consoleGuard.allow(OFFLINE_ERRORS)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const documentId = target.documents.design!
  await seedDocument(team, documentId, '# Design\n\nThis paragraph goes.\n\nThis one stays.\n')
  const other = team.people[EDITOR]!.page
  await openDocument(page, team, target, 'design')
  await openDocument(other, team, target, 'design')
  if (browserName === 'chromium') await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: stack.web })

  await page.context().setOffline(true)
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'offline')
  await caretAtEndOf(page, 'This paragraph goes.')
  await page.keyboard.type(' Typed on the train.')
  await caretAtEndOf(page, 'This one stays.')
  await page.keyboard.type(' So does this.')
  await caretAtEndOf(other, 'This paragraph goes.')
  await other.keyboard.press('Shift+Home')
  await other.keyboard.press('Delete')
  await other.keyboard.press('Backspace')
  await untilStored(team, documentId, md => !md.includes('goes'), 'the paragraph gone')

  await page.context().setOffline(false)
  const banner = page.locator('[data-unsent-banner="removed"]')
  await expect(banner).toContainText(en('specs.editor.status.unsentRemoved'), { timeout: BACK_WITHIN })
  await untilStored(team, documentId, md => md.includes('This one stays. So does this.') && !md.includes('train'), 'the words that have a place')
  await banner.locator('[data-copy-unsent]').click()
  await expect(banner).toContainText(en('specs.editor.status.copiedRemoved'))
  if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('This paragraph goes. Typed on the train.')
  await banner.locator('[data-dismiss-unsent]').click()
  await expect(banner).toHaveCount(0)
})

for (const isSlow of [false, true]) {
  test(`AC13: demoted to Commenter while offline with unsent edits${isSlow ? ', and the project cannot be read at once' : ''}: Copy my unsent text, the server's text in Suggesting`, async ({ browser, browserName, specsTeam }) => {
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
    const target = await editorSpec(team, { [EDITOR]: 'editor' })
    const documentId = target.documents.requirements!
    const person = team.people[EDITOR]!
    const editor = person.page
    person.consoleGuard.allow(OFFLINE_ERRORS)
    // Playwright has the clipboard permissions in Chromium only: Firefox and WebKit refuse the names
    if (browserName === 'chromium') await person.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: stack.web })
    await openDocument(editor, team, target, 'requirements')
    expect(await editor.locator('[data-editor-mode]').getAttribute('data-editor-mode')).toBe('editing')

    await caretAtEndOf(editor, 'so that <benefit>')
    await person.context.setOffline(true)
    await expect(collabStatus(editor)).toHaveAttribute('data-collab-status', 'offline')
    await editor.keyboard.type(' UNSENT-WORDS-OF-THE-EDITOR')
    await addProjectMember(team, target.project.id, EDITOR, 'commenter')
    // the page reads the project again when the rights change: an answer that fails took the page away, and the words with it
    const readings = { count: 0 }
    if (isSlow) {
      person.consoleGuard.allow(/status of 503/)
      await editor.route(/\/spec-projects\/by-key\//, async (route) => {
        if (readings.count++ < 2) await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"unavailable","message":"x"}}' })
        else await route.continue()
      })
    }
    await person.context.setOffline(false)

    const banner = editor.locator('[data-unsent-banner]')
    await expect(banner).toBeVisible({ timeout: BACK_WITHIN })
    await expect(banner).toContainText(en('specs.editor.status.unsentNotSaved'))
    // in a narrow window, or the narrow column that the outline, the panels and the agent leave: the buttons stand below the words
    const size = editor.viewportSize()!
    await editor.setViewportSize({ width: 360, height: size.height })
    const lines = await banner.locator('[data-unsent-words]').evaluate((words) => Math.round(words.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(words).lineHeight)))
    expect(lines).toBeLessThanOrEqual(4)
    await editor.setViewportSize(size)
    await banner.locator('[data-copy-unsent]').click()
    await expect(banner.locator('[data-copy-result]')).toHaveText(en('specs.editor.status.copied'))
    // Chromium lets the test read the clipboard back; in Firefox and WebKit the page cannot read it without a paste
    if (browserName === 'chromium') {
      const clipboard = await editor.evaluate(() => navigator.clipboard.readText())
      expect(clipboard).toContain('UNSENT-WORDS-OF-THE-EDITOR')
    }

    if (isSlow) {
      await expect.poll(() => readings.count, { message: 'it is read again until the server answers', timeout: 40_000 }).toBeGreaterThan(2)
      await expect(banner).toBeVisible()
    }
    // the editor shows the server's text, in Suggesting, and the server never took the words
    await expect(editorContent(editor)).not.toContainText('UNSENT-WORDS-OF-THE-EDITOR')
    await expect(editor.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
    await expect.poll(() => modesOffered(editor)).toEqual(['suggesting', 'viewing'])
    // SPC-02 stores the Markdown 2 s after a change: 3 s without the words
    await holds(async () => (await storedMarkdown(team, documentId)).includes('UNSENT-WORDS-OF-THE-EDITOR'), false, 3_000, 'the unsent words in the stored Markdown')
    await banner.locator('[data-dismiss-unsent]').click()
    await expect(banner).toHaveCount(0)
  })
}

for (const what of ['spec', 'feature', 'note'] as const) {
  test(`a ${what} deleted by somebody else while a person types offline: the page stays with their words until they let it go`, async ({ browser, specsTeam }) => {
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
    const target = await editorSpec(team, { [EDITOR]: 'editor' })
    const client = clientOf(team)
    const orgId = team.orgId
    const person = team.people[EDITOR]!
    const editor = person.page
    person.consoleGuard.allow(OFFLINE_ERRORS)
    // the page reads what is gone once more
    person.consoleGuard.allow(/status of 404/)
    let note: string | null = null
    if (what === 'spec') await openDocument(editor, team, target, 'requirements')
    else if (what === 'note') {
      const { file } = await client.call('specs.knowledge.project.createNote', { params: { orgId, projectId: target.project.id }, body: { name: 'Parcels', markdown: '# Parcels\n\nOne box for each order.' } })
      note = file.id
      await openShown(editor, team, `${specsPaths.project(team.orgSlug, target.project.key)}/knowledge/${note}`, editorContent(editor))
      await expect(collabStatus(editor)).toHaveAttribute('data-collab-status', 'synced')
    } else {
      await client.call('specs.projectDocs.create', { params: { orgId, projectId: target.project.id }, body: { kind: 'feature', title: 'Parcels', name: 'parcels' } })
      await openShown(editor, team, `${specsPaths.project(team.orgSlug, target.project.key)}/features/parcels`, editorContent(editor))
      await expect(collabStatus(editor)).toHaveAttribute('data-collab-status', 'synced')
    }
    await editorContent(editor).click()
    await editor.keyboard.press('Control+End')
    await person.context.setOffline(true)
    await expect(collabStatus(editor)).toHaveAttribute('data-collab-status', 'offline')
    await editor.keyboard.type(' WORDS-NOBODY-ELSE-HAS')
    if (note !== null) await client.call('specs.knowledge.delete', { params: { orgId, fileId: note } })
    else if (what === 'spec') await client.call('specs.specs.delete', { params: { orgId, specId: target.spec.id } })
    else {
      const { items } = await client.call('specs.projectDocs.list', { params: { orgId, projectId: target.project.id }, query: { kind: 'feature' } })
      await client.call('specs.projectDocs.delete', { params: { orgId, documentId: items.find((d) => d.name === 'parcels')!.id } })
    }
    await person.context.setOffline(false)

    const banner = editor.locator('[data-unsent-banner="noAccess"]')
    await expect(banner).toBeVisible({ timeout: BACK_WITHIN })
    await expect(banner).toContainText(en('specs.editor.status.unsentNoAccess'))
    await expect(editorContent(editor)).toContainText('WORDS-NOBODY-ELSE-HAS')
    const notFound = what === 'note' ? editor.locator('[data-knowledge-file-gone]') : editor.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })
    await holds(() => notFound.count(), 0, 2_000, 'the page with the words')
    await banner.locator('[data-dismiss-unsent]').click()
    await expect(notFound).toBeVisible()
  })
}

/** What the person was shown once the page found out that its session is gone (`sessionEnded`). */
interface SessionEndSeen {
  /** The editor's own status line said `signedOut`: its text and the **Sign in again** link. */
  editor: { text: string; signInAgain: string | null } | null
  /** The tab went to sign-in: the path and query it went to. */
  signIn: string | null
}

/**
 * Starts watching the page; the function returned waits until the page shows that its session is gone, and says how.
 * The first request to get a 401 decides:
 *
 * - the collab ticket (its own client, `useCollabDocument.ts`): the editor says `signedOut`, keeps the page and the
 *   edits, and offers **Sign in again**;
 * - any other request (the links read again once the project's events are back, the unread count): WEB-03's session
 *   signs the tab out (`session.ts`), and the signed-in route goes to `/sign-in?returnTo=<this document>`.
 *
 * On the document page the other reads follow the ticket within a second after the network is back, so the editor's
 * line may show only briefly, or not at all, before the tab goes to sign-in. Each status change is read with its words
 * and link at once, in the page (a MutationObserver; the shell changes pages without a reload, so it keeps running).
 */
async function sessionEnded(page: Page, within: number): Promise<() => Promise<SessionEndSeen>> {
  await page.evaluate(() => {
    const w = window as unknown as { __sessionEnd: { editor: { text: string; signInAgain: string | null } | null } }
    w.__sessionEnd = { editor: null }
    const read = () => {
      const line = document.querySelector('[data-collab-status="signed-out"]')
      if (!line || w.__sessionEnd.editor) return
      w.__sessionEnd.editor = { text: line.querySelector('[role="status"]')?.textContent ?? '', signInAgain: line.querySelector('[data-sign-in-again]')?.getAttribute('href') ?? null }
    }
    read()
    new MutationObserver(read).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-collab-status'] })
  })
  return async () => {
    let seen: SessionEndSeen = { editor: null, signIn: null }
    await expect.poll(async () => {
      seen = await page.evaluate(() => ({
        editor: (window as unknown as { __sessionEnd?: Pick<SessionEndSeen, 'editor'> }).__sessionEnd?.editor ?? null,
        signIn: location.pathname === '/sign-in' ? `${location.pathname}${location.search}` : null,
      }))
      return seen.editor !== null || seen.signIn !== null
    }, { timeout: within, intervals: [100], message: 'the editor says signedOut, or the tab is sent to sign in' }).toBe(true)
    return seen
  }
}

test('AC14: the session cookie deleted while typing shows signedOut or sends the tab to sign in; the same person signed in again sends the text; another person removes the copies', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  // The owner's own page is not used here. Left on the Agents home of the shared owner's current organisation (which
  // another worker's test may delete meanwhile), its 30 s workspace poll could log a 404 (consoleGuard).
  await page.goto('about:blank')
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const documentId = target.documents.requirements!
  const person = team.people[EDITOR]!
  const editor = person.page
  person.consoleGuard.allow(OFFLINE_ERRORS)
  // the ticket's 401 (the editor's signedOut) and the tab's own 401s once its session is gone
  person.consoleGuard.allow(/status of 401 \(Unauthorized\)/)
  const path = `/o/${team.orgSlug}/specs/${target.project.key}/s/${target.spec.slug}/requirements`
  const signInPath = `/sign-in?returnTo=${encodeURIComponent(path)}`
  const editorCopies = `nexgile-spec-${person.userId}-`
  const copy = `${editorCopies}${documentId}`
  await openDocument(editor, team, target, 'requirements')
  await caretAtEndOf(editor, 'so that <benefit>')
  await editor.keyboard.type(' typed-while-signed-in')
  await untilStored(team, documentId, md => md.includes('typed-while-signed-in'), 'the text typed before')

  // the cookie goes; the next connection (after a network blip) asks for a ticket and gets 401
  await person.context.clearCookies()
  await person.context.setOffline(true)
  await expect(collabStatus(editor)).toHaveAttribute('data-collab-status', 'offline')
  await editor.keyboard.type(' typed-while-signed-out')
  await expect(editorContent(editor)).toContainText('typed-while-signed-in typed-while-signed-out')
  await offlineCopySaved(editor, copy)
  const shown = await sessionEnded(editor, BACK_WITHIN)
  await person.context.setOffline(false)
  const seen = await shown()
  console.log(`[spc-03] AC14 session end shown: ${seen.editor ? 'the editor said signedOut' : 'not by the editor'}${seen.signIn ? ', then the tab went to sign in' : ''}`)
  if (seen.editor) {
    expect(seen.editor.text).toBe(en('specs.editor.status.signedOut'))
    expect(seen.editor.signInAgain).toBe(signInPath)
  }
  if (seen.signIn) expect(seen.signIn).toBe(signInPath)
  // nothing typed after the cookie went reached the server, and the offline copy still holds it
  expect(await storedMarkdown(team, documentId)).not.toContain('typed-while-signed-out')
  expect(await databases(editor, editorCopies)).toEqual([copy])

  // the same person signs in again: what they typed meanwhile is sent from the offline copy
  await signInAs(editor, EDITOR, path)
  await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(collabStatus(editor)).toHaveAttribute('data-collab-status', 'synced', { timeout: BACK_WITHIN })
  await expect(editorContent(editor)).toContainText('typed-while-signed-in typed-while-signed-out')
  const stored = await untilStored(team, documentId, md => md.includes('typed-while-signed-in typed-while-signed-out'), 'the text typed while signed out')
  expect(stored.split('typed-while-signed-out')).toHaveLength(2)

  // another person in the same browser: the editor's copies are gone
  await signInAs(editor, team.owner.email, path)
  await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => databases(editor, editorCopies)).toEqual([])
  expect(await databases(editor, `nexgile-spec-${team.owner.userId}-`)).toEqual([`nexgile-spec-${team.owner.userId}-${documentId}`])
})
