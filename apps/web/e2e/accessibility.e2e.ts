/**
 * WEB-12 (#482) step 11: the web app's screens under axe, with the desktop's WCAG tags and failing impacts
 * (`apps/electron/quality/budgets.json`), in `chromium`, `firefox` and `webkit` at 1280 px and in `mobile-chromium` and
 * `mobile-webkit` at 390 px (the config's projects). Each test walks its screens and scans each one into an
 * `AccessibilityReport` (support/axe-report.ts), which also reads each screen's text for a raw translation key
 * (`web.…`, `cloud.…`, `specs.…`; the raw-key scan of step 11's `i18n.e2e.ts`). The report is attached to the test
 * (`accessibility-report.txt`, every screen it scanned) and checked once at the end, so one run lists every screen
 * with a problem.
 *
 * - Signed out: sign-in, sign-up, an invitation (signed out, then as the invited person), welcome, new organisation and
 *   the unsupported page (`CSS.supports` stubbed before the app starts).
 * - The shell (WEB-15): every account tab, the inbox empty and with items, the notification menu open, the Agents
 *   home with no workspace, the not-found page, and `/unsubscribe` before and after confirming, from the link of an
 *   email read from Mailpit.
 * - Every organisation settings page, the Secrets page's add and replace dialogs, and a workspace's Secrets tab.
 * - The Agents and the workspace (runner containers): New workspace with the fake installation's repositories, the
 *   start-up view with the trust step; in the workspace a new chat, a chat with the model's reply, the search and
 *   command palettes, the project page with a thread card, the thread pane, Review changes, every Settings page the
 *   web shows and an AI connection's form; a creation opened in a tab of its own; the Agents home with the
 *   workspace, its delete dialog, and the waking overlay (the workspace stopped, then opened).
 * - Reduced motion: with `prefers-reduced-motion: reduce` no animation or transition in the shell lasts a millisecond,
 *   and the loader's spinner (`#_loader svg`, in a tab that never runs the app) stands still.
 */
import { randomBytes } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { allMessagesText, autoModeVerdict, lastMessageRole, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { AccessibilityReport } from './support/axe-report.ts'
import { deleteOrg, expect, test, type TestOrg } from './support/fixtures.ts'
import { gotoReady } from './support/load.ts'
import { devNotify, freshOwner, localStack, NEEDS_LOCAL_STACK, unsubscribeLinks, waitForMail } from './support/notifications.ts'
import { recordOrg, signedInRequestContext, signInAs, signInNew } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, lastToolCallName, personSaid, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { asOwner, createSettledWorkspace, deleteWorkspaces, trustAndOpen } from './support/workspace.ts'

/** The page's heading shows and nothing says it is still loading. */
async function settled(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(en('web.shell.loading'), { exact: true })).toHaveCount(0, { timeout: 30_000 })
}

/**
 * Goes to a shell page and scans it once it has settled (loaded again if Chromium cut its modules short when a
 * runner's network came or went, support/load.ts).
 */
async function visit(report: AccessibilityReport, page: Page, path: string, screen: string, ready?: Locator): Promise<void> {
  await gotoReady(page, path, async () => {
    await settled(page)
    if (ready) await expect(ready.first()).toBeVisible({ timeout: 30_000 })
  })
  await report.scan(screen)
}

/** Reports `:has()` missing from `CSS.supports` before the app starts, as browsers.e2e.ts does. */
async function withoutHas(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS)
    CSS.supports = ((property: string, value?: string) => {
      const asked = value === undefined ? property : `${property}: ${value}`
      return asked === 'selector(:has(a))' ? false : value === undefined ? supports(property) : supports(property, value)
    }) as typeof CSS.supports
  })
}

