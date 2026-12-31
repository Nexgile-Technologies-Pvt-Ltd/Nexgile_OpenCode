/**
 * EVR-2 (#2396): Cowork on a phone, in the `mobile-chromium` and `mobile-webkit` projects only (the config).
 *
 * - Every address of Cowork at 360 and at 390 px: nothing reaches past the edge of the window, and everything that is
 *   pressed is at least 40 px high and wide. The addresses come from the app's own lists of pages, so that a page added
 *   later is opened too.
 * - The normal way with the thumb alone, at 390 px: a question answered with one of its three choices, a step refused and
 *   the next one allowed, a thread stopped, a report read, its changes with long lines looked at, and the pull request
 *   merged, after a first try that failed. On the way each screen is scanned for accessibility in light and dark.
 */
import type { Locator, Page } from '@playwright/test'
import { APP_VIEW_PREFIXES } from '@nexgile/shared/utils/app-link'
import { SETTINGS_PAGES } from '../../../packages/app-ui/src/shared/settings-registry.ts'
import { autoModeVerdict, isAutoModeReview, lastMessageRole, lastUserText, messageText, offeredToolName, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { onPhone } from './support/phone.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, gate, landingPush, personSaid, SHOW_BRANCH, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { steady } from './support/waits.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const WIDTHS = [360, 390] as const
const HEIGHT = 740
const LONG_NAME = 'A name of a chat that is a good deal longer than a phone is wide, with ümläuts 🚆'
const LONG_FILE = 'src/checkout/vouchers/apply-voucher-to-the-whole-basket-with-shipping-and-taxes.ts'
/** A table, code and an address that are each wider than a phone */
const REPORT = `Rounded the total once, at the end.

| File | Lines before | Lines after | Covered before | Covered after | Owner | Why it changed |
|---|---|---|---|---|---|---|
| \`${LONG_FILE}\` | 120 | 131 | 71 % | 88 % | checkout | rounds once |

\`\`\`ts
export const total = (items: readonly Item[], vouchers: readonly Voucher[]) => Math.round(items.reduce((sum, item) => sum + item.price * item.count, 0) - vouchers.reduce((sum, voucher) => sum + voucher.amount, 0))
\`\`\`

See https://example.test/a/very/long/address/that/has/no/place/to/break/and/goes/on/and/on/until/it/is/wider/than/a/phone?with=parameters&and=more for the rule.
`

/** What is on the page has stopped changing. */
const drawn = (page: Page) => steady(() => page.evaluate(() => `${document.body.innerText.length} ${document.querySelectorAll('*').length}`), 400, { timeout: 30_000, what: 'the page' })

/** Nothing too wide and nothing too small at each width; every finding of a run in one list. */
async function fits(page: Page, what: string, widths: readonly number[] = WIDTHS): Promise<void> {
  for (const width of widths) {
    await page.setViewportSize({ width, height: HEIGHT })
    await drawn(page)
    expect.soft(await onPhone(page), `${what} at ${width} px`).toEqual({ wide: [], small: [] })
  }
}

/** In light and in dark, as a person's phone asks for it. */
async function accessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expect(page.locator('html')).toHaveClass(colorScheme === 'dark' ? /dark/ : /^(?!.*\bdark\b)/)
    // The colours of code are too pale on every screen, not only on a phone: #2413
    await expectNoSeriousViolations(page, { allow: [{ rule: 'color-contrast', selector: '.shiki .line > span' }] })
  }
}

const inApp = (org: TestOrg, workspaceId: string, route: string) => `/o/${org.slug}/agents/w/${workspaceId}?route=${encodeURIComponent(route)}`

async function openRoute(page: Page, address: string): Promise<void> {
  await page.goto(address)
  await expect(page.locator('[data-workspace-app] [data-panel-role]').filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 })
}

const TASKS = { question: 'Set up payments', approval: 'Tidy the notes', long: 'Look at every page', fix: 'Fix the failing test' } as const

