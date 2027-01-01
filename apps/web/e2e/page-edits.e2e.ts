/**
 * SHW-5 (#2343): a page is changed by hand in the Browser panel, in real workspace containers (docs/cloud/page-edits.md).
 *
 * - The normal way on a made-up shop with utility classes: five changes, one of them taken back and made again, sent, written by the agent, and the page of
 *   the code is what was shown by hand. Before that no file changed.
 * - The same on a shop with plain CSS, on one with CSS modules and on one with a style library in code, with other values and with the keyboard only.
 * - The page loads again by itself, the runner is killed, two people change the same thing, the agent forgets one change.
 * - Who may only look changes nothing, also not by hand; with the switch off everything is as before.
 *
 * The switch `cloud.page_edits` is turned on for the test's organisation only. `support/page-edits.ts` says how a person does it.
 */
import { SHOP_CHANGES, shopFiles } from '../../../packages/browser-host/src/__tests__/shop-page.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { inContainer } from './support/door.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { killAndStart } from './support/killed-runner.ts'
import { giveBack, haveBrowser, inPage, liveView, newChat, openPanel, sessionBrowserId, togglePanel, type Target } from './support/live-view.ts'
import { loadUntilShown } from './support/load.ts'
import { cardOf, changeByHand, developer, DRAWN_BY_HAND, DRAWN_BY_THE_CODE, drawnValues, editorOf, field, openShop, PAGE_EDITS, row, rowsOf, selectOnPage, words } from './support/page-edits.ts'
import { onPhone } from './support/phone.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { openAs } from './support/ticket-desk.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, runnerCall } from './support/workspace.ts'
import type { Page } from '@playwright/test'

const WIDE = { width: 1440, height: 900 }
const inFolder = (folder: string, files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([name, text]) => [`${folder}/${name}`, text]))
const composer = (page: Page) => page.locator('[contenteditable="true"]').first()
const send = (page: Page) => cardOf(page).getByRole('button', { name: en('browser.edits.send') })
/** The agent waits for its browser while a person has it. */
const giveBackAndSend = async (page: Page) => {
  await giveBack(page)
  await send(page).click()
}
const shot = (page: Page, name: string) => (process.env.NEXGILE_E2E_SHOTS ? page.screenshot({ path: `${process.env.NEXGILE_E2E_SHOTS}/shw5-${name}.png` }) : undefined)

test.use({ actionTimeout: 30_000 })

