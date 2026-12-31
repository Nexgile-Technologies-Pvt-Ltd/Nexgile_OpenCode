/**
 * The walk of a new team to its first change (#1852, the epic of HLP-1 to HLP-4), without an AI key: from no project to the button that lets
 * Cowork build an item.
 *
 * - On a phone, with a thumb: whoever makes a project meets the steps; each button leads to a control that is in sight and has the focus,
 *   also where the tree of the page lies over it.
 * - With the keyboard alone, on a usual window.
 * - Victor Viewer finds every place, is offered nothing that he may not do, and reads who can give him the role.
 */
import type { Locator, Page } from '@playwright/test'
import { PROJECT_FIRST_STEPS, type ProjectFirstStep, type ProjectFirstSteps } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { NEEDS_LOCAL_STACK, localStack } from '../support/notifications.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { steady } from '../support/waits.ts'
import { projectTabs } from './support/project-tabs.ts'
import { editorContent, pasteHtml, selectWholeText } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, isInDepth, KEY_IS_FREE, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const VICTOR = 'viewer@acme.test'
test.skip(!localStack(), NEEDS_LOCAL_STACK)

const drawer = (page: Page) => page.locator('aside[data-first-steps]')
const step = (page: Page, id: ProjectFirstStep) => drawer(page).locator(`[data-first-step="${id}"]`)
const text = (page: Page) => page.locator('[data-editor-ready="true"]')

const REQUIREMENTS = '<h2>Introduction</h2><p>Guests change a booking themselves.</p><h2>Requirements</h2><h3>Requirement 1: Change a booking</h3><p><strong>User Story:</strong> As a guest, I want to change my booking, so that I need not call.</p><h4>Acceptance Criteria</h4><ol><li><p>WHEN a guest changes a booking THEN THE system SHALL save the change within 2 seconds</p></li></ol>'
const DESIGN = '<h2>Overview</h2><p>The booking gets the time of its last change.</p>'
const TASKS = '- [ ] 1. Store the time of the last change\n  - _Requirements: 1.1_\n'

/** The person: a thumb, or keys. */
interface Hand {
  press(control: Locator): Promise<void>
  /** The steps are open beside the page, or over it. */
  steps(): Promise<void>
}