/** What each thread does, by the title that the coordinator gave it. */
function threadTurn(body: Parameters<typeof lastUserText>[0], looking: Promise<void>, refused: string[]): FakeTurn {
  const messages: { role?: string }[] = body.messages ?? []
  const said = messages.map(m => messageText(m)).join('\n'), role = lastMessageRole(body)
  const steps = messages.filter(m => m.role === 'tool').length
  const bash = (command: string): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command } }] })
  const report = (words: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', did: 'Did it.', ...words } }] })
  if (said.includes(`"${TASKS.question}"`)) {
    if (role !== 'user') return { content: 'Reported.' }
    if (lastUserText(body).includes('PayPal')) return report({ summary: 'Using PayPal.' })
    return report({ outcome: 'blocked', summary: 'Needs the payment provider.', waits_on: 'Which provider to use', question: { text: 'Which payment provider should the checkout use for customers in Europe and in the United States?', suggestions: ['Stripe, because the old shop has it', 'PayPal', 'Both, and the customer chooses at the end'] } })
  }
  if (said.includes(`"${TASKS.approval}"`)) {
    if (steps === 0) return bash('rm README.md && find . -name "*.a-very-long-pattern-that-does-not-break" -newer package.json -delete')
    if (steps === 1) { refused.push(messageText(messages.at(-1))); return bash('rm tsconfig.json && find . -name "*.old" -delete') }
    return steps === 2 ? report({ summary: 'Tidied.' }) : { content: 'Reported.' }
  }
  if (said.includes(`"${TASKS.long}"`)) return steps === 0 ? bash('ls -la') : { content: 'Looking…', holdUntil: looking }
  if (role === 'user' && lastUserText(body).includes('Merge pull request #')) return bash(`gh pr merge ${/Merge pull request #(\d+)/.exec(lastUserText(body))![1]} --merge`)
  if (steps === 0) return { toolCalls: [{ name: offeredToolName(body, /(^|_)write$/)!, arguments: { path: LONG_FILE, content: Array.from({ length: 60 }, (_, i) => `export const line${i} = 'a line of code that is a good deal longer than the screen of a phone is wide, number ${i}'`).join('\n') } }] }
  if (steps === 1) return bash(`git add -A && git commit -m "${TASKS.fix}" && ${SHOW_BRANCH}`)
  if (steps === 2) return bash(landingPush(body))
  return steps === 3 ? report({ summary: 'The voucher counts for the whole basket, and the branch is pushed.', did: REPORT }) : { content: steps === 4 ? REPORT : 'Merged.' }
}