/** The longest animation or transition (ms) of an element or pseudo-element inside the shell's frame. */
function longestShellMotion(page: Page): Promise<number> {
  return page.evaluate(() => {
    const ms = (list: string) => list.split(',').map(value => value.trim()).map(value => (value.endsWith('ms') ? parseFloat(value) : parseFloat(value) * 1000))
    let longest = 0
    for (const el of document.querySelectorAll('[data-shell-frame] *')) {
      for (const pseudo of [null, '::before', '::after']) {
        const style = getComputedStyle(el, pseudo)
        longest = Math.max(longest, ...ms(style.transitionDuration), ...(style.animationName === 'none' ? [] : ms(style.animationDuration)))
      }
    }
    return longest
  })
}

/** An organisation of `email`'s own, made through the platform (recorded, so the run's teardown deletes it too). */
async function orgOf(email: string, label: string): Promise<TestOrg> {
  const { request, user } = await signedInRequestContext(email)
  try {
    const hex = randomBytes(4).toString('hex')
    const { org } = await platformClient(request).call('orgs.create', { body: { name: `E2E a11y ${label} ${hex}`, slug: `e2e-a11y-${label}-${hex}` } })
    const made: TestOrg = { id: org.id, slug: org.slug, name: org.name, owner: { email: user.email, userId: user.id } }
    recordOrg(made)
    return made
  } finally {
    await request.dispose()
  }
}

/**
 * The organisation settings pages the person sees: the side list's entries from 768 px, the picker's options below
 * (a new organisation's plan has no single sign-on: its page reads the domains and providers, and the browser logs the
 * 402 the platform answers).
 */
async function settingsPageIds(page: Page, orgSlug: string): Promise<string[]> {
  await gotoReady(page, `/o/${orgSlug}/settings/general`, () => settled(page))
  const fromList = await page.locator('[data-settings-nav]').evaluateAll(items => items.map(item => item.getAttribute('data-settings-nav')!))
  const ids = fromList.length ? fromList : await page.locator('#settings-page-picker option').evaluateAll(options => options.map(o => (o as HTMLOptionElement).value))
  expect(ids.length).toBeGreaterThan(3)
  return [...new Set(ids)]
}

test.describe('signed out, and before an organisation', () => {
  test('sign-in, sign-up, an invitation, welcome, new organisation and the unsupported page', async ({ page }, testInfo) => {
    test.setTimeout(240_000)
    const report = new AccessibilityReport(page)
    await visit(report, page, '/sign-in', 'Sign-in', page.getByRole('button', { name: en('web.signIn.continue') }))
    await visit(report, page, '/sign-up', 'Sign-up', page.getByRole('button', { name: en('web.signUp.continue') }))

    // An invitation, opened signed out, then by the person it is for
    const org = await orgOf('owner@acme.test', 'invite')
    try {
      const { request } = await signedInRequestContext('owner@acme.test')
      const { acceptUrl } = await platformClient(request).call('orgs.invitations.create', { params: { orgId: org.id }, body: { email: 'member@acme.test', role: 'editor' } })
      await request.dispose()
      await page.goto(acceptUrl)
      await expect(page.getByText(en('web.invite.signInToAccept'))).toBeVisible()
      await report.scan('Invitation, signed out')
      await test.step('the invited person', async () => {
        await signInAs(page, 'member@acme.test', '/unsubscribe')
        await page.goto(acceptUrl)
        await expect(page.locator('[data-invitation] [data-first-run-name]')).toHaveText(org.name)
        await report.scan('Invitation')
      })
    } finally {
      await deleteOrg(org)
    }

    // Someone new: welcome, then the new organisation form
    await signInNew(page, `web12-a11y-${randomBytes(4).toString('hex')}@example.test`, '/welcome')
    await expect(page).toHaveURL(/\/welcome$/)
    await settled(page)
    await report.scan('Welcome')
    await visit(report, page, '/orgs/new', 'New organisation', page.getByRole('button', { name: en('web.orgs.create.submit') }))

    // The unsupported page, in a tab of its own (the stub stays on that tab only)
    const tab = await page.context().newPage()
    await withoutHas(tab)
    await tab.goto('/sign-in')
    await expect(tab.getByTestId('unsupported-browser')).toBeVisible()
    const unsupported = new AccessibilityReport(tab)
    await unsupported.scan('Unsupported browser')
    await tab.getByTestId('unsupported-browser').getByText(en('web.browser.unsupported.details'), { exact: true }).click()
    await unsupported.scan('Unsupported browser, details open')
    await tab.close()
    report.screens.push(...unsupported.screens)

    await report.check(testInfo)
  })
})