test.describe('a page is changed by hand (SHW-5)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(async ({ page, org }) => {
    test.setTimeout(600_000)
    await page.setViewportSize(WIDE)
    await setFlag(PAGE_EDITS, '--enabled', 'true', '--allow-org', org.slug)
  })
  test.afterEach(async ({ org }) => { await deleteWorkspaces(org) })

  /** A new chat with the Browser panel open. */
  async function chatWithPanel(page: Page, org: TestOrg, workspaceId: string) {
    const target: Target = { orgId: org.id, workspaceId }
    const sessionId = await newChat(page)
    await openPanel(page)
    return { target, sessionId, id: await sessionBrowserId(page, target, sessionId), route: new URL(page.url()).searchParams.get('route')! }
  }

  test('the normal way with utility classes: each change shows at once and only there, one is taken back, closing puts the page back, and what is sent stands in the code', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    const { model, asked, answers } = await developer(scriptedModel, () => ({ kind: 'utility' }))
    const { workspace, installed } = await createReadyWorkspace(page, org, { fakeGithub, model: { ...model, seesImages: true }, guard: consoleGuard }, { files: shopFiles('utility') })
    const project = `/data/workspace/${installed.repositories[0]!.fullName}`
    const changed = () => inContainer(workspace.id, `git -C ${project} status --short`).trim()
    const { target, id } = await chatWithPanel(page, org, workspace.id)
    const url = await openShop(page, target, id)
    expect(await drawnValues(page, target, id)).toEqual(DRAWN_BY_THE_CODE)

    // The panel says what was selected, where it stands in the code, and what it has now
    await selectOnPage(page, target, id, 'main button')
    await expect(editorOf(page).getByRole('heading')).toHaveText(en('browser.edits.named', { role: en('browser.edits.role.button'), name: 'Pay' }))
    await expect(editorOf(page)).toContainText(/Basket\.tsx:\d+/)
    await expect(words(page)).toHaveValue('Pay')
    await expect(words(page)).toBeFocused()
    await expect(field(page, 'background-color')).toHaveValue('teal-600')
    await expect(field(page, 'font-size')).toHaveValue('14')
    await expect(field(page, 'padding')).toHaveValue('6 · 14')
    await expect(field(page, 'border-radius')).toHaveValue('4')

    // Five changes, one after the other
    for (const one of SHOP_CHANGES) await changeByHand(page, target, id, one)
    await expect(cardOf(page).getByRole('heading')).toHaveText(en('browser.edits.count_other', { count: 5 }))
    await expect(rowsOf(page).nth(0)).toHaveText(row(en('browser.edits.role.heading'), en('browser.edits.what.font-size'), '21', 'text-title'))
    await expect(rowsOf(page).nth(1)).toHaveText(row('Pay', en('browser.edits.what.background-color'), 'teal-600', 'brand'))
    await expect(rowsOf(page).nth(2)).toHaveText(row(en('browser.edits.role.list'), en('browser.edits.what.gap'), 'spacing-2', 'space-row'))
    await expect(rowsOf(page).nth(3)).toHaveText(row('Pay', en('browser.edits.what.words'), 'Pay', 'Pay now'))
    await expect.poll(() => drawnValues(page, target, id)).toEqual(DRAWN_BY_HAND)
    await shot(page, '1-by-hand')
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
      await shot(page, `1-${colorScheme}`)
    }

    // The last one back, and made again
    await cardOf(page).getByRole('button', { name: en('browser.edits.takeLast') }).click()
    await expect(rowsOf(page)).toHaveCount(4)
    await expect.poll(async () => (await drawnValues(page, target, id))[4]).toBe(DRAWN_BY_THE_CODE[4])
    await changeByHand(page, target, id, SHOP_CHANGES[4]!)

    // Closed: the page is as the code draws it, and nothing was written. What was put away can be shown again
    await editorOf(page).getByRole('button', { name: en('browser.edits.close') }).click()
    await expect(editorOf(page)).toHaveCount(0)
    await expect.poll(() => drawnValues(page, target, id)).toEqual(DRAWN_BY_THE_CODE)
    await expect(cardOf(page)).toContainText(en('browser.edits.away_other', { count: 5 }))
    expect(changed()).toBe('')
    await cardOf(page).getByRole('button', { name: en('browser.edits.showAgain') }).click()
    await expect.poll(() => drawnValues(page, target, id)).toEqual(DRAWN_BY_HAND)
    expect(changed()).toBe('')

    // Sent: the agent gets the place in the code, before and after, and two pictures; what was typed in the message box stays there
    await composer(page).fill('And then tell me about it')
    await giveBackAndSend(page)
    await expect(cardOf(page)).toHaveCount(0, { timeout: 60_000 })
    await expect(composer(page)).toContainText('And then tell me about it')
    await expect(page.getByText('The changes are written. All 5 changes by hand are in the code')).toBeVisible({ timeout: 120_000 })
    expect(asked).toHaveLength(1)
    expect(asked[0]!.pictures).toBe(2)
    expect(asked[0]!.text).toMatch(/Button `<button>` "Pay"\n {3}- background: `background-color: #0d9488 → var\(--brand\)` \(it was `teal-600`; now `brand` of the design system, the variable `--brand`\)\n {3}- words: "Pay" → "Pay now"\n {3}- In the code, as the page tells it: `src\/Basket\.tsx:\d+`/)
    expect(answers[0]).toMatch(/^All 5 changes by hand are in the code/)
    await shot(page, '2-written')

    // In the code: the names of the project, no style on an element; the page of the code is what was shown by hand
    expect(changed().split('\n').map(line => line.trim())).toEqual(['M src/Basket.tsx', 'M src/words/en.json'])
    const written = inContainer(workspace.id, `git -C ${project} diff -U0`)
    for (const [, , is] of SHOP_CHANGES.map(one => one.code.utility)) expect(written).toContain(is)
    expect(written).not.toContain('style=')
    await haveBrowser(page, target, id)
    expect((await runnerCall(page, target, 'browser-pane:navigate', [id, url])).kind).toBe('result')
    await expect.poll(() => drawnValues(page, target, id), { timeout: 30_000 }).toEqual(DRAWN_BY_HAND)
  })

  test('plain CSS, CSS modules and a style library in code: the same changes arrive the way each project writes them', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    const kinds = ['css', 'modules', 'styled'] as const
    const portOf = (kind: string) => 3001 + kinds.indexOf(kind as (typeof kinds)[number])
    const { model, asked, answers } = await developer(scriptedModel, (text) => {
      const kind = kinds.find(one => text.includes(`localhost:${portOf(one)}/`))
      return kind && { kind, folder: kind }
    })
    const { workspace, installed } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { files: Object.assign({}, ...kinds.map(kind => inFolder(kind, shopFiles(kind)))) })
    const project = `/data/workspace/${installed.repositories[0]!.fullName}`
    const projectPage = page.url()
    for (const [at, kind] of kinds.entries()) {
      if (at > 0) await loadUntilShown(page, () => page.goto(projectPage), page.getByTestId('project-threads-button'), { timeout: 60_000 })
      const { target, id } = await chatWithPanel(page, org, workspace.id)
      await openShop(page, target, id, { folder: kind, port: portOf(kind) })
      for (const one of SHOP_CHANGES) await changeByHand(page, target, id, one)
      await expect.poll(() => drawnValues(page, target, id)).toEqual(DRAWN_BY_HAND)
      await giveBackAndSend(page)
      await expect(page.getByText('The changes are written. All 5 changes by hand are in the code').last()).toBeVisible({ timeout: 120_000 })
      expect([kind, asked.length, answers.length]).toEqual([kind, at + 1, at + 1])
      const written = inContainer(workspace.id, `git -C ${project} diff -U0 -- ${kind}`)
      for (const [, , is] of SHOP_CHANGES.map(one => one.code[kind])) expect(written).toContain(is.split('\n')[0]!)
      expect(written).not.toContain('style=')
    }
  })

  test('with the keyboard only, on a narrow panel and on a phone: arrows, Shift, Escape, and nothing that a thumb misses', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { files: shopFiles('css') })
    const { target, id } = await chatWithPanel(page, org, workspace.id)
    await openShop(page, target, id)
    await selectOnPage(page, target, id, 'main h1')
    const size = field(page, 'font-size')
    const drawn = (selector: string, name: string) => inPage<string>(page, target, id, `getComputedStyle(document.querySelector('${selector}')).getPropertyValue('${name}')`)
    await words(page).press('Tab')
    for (let tabs = 0; tabs < 12 && !(await size.evaluate(one => one === document.activeElement)); tabs++) await page.keyboard.press('Tab')
    await expect(size).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(size).toHaveValue('22')
    await page.keyboard.press('Shift+ArrowUp')
    await expect(size).toHaveValue('32')
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('ArrowUp')
    await expect(size).toHaveValue('23')
    await expect.poll(() => drawn('main h1', 'font-size')).toBe('23px')
    await expect(rowsOf(page)).toHaveCount(1)
    await expect(rowsOf(page).first()).toHaveText(row(en('browser.edits.role.heading'), en('browser.edits.what.font-size'), '21', '23'))
    // What is no value changes nothing, and says so
    await size.fill('big')
    await expect(size).toHaveAttribute('aria-invalid', 'true')
    await expect(editorOf(page)).toContainText(en('browser.edits.noValue'))
    await page.keyboard.press('Escape')
    await expect(size).toHaveValue('23')
    // Escape takes the change back, and then closes the panel
    await page.keyboard.press('Escape')
    await expect(rowsOf(page)).toHaveCount(0)
    await expect.poll(() => drawn('main h1', 'font-size')).toBe('21px')
    await page.keyboard.press('Escape')
    await expect(editorOf(page)).toHaveCount(0)

    // The panel at its narrowest: the page above, what can be changed under it
    await page.setViewportSize({ width: 1024, height: 768 })
    await selectOnPage(page, target, id, 'main button')
    await field(page, 'padding').fill('8 20')
    await expect.poll(() => drawn('main button', 'padding')).toBe('8px 20px')
    expect((await onPhone(page, 24)).wide).toEqual([])
    await expectNoSeriousViolations(page)
    await shot(page, '3-narrow')

    // A phone: the list is in the panel, everything can be hit and nothing reaches past the edge
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(liveView(page)).toBeVisible()
    await expect(editorOf(page)).toBeVisible()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
      await shot(page, `4-phone-${colorScheme}`)
    }
    expect((await onPhone(page, 24)).wide).toEqual([])
    await cardOf(page).scrollIntoViewIfNeeded()
    await expect(rowsOf(page)).toHaveCount(1)
    await expect(send(page)).toBeVisible()
  })

  test('the page loads again by itself, the runner is killed, and the agent forgets a change: nothing is lost, and what is missing is said', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    const { model, asked, answers } = await developer(scriptedModel, () => ({ kind: 'modules' }), { leavesOut: 1 })
    const { workspace, installed } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { files: shopFiles('modules') })
    const project = `/data/workspace/${installed.repositories[0]!.fullName}`
    const first = await chatWithPanel(page, org, workspace.id)
    const { target } = first
    let { id } = first
    await openShop(page, target, id)
    for (const one of SHOP_CHANGES.slice(0, 3)) await changeByHand(page, target, id, one)
    await inPage(page, target, id, 'void setTimeout(() => location.reload(), 50)')
    await expect.poll(async () => (await drawnValues(page, target, id).catch(() => [])).slice(0, 3), { timeout: 30_000 }).toEqual(DRAWN_BY_HAND.slice(0, 3))
    await expect(rowsOf(page)).toHaveCount(3)

    // Killed in the middle: the list is there again before its page is, and is put on it when it opens
    consoleGuard.allow(/WebSocket|Failed to load resource|closed/i)
    await killAndStart(org, workspace.id)
    await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(first.route)}`), togglePanel(page), { timeout: 120_000 })
    await openPanel(page)
    id = await sessionBrowserId(page, target, first.sessionId)
    await expect(rowsOf(page)).toHaveCount(3, { timeout: 30_000 })
    await expect(rowsOf(page).first()).toContainText(en('browser.edits.state.elsewhere'))
    await openShop(page, target, id)
    await expect.poll(async () => (await drawnValues(page, target, id)).slice(0, 3), { timeout: 30_000 }).toEqual(DRAWN_BY_HAND.slice(0, 3))
    await expect(rowsOf(page).first()).not.toContainText(en('browser.edits.state.elsewhere'))
    for (const one of SHOP_CHANGES.slice(3)) await changeByHand(page, target, id, one)

    // Sent once, though the button was pressed twice; the check says which one the agent left out
    await giveBack(page)
    await send(page).dblclick()
    await expect(page.getByText('The changes are written. 4 of 5 changes by hand are in the code.')).toBeVisible({ timeout: 120_000 })
    expect(asked).toHaveLength(1)
    expect(answers[0]).toMatch(/2\. not yet: button "Pay": background-color: the page has "#0d9488", wanted is "#00897b"/)
    expect(inContainer(workspace.id, `git -C ${project} diff -U0`)).not.toContain('var(--brand)')
  })

  test('two people: the second one is told, and nothing is overwritten; who may only look changes nothing, also not by hand; another organisation gets nothing', async ({ page, org, fakeGithub, fakeModel, addMember, consoleGuard, browser }) => {
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { files: shopFiles('css') })
    const { target, id, route } = await chatWithPanel(page, org, workspace.id)
    await openShop(page, target, id)
    await changeByHand(page, target, id, SHOP_CHANGES[0]!)
    await giveBack(page)
    const address = `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`
    const joins = async (email: string, role: 'editor' | 'viewer') => {
      const userId = await addMember(org, email, 'editor')
      await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role } }))
      return openAs(() => browser.newContext(), email, address)
    }

    // An editor sees the list and changes the page too: both have both
    const editor = await joins('editor@acme.test', 'editor')
    await expect(rowsOf(editor.page)).toHaveCount(1, { timeout: 120_000 })
    await togglePanel(editor.page).click()
    await expect(liveView(editor.page)).toHaveAttribute('data-live-state', 'live', { timeout: 60_000 })
    await changeByHand(editor.page, target, id, SHOP_CHANGES[1]!)
    await giveBack(editor.page)
    await expect(rowsOf(page)).toHaveCount(2)
    // An order that knows only the list of before is refused, and gets the list of now
    const list = async () => {
      const answer = await runnerCall(page, target, 'browser-pane:page-edits', [id])
      if (answer.kind !== 'result') throw new Error(JSON.stringify(answer))
      return answer.result as { rev: number; edits: unknown[]; isLate?: true }
    }
    const before = await list()
    const late = await runnerCall(page, target, 'browser-pane:edit-page', [id, before.rev - 1, []])
    expect(late).toMatchObject({ kind: 'result', result: { rev: before.rev, isLate: true } })
    expect((await list()).edits).toHaveLength(2)

    // Who may only look sees the page with its changes, no list to send and nothing to select; the channel refuses them by hand
    const viewer = await joins('viewer@acme.test', 'viewer')
    await expect(togglePanel(viewer.page)).toBeVisible({ timeout: 120_000 })
    await togglePanel(viewer.page).click()
    await expect(liveView(viewer.page)).toHaveAttribute('data-live-state', 'live', { timeout: 60_000 })
    await expect(viewer.page.getByRole('button', { name: en('browser.edits.select'), exact: true })).toHaveCount(0)
    await expect(cardOf(viewer.page)).toHaveCount(0)
    for (const [channel, args] of [['browser-pane:edit-page', [id, before.rev, []]], ['browser-pane:look-at-element', [id, [{ selector: 'h1' }]]], ['browser-pane:edit-pictures', [id]]] as const) {
      expect([channel, await runnerCall(viewer.page, target, channel, [...args])]).toMatchObject([channel, { kind: 'error', code: 'FORBIDDEN_ROLE' }])
    }
    expect((await list()).edits).toHaveLength(2)

    const stranger = await openAs(() => browser.newContext(), 'owner@globex.test', '/')
    expect((await stranger.page.request.get(`/api/v1/orgs/${org.id}/workspaces/${workspace.id}`)).status()).toBe(404)
  })

  test('with the switch off: Select element sends the element to the message box as before, and the channels refuse', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    await setFlag(PAGE_EDITS, '--remove-allow-org', org.slug)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { files: shopFiles('css') })
    const { target, id } = await chatWithPanel(page, org, workspace.id)
    await openShop(page, target, id)
    await giveBack(page)
    await expect(page.getByRole('button', { name: en('browser.edits.select'), exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: en('browser.toolbar.selectElement'), exact: true }).click()
    await expect(page.locator('[data-browser-picking]')).toContainText(en('browser.picker.hint'))
    const box = (await liveView(page).boundingBox())!
    await expect(liveView(page)).toHaveAttribute('data-picking', '')
    await page.mouse.click(box.x + box.width / 2, box.y + 20)
    await expect(composer(page)).toContainText(`## ${en('browser.feedback.heading')}`)
    await expect(editorOf(page)).toHaveCount(0)
    for (const [channel, args] of [['browser-pane:page-edits', [id]], ['browser-pane:edit-page', [id, 0, []]], ['browser-pane:look-at-element', [id, [{ selector: 'h1' }]]], ['browser-pane:edit-pictures', [id]]] as const) {
      expect([channel, (await runnerCall(page, target, channel, [...args])).kind]).toEqual([channel, 'error'])
    }
  })
})