test.describe('Cowork on a phone', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.use({ viewport: { width: 390, height: HEIGHT } })
  test.setTimeout(12 * 60_000)

  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('every address of Cowork fits a window of 360 and of 390 pixels, and a thumb hits what is pressed', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    // A new organisation's plan has no single sign-on: its page reads the domains, and the browser logs the 402
    consoleGuard.allow(/status of 402/)
    // One step takes the network away
    consoleGuard.allow(/ERR_INTERNET_DISCONNECTED|Failed to send message/)
    const working = gate()
    const model = await scriptedModel((body) => {
      const text = lastUserText(body), role = lastMessageRole(body)
      const ask = offeredToolName(body, /ask_followup_question$/), bash = offeredToolName(body, /(^|_)bash$/)
      if (text.includes('ASK_ME') && ask && role === 'user') return { toolCalls: [{ name: ask, arguments: { question: 'Which payment provider should the checkout use for customers in Europe?', follow_up: ['Stripe, because the old shop has it', 'PayPal', 'Both, and the customer chooses at the end'].map(choice => ({ text: choice, mode: null })), approval: null } }] }
      if (text.includes('RUN_IT') && bash && role === 'user') return { toolCalls: [{ name: bash, arguments: { command: 'rm README.md && find . -name "*.a-very-long-pattern-that-does-not-break" -newer package.json -delete' } }] }
      if (text.includes('GO_ON') && bash) return { content: 'Working on it…', holdUntil: working.promise } as FakeTurn
      return { content: REPORT }
    }, { reply: 'OK.' })
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
    const address = (to: string) => inApp(org, workspace.id, to)
    const chats = await page.evaluate(async (names) => {
      const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string>; createSession(ws: string, options: { name: string }): Promise<{ id: string }> } }).electronAPI
      const ws = await api.getWindowWorkspace()
      return Promise.all(names.map(async name => ({ name, id: (await api.createSession(ws, { name })).id })))
    }, ['Report', 'Question', 'Approval', 'Working', LONG_NAME])
    const chat = (name: string) => `allSessions/session/${chats.find(c => c.name === name)!.id}`

    await test.step('the chats: a report, a question, a step to allow, one at work, an empty one', async () => {
      for (const [name, words, there] of [
        ['Report', 'Write the report', page.getByText('Rounded the total once')],
        ['Question', 'ASK_ME', page.getByText(en('userQuestion.title'))],
        ['Approval', 'RUN_IT', page.getByRole('button', { name: en('chat.permissionYes'), exact: true })],
        ['Working', 'GO_ON', page.getByRole('button', { name: en('chat.stopResponse') })],
        [LONG_NAME, '', page.locator('[contenteditable="true"]')],
      ] as [string, string, Locator][]) {
        await openRoute(page, address(chat(name)))
        if (words) {
          await page.locator('[contenteditable="true"]').filter({ visible: true }).first().tap()
          await page.keyboard.type(words)
          await page.keyboard.press('Enter')
        }
        await expect(there.filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 })
        await fits(page, name)
      }
    })

    await test.step('the terminal and a file can be read, and say where they can be changed; the Browser panel fills the page', async () => {
      const menu = async (row: string) => {
        // Of the open chat: the list, which a phone shows for a moment first, has such a button in each row
        await page.locator('[data-panel-role=content]').getByRole('button', { name: /^Actions for/ }).filter({ visible: true }).tap()
        await page.getByRole('dialog').getByText(row, { exact: true }).tap()
      }
      await openRoute(page, address(chat('Report')))
      await menu(en('terminal.title'))
      const terminal = page.getByTestId('phone-terminal')
      await expect(terminal).toContainText(en('terminal.phoneNone'))
      await fits(page, 'the terminal')
      await terminal.getByRole('button', { name: en('terminal.closePane') }).tap()
      await expect(terminal).toHaveCount(0)

      await menu(en('browser.togglePane'))
      const panel = page.locator('[data-browser-panel]')
      await expect(panel).toBeVisible({ timeout: 30_000 })
      await fits(page, 'the Browser panel')
      expect((await panel.boundingBox())!.width).toBeGreaterThan(WIDTHS.at(-1)! - 40)

      await openRoute(page, address(chat('Report')))
      const folder = await page.evaluate(async () => (await (globalThis as unknown as { electronAPI: { getProjects(ws: string): Promise<{ config: { workingDirectory: string } }[]>; getWindowWorkspace(): Promise<string> } }).electronAPI.getProjects(await (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string> } }).electronAPI.getWindowWorkspace()))[0]!.config.workingDirectory)
      // What a click on a file of a settings page or of a thread's changes does: it opens in the editor, which a phone does not have
      await page.evaluate((path) => {
        const tab = { id: 'file', kind: 'file', path }
        window.dispatchEvent(new CustomEvent('nexgile:workbench-update', { detail: () => ({ open: true, activeGroupId: 'g', groups: [{ id: 'g', tabs: [tab], activeTabId: tab.id }] }) }))
      }, `${folder}/package.json`)
      await expect(page.getByText(en('workbench.phone'))).toBeVisible({ timeout: 30_000 })
      await expect(page.getByText('hello-world').filter({ visible: true }).last()).toBeVisible()
      await fits(page, 'a file')
    })

    await test.step('the menu at the top leads wherever the sidebar of a wide window does', async () => {
      const menu = page.getByRole('dialog', { name: en('menu.craftMenu') })
      const go = async (...rows: string[]) => {
        await page.getByRole('button', { name: en('menu.craftMenu') }).tap()
        for (const row of rows) await menu.getByRole('button', { name: row, exact: true }).last().tap()
        await expect(menu).toHaveCount(0)
      }
      await openRoute(page, address(chat('Report')))
      await page.getByRole('button', { name: en('menu.craftMenu') }).tap()
      await expect(menu).toBeFocused()
      await fits(page, 'the menu')
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
      await expect(page.getByRole('button', { name: en('menu.craftMenu') })).toBeFocused()

      for (const [rows, to] of [
        [[en('sidebar.projects')], 'projects'],
        [[en('sidebar.artifacts')], 'artifacts'],
        [[en('sidebar.customize'), en('sidebar.skills')], 'skills'],
        [[en('sidebar.customize'), en('sidebar.automations')], 'automations'],
        [[en('sidebar.more'), en('kanban.board')], 'board'],
        [[en('sidebar.allSessions')], 'allSessions'],
      ] as const) {
        await go(...rows)
        await expect(page).toHaveURL(url => url.searchParams.get('route') === to)
      }
      // The list itself, not its first chat; from there the search finds one by its name
      await expect(page.getByText(LONG_NAME).filter({ visible: true }).first()).toBeVisible()
      await go(en('sidebar.search'))
      await page.keyboard.type('ümläuts')
      await expect(page.getByRole('option', { name: /ümläuts/ }).first()).toBeVisible()
      await fits(page, 'the search')
      await page.getByRole('option', { name: /ümläuts/ }).first().tap()
      await expect(page).toHaveURL(url => url.searchParams.get('route') === chat(LONG_NAME))
    })

    await test.step('the line is gone while a message is sent: it says so, and the words are back where they can be read', async () => {
      await openRoute(page, address(chat(LONG_NAME)))
      const box = page.locator('[data-composer-content] [contenteditable="true"]').filter({ visible: true }).first()
      await box.tap()
      await page.keyboard.type('Sent from the train')
      await page.context().setOffline(true)
      await page.getByRole('button', { name: en('shortcuts.sendMessage'), exact: true }).filter({ visible: true }).tap()
      await expect(page.getByText(en('chat.messageNotSent_one'))).toBeVisible({ timeout: 30_000 })
      await expect(box).toHaveText('Sent from the train')
      await expect(box).toBeInViewport({ ratio: 0.95 })
      await page.context().setOffline(false)
    })

    await test.step('every page of the app', async () => {
      const lists = APP_VIEW_PREFIXES.filter(prefix => !['state', 'label', 'view', 'settings'].includes(prefix))
      expect(lists.length).toBeGreaterThan(10)
      for (const to of [route, ...lists, 'settings', ...SETTINGS_PAGES.map(p => `settings/${p.id}`)]) {
        await openRoute(page, address(to))
        await fits(page, to)
      }
    })

    await test.step('every page of the web app around it', async () => {
      await page.goto(`/o/${org.slug}/settings/general`)
      const picker = page.getByRole('navigation', { name: en('web.settings.navLabel') }).getByRole('combobox')
      await expect(picker).toBeVisible({ timeout: 30_000 })
      const settings = (await picker.locator('option').evaluateAll(options => options.map(o => (o as HTMLOptionElement).value))).filter(Boolean)
      expect(settings.length).toBeGreaterThan(8)
      const around = [`/o/${org.slug}/home`, `/o/${org.slug}/agents`, `/o/${org.slug}/agents/new`, '/inbox', ...['profile', 'notifications', 'api-tokens', 'privacy'].map(p => `/account/${p}`), ...settings.map(id => `/o/${org.slug}/settings/${id}`)]
      for (const to of around) {
        await page.goto(to)
        await expect(page.getByRole('heading').filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 })
        await fits(page, to)
      }
    })

    await test.step('a chat without a workspace: what it is about, how it works and its model are chosen in a sheet from below', async () => {
      await page.goto(`/o/${org.slug}/agents/open`)
      const chatPage = page.locator('[data-direct-chat]')
      await expect(chatPage).toBeVisible({ timeout: 30_000 })
      await fits(page, 'agents/open')
      for (const [button, sheet] of [
        [chatPage.getByRole('button', { name: en('cloud.cowork.direct.settings'), exact: true }), 'cloud.cowork.direct.repository'],
        [chatPage.getByRole('button', { name: en('cloud.cowork.direct.more'), exact: true }), 'cloud.cowork.direct.more'],
      ] as const) {
        await button.tap()
        const dialog = chatPage.getByRole('dialog', { name: en(sheet) })
        await expect(dialog).toBeInViewport({ ratio: 1 })
        await fits(page, sheet)
        await dialog.getByRole('button', { name: en('common.close') }).tap()
        await expect(dialog).toHaveCount(0)
      }
    })
    working.open()
  })

  test('a thread is answered, allowed, stopped, read and merged with the thumb alone', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    const looking = gate()
    const refused: string[] = []
    const model = await scriptedModel((body) => {
      if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
      const who = askedBy(body)
      if (who === 'coordinator') {
        const said = personSaid(body), title = Object.values(TASKS).find(t => said.includes(t))
        return title ? { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title, task: `${title}.` } }] } : { content: 'NO_REPLY' }
      }
      return who === 'thread' ? threadTurn(body, looking.promise, refused) : { content: 'OK.' }
    }, { reply: 'OK.' })
    const { route, workspace, installed } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
    const repo = installed.repositories[0]!.fullName
    await startThreadsWithoutAsking(page, route)

    // The first press of Merge it does not get through; everything else does
    let mergesToFail = 1
    await page.routeWebSocket(/\/workspaces\/[^/]+\/rpc/, (socket) => {
      const runner = socket.connectToServer()
      socket.onMessage((data) => {
        const { id, type, channel, args } = JSON.parse(String(data)) as { id: string; type: string; channel?: string; args?: unknown[] }
        if (type === 'request' && channel === 'threads:prAction' && args?.at(-1) === 'merge_it' && mergesToFail-- > 0) socket.send(JSON.stringify({ id, type: 'response', channel, error: { code: 'HANDLER_ERROR', message: 'The line was gone' } }))
        else runner.send(data)
      })
    })
    await openRoute(page, inApp(org, workspace.id, route))
    // A narrow window with a keyboard, or one at zoom 400 %: Tab leads into the page although nothing has the focus yet
    await expect(page.getByTestId('project-chat-input')).toBeVisible()
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false)
    const say = async (words: string) => {
      const input = page.getByTestId('project-chat-input')
      await input.tap()
      await input.fill(words)
      await page.getByTestId('project-chat-send').tap()
      await expect(cardState(page, words)).toBeVisible({ timeout: 60_000 })
    }

    await test.step('a question with three choices', async () => {
      await say(TASKS.question)
      const question = threadCard(page, TASKS.question).getByTestId('thread-question')
      await expect(question.getByTestId('thread-question-suggestion')).toHaveCount(3, { timeout: 60_000 })
      await question.scrollIntoViewIfNeeded()
      await fits(page, 'a question')
      await accessible(page)
      await question.getByTestId('thread-question-suggestion').filter({ hasText: 'PayPal' }).tap()
      await expect(question.getByTestId('thread-question-answer')).toHaveValue('PayPal')
      await question.getByTestId('thread-question-send').tap()
      await expect(cardState(page, TASKS.question)).toHaveAttribute('data-thread-state', 'finished', { timeout: 60_000 })
      await expect(page.getByText('Using PayPal.').filter({ visible: true }).first()).toBeVisible()
    })

    await test.step('a step refused, and the next one allowed', async () => {
      await say(TASKS.approval)
      const ask = threadCard(page, TASKS.approval).getByTestId('thread-ask')
      await expect(ask).toContainText('rm README.md', { timeout: 60_000 })
      await ask.scrollIntoViewIfNeeded()
      await fits(page, 'a step to allow')
      await accessible(page)
      await ask.getByTestId('thread-ask-deny').tap()
      await expect(ask).toContainText('rm tsconfig.json', { timeout: 60_000 })
      expect(refused).toHaveLength(1)
      await ask.getByTestId('thread-ask-approve').tap()
      await expect(cardState(page, TASKS.approval)).toHaveAttribute('data-thread-state', 'finished', { timeout: 60_000 })
      expect(refused).toHaveLength(1)
    })

    await test.step('a thread stopped', async () => {
      await say(TASKS.long)
      const stop = threadCard(page, TASKS.long).getByTestId('thread-stop')
      await expect(threadCard(page, TASKS.long).locator('[data-thread-state="working"]').first()).toBeVisible({ timeout: 60_000 })
      await stop.tap()
      await expect(cardState(page, TASKS.long)).toHaveAttribute('data-thread-state', 'stopped', { timeout: 30_000 })
      looking.open()
    })

    await test.step('its report and its changes, with lines longer than the phone is wide', async () => {
      await say(TASKS.fix)
      const card = threadCard(page, TASKS.fix)
      await expect(cardState(page, TASKS.fix)).toHaveAttribute('data-thread-state', 'finished', { timeout: 120_000 })
      await card.locator('[data-pr-action="create_pr"]').tap()
      await expect(page.locator('[data-chat-kind="pr-card"]').first()).toHaveAttribute('data-pr-state', 'open', { timeout: 60_000 })
      await card.getByTestId('thread-card-open').tap()
      const pane = page.getByTestId('thread-pane')
      await expect(pane.getByText('Rounded the total once').first()).toBeVisible({ timeout: 30_000 })
      await fits(page, 'a thread')
      await accessible(page)
      await pane.getByTestId('thread-pane-review').tap()
      await expect(pane.getByTestId('review-sum')).toBeVisible({ timeout: 30_000 })
      await expect(pane.locator('[data-line-kind="added"]').first()).toBeVisible()
      await fits(page, 'Review changes')
      await accessible(page)
      // One hand: what is decided stands in the lower half of the window
      for (const id of ['[data-pr-action="merge_it"]', '[data-testid="review-ask-for-change"]']) expect((await pane.getByTestId('review-decision').locator(id).boundingBox())!.y).toBeGreaterThan(HEIGHT / 2)
    })

    await test.step('back to the thread, and Merge it: said when it failed, and done the second time', async () => {
      const pane = page.getByTestId('thread-pane'), merge = pane.getByTestId('review-decision').locator('[data-pr-action="merge_it"]')
      await pane.getByTestId('review-ask-for-change').tap()
      await expect(pane.getByTestId('review-decision')).toBeHidden()
      await pane.getByTestId('thread-pane-review').tap()
      await merge.tap()
      await expect(page.getByText(en('threads.pr.actionFailed'))).toBeVisible()
      await expect(merge).toBeEnabled()
      expect((await fakeGithub.pullRequests(repo)).map(pr => pr.state)).toEqual(['open'])
      await merge.tap()
      await expect.poll(async () => (await fakeGithub.pullRequests(repo)).map(pr => pr.state), { timeout: 60_000 }).toEqual(['closed'])
      await expect(pane.getByTestId('review-decision')).toContainText(en('threads.pr.state.merged'), { timeout: 60_000 })
      await expect(merge).toBeHidden()
    })
  })
})