test.describe('the shell', () => {
  // A new person for each test, so the inbox starts empty (notifications.ts)
  test.use({ orgOwner: freshOwner('a11y') })
  test.skip(!localStack(), NEEDS_LOCAL_STACK)

  test('account tabs, the inbox empty and with items, the notification menu, Agents with no workspace, not found and unsubscribe', async ({ page, org, context }, testInfo) => {
    test.setTimeout(300_000)
    const report = new AccessibilityReport(page)

    await gotoReady(page, '/account/profile', () => settled(page))
    const tabs = await page.locator('[data-account-tab]').evaluateAll(items => items.map(item => item.getAttribute('data-account-tab')!))
    expect(tabs).toEqual(expect.arrayContaining(['profile', 'notifications', 'privacy']))
    for (const tab of tabs) {
      await visit(report, page, `/account/${tab}`, `Account: ${tab}`, page.locator(`[data-account-panel="${tab}"]`))
    }

    await visit(report, page, '/inbox', 'Inbox, empty')
    for (const label of ['First', 'Second', 'Third']) await devNotify(org, org.owner.email, 'git.token_expiring', { label })
    await visit(report, page, '/inbox', 'Inbox with items', page.locator('[data-inbox-item]'))

    await visit(report, page, `/o/${org.slug}/agents`, 'Agents, no workspace', page.getByRole('heading', { level: 2, name: en('cloud.agents.empty.title') }))
    const bell = page.locator('[data-notification-bell]').first()
    await expect(bell).toHaveAttribute('data-unread', '3')
    await bell.click()
    await expect(page.locator('[data-notification-menu]')).toBeVisible()
    // The open menu makes the rest of the page inert (a modal popover): scan the menu
    await report.scan('Notification menu', { include: '[data-notification-menu]' })
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-notification-menu]')).toHaveCount(0)

    await visit(report, page, '/no-such-page', 'Not found')

    // /unsubscribe from the email, signed out
    await devNotify(org, org.owner.email, 'quota.warning')
    const links = unsubscribeLinks(await waitForMail(org.owner.email, /80%/))
    await context.clearCookies()
    await page.goto(links.type)
    await expect(page.locator('[data-unsubscribe-question]')).toBeVisible()
    await report.scan('Unsubscribe')
    await page.getByRole('button', { name: en('web.notifications.unsubscribe.confirm'), exact: true }).click()
    await expect(page.locator('[data-unsubscribe-done]')).toBeVisible()
    await report.scan('Unsubscribe, done')

    await report.check(testInfo)
  })

  test('reduced motion stops the shell\'s transitions and the loader\'s spinner', async ({ page, browser, consoleGuard }) => {
    // The page asks for the parts of each organisation of the person; another test may just have deleted one of its own
    consoleGuard.allow(/\/api\/v1\/orgs\/[0-9a-f-]{36}\/flags$/)
    // The notification settings' switches move (`transition-colors`, `transition-transform`)
    await signInAs(page, 'owner@acme.test', '/account/notifications')
    await expect(page.locator('[data-account-panel="notifications"]')).toBeVisible({ timeout: 30_000 })
    expect(await longestShellMotion(page), 'the shell has transitions to stop').toBeGreaterThan(1)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    expect(await longestShellMotion(page), 'the longest animation or transition in the shell (ms)').toBeLessThan(1)

    // The loader stays in a tab that never runs the app (JavaScript off)
    for (const reducedMotion of ['no-preference', 'reduce'] as const) {
      const context = await browser.newContext({ javaScriptEnabled: false, baseURL: stack.web, reducedMotion })
      try {
        const tab = await context.newPage()
        await tab.goto('/sign-in')
        const spin = await tab.locator('#_loader svg').evaluate(svg => getComputedStyle(svg).animationName)
        expect(spin, `the spinner's animation with ${reducedMotion}`).toBe(reducedMotion === 'reduce' ? 'none' : '_spin')
      } finally {
        await context.close()
      }
    }
  })
})