/** From the page where a project is made to the button that starts a run. `led` looks at each control that a step leads to. */
async function firstChange(page: Page, team: SpecsTeam, github: FakeGithubHelpers, hand: Hand, led: (control: Locator, what: string) => Promise<void>): Promise<void> {
  await github.installApp(team.org, { repositories: ['shop-demo'] })
  team.owner.consoleGuard.allow(KEY_IS_FREE)
  await openShown(page, team, `/o/${team.orgSlug}/specs/new`, page.getByLabel(en('specs.project.form.name')))
  await hand.press(page.getByLabel(en('specs.project.form.name')))
  await page.keyboard.type('Bookings')
  await hand.press(page.getByRole('button', { name: en('specs.project.new.create') }))

  // whoever makes a project meets the steps, with the focus
  await expect(step(page, 'documents')).toBeVisible({ timeout: 30_000 })
  await expect(drawer(page).getByRole('heading', { level: 2 })).toBeFocused()
  await expect(page).toHaveURL((url) => url.pathname === specsPaths.project(team.orgSlug, 'BOO') && url.hash === '')
  const goOn = async (id: ProjectFirstStep, control: Locator) => {
    await hand.steps()
    await expect(step(page, id)).toHaveAttribute('aria-current', 'step', { timeout: 30_000 })
    await hand.press(step(page, id).locator('[data-first-step-go]'))
    await expect(control).toBeFocused({ timeout: 45_000 })
    // the page that is still loading gives the focus to its heading once more, and the control gets it back
    expect(await steady(() => control.evaluate((e) => document.activeElement === e), 700, { what: 'who has the focus' })).toBe(true)
    await led(control, id)
  }
  const writes = async (html: string, plain = '') => {
    await expect(text(page)).toBeVisible({ timeout: 45_000 })
    await hand.press(editorContent(page))
    // Playwright's finger marks a word of the text in WebKit and gives it no focus, which a person's does
    await selectWholeText(page)
    await pasteHtml(page, html, plain)
  }

  await goOn('documents', page.locator('[data-knowledge-home] [data-piece-action="main"]'))
  const chooser = page.waitForEvent('filechooser', { timeout: 15_000 })
  await hand.press(page.locator('[data-knowledge-home] [data-piece-action="main"]'))
  await (await chooser).setFiles({ name: 'rooms.md', mimeType: 'text/markdown', buffer: Buffer.from('# Rooms\n\nEach room has one guest.\n') })

  const connectCode = async () => {
    await goOn('code', page.locator('[data-repository-select]'))
    await page.locator('[data-repository-select]').selectOption({ index: 1 })
    await hand.press(page.locator('[data-connect-button]'))
  }
  // WLK-1: nobody has to connect code for a product that is new before something of it is specified
  const inDepth = await isInDepth(team)
  if (inDepth) {
    // the first requirement comes from the plan that the agent makes; whoever writes it alone has the button above it
    await goOn('requirement', page.locator('button[data-get-started]'))
    await hand.press(page.locator('[data-new-change-door]'))
    await expect(page.locator('[data-change-form] textarea')).toBeVisible({ timeout: 45_000 })
    await hand.press(page.locator('[data-change-form] textarea'))
  } else {
    await connectCode()
    await goOn('requirement', page.locator('[data-change-form] textarea'))
  }
  await page.keyboard.type('Guests can change a booking until noon of the day before, so that the hotel can plan.')
  await hand.press(page.getByRole('button', { name: en('specs.newChange.ways.write') }))
  await expect(text(page)).toBeVisible({ timeout: 60_000 })
  // the name of the page is a whole part of the sentence
  await expect(page.locator('[data-spec-page]')).toContainText('Guests can change a booking until noon of the day before')
  await expect(page.locator('[data-spec-page]')).not.toContainText('of the day before…')
  // the sentences of the template wait for the person: their blanks are marked, and nothing is wrong yet
  await expect(editorContent(page).locator('.spec-check-info').first()).toBeVisible({ timeout: 20_000 })
  await expect(editorContent(page).locator('.spec-check-error')).toHaveCount(0)
  await writes(REQUIREMENTS)
  if (inDepth) await connectCode()

  // without a key the agent says who sets it up, and the person writes
  for (const [id, html, plain] of [['design', DESIGN, ''], ['work_items', '', TASKS]] as const) {
    await hand.steps()
    await expect(step(page, id)).toHaveAttribute('aria-current', 'step', { timeout: 30_000 })
    await hand.press(step(page, id).locator('[data-first-step-go]'))
    await expect(page).toHaveURL((url) => url.pathname.endsWith(id === 'design' ? '/design' : '/tasks'))
    await expect(page.locator('[data-agent-drawer]')).toContainText(en('specs.agent.setup.title'), { timeout: 45_000 })
    // on a phone the agent lies over the text
    if ((await page.locator('[data-frame-part="text"][inert]').count()) > 0) await hand.press(page.locator('[data-frame-close-panel]'))
    // the text is stored some seconds after the last key, and the steps are read again every four
    const read = page.waitForResponse(async (answer) => {
      if (!answer.url().endsWith('/first-steps') || !answer.ok()) return false
      const now = (await answer.json()) as ProjectFirstSteps
      return id === 'design' ? now.steps.some((one) => one.step === 'design' && one.done) : now.next.workItems?.hasTasks === true
    }, { timeout: 45_000 })
    await writes(html, plain)
    await hand.steps()
    await read
  }
  const project = (await clientOf(team).call('specs.projects.list', { params: { orgId: team.orgId }, query: {} })).items[0]!
  await goOn('work_items', page.locator('[data-create-work-items-button]'))
  await hand.press(page.locator('[data-create-work-items-button]'))
  await expect.poll(async () => (await clientOf(team).call('specs.workItems.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })).items.length, { timeout: 30_000 }).toBe(1)
  await goOn('build', page.locator('[data-run-in-cloud]'))
  await hand.steps()
  expect(await drawer(page).locator('[data-first-step][data-done="true"]').evaluateAll((all) => all.map((e) => e.getAttribute('data-first-step')))).toEqual(PROJECT_FIRST_STEPS.filter((id) => id !== 'build'))
}

test('on a phone: each step leads to a control in sight, with the thumb alone', async ({ page, browser, specsTeam, fakeGithub }) => {
  test.setTimeout(360_000)
  const team = await specsTeam(browser, [])
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await page.context().storageState() })
  try {
    const small = await phone.newPage()
    await firstChange(small, team, fakeGithub, {
      press: (control) => control.tap(),
      async steps() {
        if (await drawer(small).isVisible()) return
        await small.locator('[data-project-menu-open]').tap()
        await small.locator('nav[data-project-menu] [data-place="getStarted"]').tap()
        await expect(drawer(small)).toBeVisible()
      },
    }, async (control, what) => {
      await expect(drawer(small), what).toHaveCount(0)
      // what lies at its middle is the control itself: no tree, no drawer and no bar over it
      expect(await control.evaluate((e) => {
        const box = e.getBoundingClientRect()
        const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        return at !== null && (at === e || e.contains(at))
      }), `${what} is in sight`).toBe(true)
      expect(await sideways(small), what).toEqual([])
    })
  } finally {
    await phone.close()
  }
})

test('with the keyboard alone', async ({ page, browser, specsTeam, fakeGithub }) => {
  test.setTimeout(360_000)
  const team = await specsTeam(browser, [])
  await page.setViewportSize({ width: 1440, height: 900 })
  /** Where the focus is: on the control, where it was at the last look, or somewhere else. */
  const look = (control: Locator) => control.evaluate((e) => {
    const page = globalThis as { e2eHadFocus?: Element | null }
    const [had, now] = [page.e2eHadFocus, document.activeElement]
    page.e2eHadFocus = now
    return now === e ? 'there' : now === had && now !== document.body ? 'still' : 'moved'
  })
  /**
   * Tab, from where the person is, until the control has the focus. Past the last stop of a page a browser goes through its own buttons and
   * comes back to the first stop. Playwright's Firefox has no buttons of its own: the last stop keeps the focus there.
   */
  const reach = async (control: Locator) => {
    await expect(control).toBeVisible()
    for (let n = 0; n < 80; n++) {
      const now = await look(control)
      if (now === 'there') return
      if (now === 'still' && n > 0) await page.locator('[data-skip-link]').focus()
      else await page.keyboard.press('Tab')
    }
    throw new Error(`80 presses of Tab do not reach ${String(control)}`)
  }
  await firstChange(page, team, fakeGithub, {
    async press(control) {
      await reach(control)
      if (!(await control.evaluate((e) => (e as HTMLElement).isContentEditable || e.matches('input, textarea')))) await page.keyboard.press('Enter')
    },
    async steps() {
      if (await drawer(page).isVisible()) return
      await reach(page.locator('[data-place="getStarted"]'))
      await page.keyboard.press('Enter')
      await expect(drawer(page).getByRole('heading', { level: 2 })).toBeFocused()
    },
  }, async (control, what) => {
    await expect(control, `${what} shows that it has the focus`).toHaveAttribute('data-led-here', '')
  })
  // one press goes past the header and the menu of the project, to the page itself
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'BOO')}/items`, page.locator('[data-work-item-row]').first())
  await page.locator('[data-skip-link]').focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => [document.activeElement?.closest('[data-specs-page]') !== null, document.activeElement?.closest('nav[data-project-menu]') !== null])).toEqual([true, false])
})

test('Victor Viewer finds every place, is refused nothing that he was offered, and reads who can give him the role', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VICTOR, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Bookings', key: 'BOO' })
  await addProjectMember(team, project.id, VICTOR, 'viewer')
  const spec = await createSpec(team, project.id, { name: 'Change a booking', type: 'feature' })
  const item = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Store the change' } })
  const victor = team.people[VICTOR]!.page
  const refused: string[] = []
  victor.on('response', (answer) => {
    if (answer.status() === 403 && answer.url().includes('/api/')) refused.push(`${answer.request().method()} ${new URL(answer.url()).pathname}`)
  })
  const home = specsPaths.project(team.orgSlug, 'BOO')
  await openShown(victor, team, home, victor.locator('nav[data-project-menu]'))
  await expect(victor.locator('[data-place="getStarted"]')).toHaveCount(0)
  const places = [...(await projectTabs(victor)).map(({ path }) => path), specsPaths.spec(team.orgSlug, 'BOO', spec.slug, 'requirements'), specsPaths.item(team.orgSlug, 'BOO', item.key), `${home}/tools`]
  expect(places.length).toBeGreaterThan(8)
  for (const path of places) {
    await openShown(victor, team, path, victor.locator('main h1, main h2').first())
    await expect(victor.locator('[data-new-change-door], [data-run-in-cloud], [data-create-work-items-button], [data-knowledge-add], [data-first-steps]'), path).toHaveCount(0)
  }
  expect(refused).toEqual([])

  await openShown(victor, team, `${home}/new`, victor.getByText(en('specs.newChange.notAllowed.here')))
  await expect(victor.locator('main')).toContainText(/For that you need the role Editor\. .+ can give it to you\./)
  await expect(victor.locator('main textarea')).toHaveCount(0)
  await expectNoSeriousViolations(victor)
})