test.describe('organisation settings', () => {
  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('every settings page, the Secrets dialogs and a workspace\'s Secrets tab', async ({ page, org, fakeGithub, consoleGuard }, testInfo) => {
    test.setTimeout(300_000)
    consoleGuard.allow(/status of 402/)
    const report = new AccessibilityReport(page)
    for (const id of await settingsPageIds(page, org.slug)) {
      // The usage chart is a lazy part (responsive.e2e.ts)
      await visit(report, page, `/o/${org.slug}/settings/${id}`, `Organisation settings: ${id}`, id === 'usage' ? page.locator('[data-usage-chart]') : undefined)
    }

    // Secrets: the add dialog with a message, then the replace dialog's question
    await asOwner(org, client => client.call('secrets.org.put', { params: { orgId: org.id, name: 'DEPLOY_TOKEN' }, body: { value: `e2e-secret-${randomBytes(12).toString('hex')}`, kind: 'env' } }))
    const row = page.locator('[data-settings-table="secrets"] [data-row-key="DEPLOY_TOKEN"]')
    await gotoReady(page, `/o/${org.slug}/settings/secrets`, () => expect(row).toBeVisible())
    await page.getByRole('button', { name: en('web.settings.secrets.add'), exact: true }).click()
    const add = page.locator('dialog[data-settings-dialog="add-secret"]')
    await add.getByLabel(en('web.settings.secrets.name'), { exact: true }).fill('1BAD')
    await add.getByLabel(en('web.settings.secrets.value'), { exact: true }).focus()
    await report.scan('Secrets: add, with a message')
    // One click on Cancel closes it, also at 390 px, where the empty value's message would move Cancel (SecretDialog)
    await add.getByRole('button', { name: en('cloud.common.cancel') }).click()
    await expect(add).toHaveCount(0)
    await row.getByRole('button', { name: en('web.settings.secrets.replaceOf', { name: 'DEPLOY_TOKEN' }) }).click()
    const replace = page.locator('dialog[data-settings-dialog="replace-secret"]')
    await replace.getByLabel(en('web.settings.secrets.value'), { exact: true }).fill(`e2e-secret-${randomBytes(12).toString('hex')}`)
    await replace.getByRole('button', { name: en('web.settings.secrets.save'), exact: true }).click()
    await expect(replace.locator('[data-secret-replace-confirm]')).toBeVisible()
    await report.scan('Secrets: replace, asking first')
    // the question offers Back and Replace value; Back returns to the form, whose Cancel closes the dialog
    await replace.getByRole('button', { name: en('web.settings.secrets.back'), exact: true }).click()
    await replace.getByRole('button', { name: en('cloud.common.cancel') }).click()

    // A workspace's Secrets tab (the workspace need not run)
    const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    const ws = await createSettledWorkspace(org, { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] })
    const wsRow = page.locator(`[data-settings-table="workspaces"] [data-row-key="${ws.id}"]`)
    await gotoReady(page, `/o/${org.slug}/settings/workspaces`, () => expect(wsRow).toBeVisible())
    await wsRow.getByRole('button', { name: en('web.settings.workspaces.secretsOf', { name: ws.name }) }).click()
    const tab = page.locator('dialog[data-settings-dialog="workspace-access"]')
    await expect(tab.getByRole('tab', { name: en('web.settings.workspaces.secrets') })).toHaveAttribute('aria-selected', 'true')
    await expect(tab.locator('[data-settings-table="secrets"]')).toBeVisible()
    await report.scan('Workspace: Secrets tab')

    await report.check(testInfo)
  })
})

/** A thread's request (its brief names its title). */
const threadOf = (body: unknown, title: string): boolean => askedBy(body) === 'thread' && allMessagesText(body).includes(title)
const report_ = (body: unknown, args: Record<string, unknown>) => ({ toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: args }] })

/** Settings on a computer: the sidebar's button opens the dialog, its side list opens each page. */
async function walkSettingsDialog(page: Page, report: AccessibilityReport): Promise<void> {
  await page.getByRole('button', { name: en('sidebar.settings'), exact: true }).first().click()
  const settings = page.getByRole('dialog', { name: en('sidebar.settings') })
  const nav = settings.getByRole('navigation').first()
  await expect(nav).toBeVisible()
  const names = (await nav.getByRole('button').allInnerTexts()).map(name => name.trim()).filter(Boolean)
  expect(names.length).toBeGreaterThan(3)
  for (const name of names) {
    await nav.getByRole('button', { name, exact: true }).click()
    if (name === en('settings.ai.title')) await openAdvanced(settings)
    await report.scan(`Settings: ${name}`)
  }
  await nav.getByText(en('settings.ai.title'), { exact: true }).click()
  await settings.getByTestId('add-connection').click()
  await expect(settings.getByTestId('connection-setup')).toBeVisible()
  await report.scan('Settings: AI, add a connection')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
}

/**
 * Settings on a phone, which has no sidebar: the app menu's Settings lists the pages (MobileAppMenu). Its
 * "Settings..." shows the list in the panel, scanned once; each page is then opened from the menu's own row.
 */
async function walkPhoneSettings(page: Page, report: AccessibilityReport): Promise<void> {
  const menuSettings = async () => {
    await page.getByRole('button', { name: en('menu.craftMenu'), exact: true }).first().click()
    await page.getByRole('button', { name: en('sidebar.settings'), exact: true }).last().click()
  }
  await menuSettings()
  await page.getByRole('button', { name: en('menu.settings'), exact: true }).click()
  const titles = page.locator('.settings-item [data-slot="entity-row-title"]')
  await expect(titles.first()).toBeVisible()
  const names = (await titles.allInnerTexts()).map(name => name.trim()).filter(Boolean)
  expect(names.length).toBeGreaterThan(3)
  await report.scan('Settings')
  const open = async (name: string) => {
    await menuSettings()
    await page.getByRole('button', { name, exact: true }).last().click()
    await expect(page.getByRole('button', { name: en('common.backToList') })).toBeVisible()
    // The closed menu is out of reach while its sheet slides away (MobileAppMenu): no taps, no focus
    const menuLayer = page.locator('[data-mobile-menu-layer]')
    await expect(menuLayer).toHaveCSS('pointer-events', 'none')
    await expect(menuLayer).toHaveJSProperty('inert', true)
  }
  for (const name of names) {
    await open(name)
    if (name === en('settings.ai.title')) await openAdvanced(page)
    await report.scan(`Settings: ${name}`)
  }
  await open(en('settings.ai.title'))
  await page.getByTestId('add-connection').click()
  await expect(page.getByTestId('connection-setup')).toBeVisible()
  await report.scan('Settings: AI, add a connection')
  await page.keyboard.press('Escape')
}

/** The AI page's advanced part, opened so its controls are scanned too. */
async function openAdvanced(scope: Page | Locator): Promise<void> {
  const advanced = scope.getByTestId('ai-settings-advanced')
  if (await advanced.isVisible() && await advanced.getAttribute('aria-expanded') !== 'true') await advanced.click()
}

test.describe('the Agents and a workspace', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  // The page leaves the app before its workspace's runner goes, so no read is cut off by the deletion
  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('New workspace, start-up, the workspace\'s screens, a creation in its own tab, the Agents home, delete and waking', async ({ page, context, org, fakeGithub, scriptedModel }, testInfo) => {
    test.setTimeout(900_000)
    const hex = randomBytes(3).toString('hex')
    const title = `Readme note ${hex}`
    const cue = `Add a readme note ${hex}`
    const chatCue = `Explain this project ${hex}`
    const model = await scriptedModel((body) => {
      if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
      if (askedBy(body) === 'coordinator') {
        if (!personSaid(body).includes(cue) || allMessagesText(body).includes(title)) return { content: 'NO_REPLY' }
        return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title, task: 'Add a note to README.md.' } }] }
      }
      if (threadOf(body, title)) {
        const role = lastMessageRole(body)
        if (role === 'user') return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command: `printf '\\n%s\\n' 'Note ${hex}' >> README.md` } }] }
        // The report's own result ends the turn. Its summary is in the call's arguments, which no message's text holds,
        // so the last call's name says whether the report was made (as activity.e2e.ts and inbox.e2e.ts read it)
        if (role === 'tool' && !lastToolCallName(body)?.endsWith('report_to_project')) return report_(body, { outcome: 'finished', summary: 'Added the note to README.md.', did: 'One line in README.md.' })
        return { content: 'Reported.' }
      }
      return allMessagesText(body).includes(chatCue) ? { content: 'This project prints hello world.' } : undefined
    }, { reply: 'OK.' })
    const report = new AccessibilityReport(page)

    // New workspace with the fake installation's repositories, then its start-up view
    const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    await page.goto(`/o/${org.slug}/agents/new`)
    const repo = page.getByRole('checkbox', { name: `${installed.account}/hello-world` })
    await repo.check()
    await expect(page.getByLabel(en('cloud.newWorkspace.name.label'))).toHaveValue('hello-world')
    await report.scan('New workspace')
    await page.getByRole('button', { name: en('cloud.newWorkspace.create') }).click()
    await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/w/[0-9a-f-]{36}$`))
    const workspaceId = new URL(page.url()).pathname.split('/').pop()!
    const route = await trustAndOpen(page, model)
    await startThreadsWithoutAsking(page, route)
    await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })
    await report.scan('Project page')

    // A new chat, then the model's reply
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    const composer = page.locator('[contenteditable="true"]').first()
    await expect(composer).toBeVisible({ timeout: 30_000 })
    await report.scan('New chat')
    await composer.click()
    await page.keyboard.type(chatCue)
    await page.keyboard.press('Enter')
    await expect(page.getByText('This project prints hello world.').first()).toBeVisible({ timeout: 60_000 })
    await report.scan('Chat with a reply')

    // The search and command palettes (each a modal dialog over the app)
    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByRole('listbox').first()).toBeVisible()
    await report.scan('Search palette')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await page.keyboard.press('ControlOrMeta+Shift+P')
    await expect(page.getByRole('listbox').first()).toBeVisible()
    await report.scan('Command palette')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('listbox')).toHaveCount(0)

    // The project chat starts a thread: its card, its pane, Review changes
    await page.goto(`/o/${org.slug}/agents/w/${workspaceId}?route=${encodeURIComponent(route)}`)
    const input = page.getByTestId('project-chat-input')
    await expect(input).toBeVisible({ timeout: 60_000 })
    await input.fill(cue)
    await input.press('Enter')
    const card = threadCard(page, title)
    await expect(card.locator('[data-thread-state]').first()).toHaveAttribute('data-thread-state', 'finished', { timeout: 120_000 })
    await report.scan('Project chat with a thread card')
    await card.getByTestId('thread-card-open').first().click()
    const pane = page.getByTestId('thread-pane')
    await expect(pane.getByRole('heading', { name: title })).toBeVisible()
    await report.scan('Thread pane')
    await pane.getByTestId('thread-pane-review').click()
    await expect(page.getByTestId('thread-review').locator('[data-review-file="README.md"]')).toBeVisible({ timeout: 30_000 })
    await report.scan('Review changes')
    // On a phone the way back to the chat stands above it
    if (testInfo.project.use.isMobile) await pane.getByRole('button', { name: en('threads.pane.backToChat') }).filter({ visible: true }).first().click()
    else await page.getByTestId('review-close').click()

    // Every Settings page the web shows, then an AI connection's form
    if (testInfo.project.use.isMobile) await walkPhoneSettings(page, report)
    else await walkSettingsDialog(page, report)

    // A creation in a tab of its own
    const creation = await page.evaluate(async () => {
      const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string | null>; createArtifact(ws: string, input: unknown): Promise<{ id: string }> } }).electronAPI
      const ws = (await api.getWindowWorkspace())!
      return (await api.createArtifact(ws, { type: 'doc', name: 'Accessibility plan', description: 'A WEB-12 test creation.', icon: 'doc', content: '# Accessibility plan\n\nEvery screen passes axe.\n' })).id
    })
    await page.evaluate((to) => {
      globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: to }, bubbles: true }))
    }, `artifacts/${creation}`)
    await expect(page.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', creation, { timeout: 30_000 })
    const opened = context.waitForEvent('page')
    // In a narrow panel (a phone) "Open in browser" is in the header's overflow menu (PanelHeaderOverflowMenu)
    const inline = page.getByTestId('artifact-open-in-browser').filter({ visible: true })
    if (await inline.count()) await inline.first().click()
    else {
      // The whole header row fits the phone: its ⋯ menu is on screen, not past the right edge
      const more = page.locator('[data-panel-header-overflow]').filter({ visible: true }).first()
      await expect(more).toBeInViewport({ ratio: 1 })
      await more.click()
      await page.getByRole('menuitem', { name: en('artifacts.browser.open') }).click()
    }
    const tab = await opened
    await expect(tab.getByTestId('artifact-browser-window')).toBeVisible({ timeout: 120_000 })
    await expect(tab.getByText('Every screen passes axe.').first()).toBeVisible({ timeout: 30_000 })
    const inTab = new AccessibilityReport(tab)
    await inTab.scan('Creation in its own tab')
    await tab.close()
    report.screens.push(...inTab.screens)

    // The Agents home with the workspace and its delete dialog, in a second tab. Stopping the workspace there shows
    // the waking overlay on the workspace page still open in the first tab (a stopped workspace opened afresh shows
    // the start-up screen instead, scanned above), as reconnect.e2e.ts stops it
    const home = await context.newPage()
    const onHome = new AccessibilityReport(home)
    await home.goto(`/o/${org.slug}/agents`)
    const wsRow = home.locator(`tr[data-workspace-id="${workspaceId}"]`)
    await expect(wsRow.locator('[data-state]').first()).toHaveText(en('cloud.workspace.state.running'), { timeout: 60_000 })
    await onHome.scan('Agents with a workspace')
    await wsRow.getByRole('button', { name: en('cloud.agents.action.delete') }).click()
    const dialog = home.getByRole('dialog', { name: en('cloud.workspace.delete.title') })
    await dialog.getByRole('textbox').fill('hello')
    await onHome.scan('Delete workspace')
    await dialog.getByRole('button', { name: en('cloud.common.cancel') }).click()
    await expect(dialog).toHaveCount(0)
    report.screens.push(...onHome.screens)
    await wsRow.getByRole('button', { name: en('cloud.agents.action.stop') }).click()
    const stopped = page.locator('[data-workspace-overlay="stopped"]')
    const start = stopped.getByRole('button', { name: en('cloud.agents.action.start') })
    await expect(start).toBeVisible({ timeout: 60_000 })
    await report.scan('The workspace was stopped')
    await home.close()
    await start.click()
    await expect(stopped).toHaveCount(0, { timeout: 180_000 })
    await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })

    await report.check(testInfo)
  })
})
