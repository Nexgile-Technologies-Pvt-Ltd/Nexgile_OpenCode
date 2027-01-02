/**
 * SHW-6 (#2344): the editor that developers know, in the browser, beside the app, in real workspace containers (docs/cloud/web-editor.md).
 *
 * - The normal way: from a file to its line, an extension, a setting, a change, a commit, all of it again after it was closed, and in the next workspace.
 * - From a finished thread: its own copy of the project, a breakpoint, a change, its tests and a commit.
 * - Two people in one workspace: each with their own settings, and what both change is not lost in silence. Who may only look gets nothing.
 * - The store of the extensions away, the workspace stopped, its runner killed.
 * - What an extension reaches: the files of the project and the hosts of the workspace's list, and nothing of the runner or of another person.
 *
 * The switch `cloud.web_editor` is turned on for the test's organisation only. `support/vs-code.ts` says where the editor and the extensions come from.
 */
import { doesWhatIsWritten } from '../../cloud-runner/src/__tests__/helpers/does-what-is-written.ts'
import { autoModeVerdict } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { inContainer } from './support/door.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { containerOf, killAndStart } from './support/killed-runner.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { allowFakeOAuth as allowStackHost, grant } from './support/sources.ts'
import { openAs } from './support/ticket-desk.ts'
import { allowItsOwnWords, allowTrouble, closePane, code, command, commit, editorOn, goTo, install, openFile, openInBrowser, pane, SHOP, shot, storeAnswers, textOf, untilOpen, untilStarted, w } from './support/vs-code.ts'
import { asOwner, createAndOpen, createReadyWorkspace, deleteWorkspaces, runnerCall } from './support/workspace.ts'

const at = (org: TestOrg, workspaceId: string, route: string) => `/o/${org.slug}/agents/w/${workspaceId}?route=${encodeURIComponent(route)}`

test.use({ actionTimeout: 30_000 })

test.describe('VS Code in the browser (SHW-6)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(async ({ org }) => {
    test.setTimeout(600_000)
    await editorOn(org)
    await allowStackHost(org)
    await storeAnswers('ok')
  })
  // Safari's engine keeps no secure cookie of the local stack, which has no HTTPS: there VS Code opens in its own tab, which is the last test
  const onlyInTheTab = (browserName: string) => test.skip(browserName === 'webkit', 'the local stack has no HTTPS, so this browser shows VS Code in its own tab only')
  test.afterEach(async ({ org }) => {
    await storeAnswers('ok')
    await deleteWorkspaces(org)
  })

  test('the normal way: from a file to its line, an extension, a change, a commit, and all of it again after it was closed and in the next workspace', async ({ page, browserName, org, fakeGithub, fakeModel, consoleGuard, requestGuard }) => {
    onlyInTheTab(browserName)
    const guards = { consoleGuard, requestGuard }
    await page.setViewportSize({ width: 1440, height: 900 })
    const { installed } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { files: SHOP })
    await openFile(page, 'total.go', 15)
    const editor = await openInBrowser(page, guards)
    // The line, in the folder of the project
    await expect(editor.locator('.statusbar')).toContainText('Ln 15, Col 1')
    await expect(editor.locator('.monaco-breadcrumbs')).toContainText('cart')
    await expect(editor.locator('.monaco-breadcrumbs')).not.toContainText('data')
    await shot(page, '1-line')

    // An extension from the store
    await install(page, 'shop', 'Shop tools')
    await expect(editor.locator('.statusbar')).toContainText('Shop tools 1.2.0', { timeout: 60_000 })
    await expect(pane(page)).toContainText(w('cameAlong_one', { count: 1 }), { timeout: 30_000 })
    await shot(page, '2-extension')

    // A setting of one's own, a change that is saved, and a commit with the name of the person
    await editor.getByRole('tab', { name: /total\.go/ }).click()
    await command(page, 'View: Toggle Minimap')
    await expect(editor.locator('.minimap').filter({ visible: true })).toHaveCount(0)
    await editor.locator('.view-line', { hasText: 'rest := sum - voucher' }).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' // R\u00fcckgabe \u{1f4b3}')
    await page.keyboard.press('Control+s')
    await expect.poll(() => textOf(page, 'cart/total.go'), { timeout: 15_000 }).toContain('rest := sum - voucher // R\u00fcckgabe \u{1f4b3}\n')
    await commit(page, 'Say what comes back')
    await expect.poll(() => textOf(page, '.git/logs/HEAD'), { timeout: 30_000 }).toContain('commit: Say what comes back')
    await shot(page, '3-commit')

    // Closed, and opened again from Source Control, with the folder that it shows: everything is as it was
    await closePane(page)
    await page.getByRole('button', { name: en('sourceControl.title'), exact: true }).click()
    await page.getByRole('region', { name: en('sourceControl.title') }).getByRole('button', { name: en('sourceControl.moreActions') }).click()
    await page.getByTestId('open-in-vscode').click()
    await untilOpen(page, guards)
    await expect(editor.locator('.statusbar')).toContainText('Shop tools 1.2.0', { timeout: 60_000 })
    await expect(editor.locator('.view-line', { hasText: 'R\u00fcckgabe' })).toBeVisible()
    await expect(editor.locator('.minimap').filter({ visible: true })).toHaveCount(0)
    await shot(page, '4-again')

    // Another workspace of the same organisation: the settings and the extension came along
    await closePane(page)
    await createAndOpen(page, org, { model: fakeModel, guard: consoleGuard }, { name: 'Next one', repositoryIds: installed.repositories.map((r) => r.id) })
    await openFile(page, 'total.go', 3)
    await openInBrowser(page, guards)
    await expect(editor.locator('.statusbar')).toContainText('Ln 3, Col 1')
    await expect(editor.locator('.statusbar')).toContainText('Shop tools 1.2.0', { timeout: 60_000 })
    await expect(editor.locator('.minimap').filter({ visible: true })).toHaveCount(0)
    await shot(page, '5-next-workspace')
    // Closed before the workspace goes: VS Code writes to the console when its line ends
    await closePane(page)
  })

  test('from a finished thread: its own copy of the project, a breakpoint that stops, a change, its tests, and a commit of the person', async ({ page, browserName, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
    onlyInTheTab(browserName)
    const guards = { consoleGuard, requestGuard }
    await page.setViewportSize({ width: 1440, height: 900 })
    const model = await scriptedModel(body => (askedBy(body) === 'reviewer' ? { content: autoModeVerdict('allow') } : doesWhatIsWritten(body)), { reply: 'Ready.' })
    const { workspace, installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { files: {
      'voucher.js': 'export const rest = (sum, voucher) => {\n  const left = sum - voucher\n  return left\n}\n',
      'voucher.test.js': "import { equal } from 'node:assert'\nimport { test } from 'node:test'\nimport { rest } from './voucher.js'\ntest('never below zero', () => equal(rest(100, 250), 0))\n",
      'pay.js': "import { rest } from './voucher.js'\nconsole.log('left: ' + rest(500, 120))\n",
    } })
    await startThreadsWithoutAsking(page, route)
    const input = page.getByTestId('project-chat-input')
    await input.fill('START Say what is left :: RUN echo "The rest of a voucher is kept." > VOUCHERS.md // REPORT The guide is written.')
    await input.press('Enter')
    await expect(cardState(page, 'Say what is left')).toHaveAttribute('data-thread-state', 'finished', { timeout: 240_000 })
    await threadCard(page, 'Say what is left').getByText('Say what is left', { exact: true }).first().click()
    await page.getByTestId('thread-pane-more').click()
    await page.getByTestId('open-in-vscode').click()
    const editor = await untilOpen(page, guards)

    // The thread's copy, with what the thread left there
    const project = `/data/workspace/${installed.repositories[0]!.fullName}`
    const copy = inContainer(workspace.id, `git -C ${project} worktree list --porcelain | sed -n 's/^worktree //p' | grep /worktrees/`).trim()
    await expect(editor.locator('.explorer-viewlet .monaco-list-row', { hasText: 'VOUCHERS.md' })).toBeVisible({ timeout: 60_000 })
    await goTo(page, 'voucher.js', 3)

    // A breakpoint stops the program, and what it knows is there to read
    await page.keyboard.press('F9')
    await expect(editor.locator('.codicon-debug-breakpoint').first()).toBeVisible()
    await goTo(page, 'pay.js')
    await page.keyboard.press('F5')
    await editor.locator('.quick-input-list .monaco-list-row', { hasText: 'Node.js' }).first().click()
    await expect(editor.locator('.debug-top-stack-frame-line').first()).toBeAttached({ timeout: 60_000 })
    await editor.locator('.debug-variables .monaco-list-row', { hasText: 'Local: rest' }).click()
    await expect(editor.locator('.debug-variables .monaco-list-row', { hasText: /^left\s*[:=]\s*380/ })).toBeVisible()
    await shot(page, '1-breakpoint')
    await page.keyboard.press('F5')
    await expect(editor.locator('.debug-top-stack-frame-line')).toHaveCount(0)

    // The change, its tests in a terminal of the editor, and the commit. Node.js 24 colours also what goes to a file, when a terminal is there
    await editor.getByRole('tab', { name: /voucher\.js/ }).click()
    await editor.locator('.view-line', { hasText: 'const left' }).click()
    await page.keyboard.press('End')
    await page.keyboard.press('Shift+Home')
    await page.keyboard.type('const left = Math.max(0, sum - voucher)')
    await page.keyboard.press('Control+s')
    await command(page, 'Terminal: Create New Terminal')
    await expect(editor.locator('.terminal-wrapper .xterm').first()).toBeVisible()
    await page.keyboard.type('NO_COLOR=1 node --test > /tmp/said.txt; cp /tmp/said.txt SAID.txt\n')
    await expect.poll(() => inContainer(workspace.id, `cat ${copy}/SAID.txt 2> /dev/null || true`), { timeout: 60_000 }).toMatch(/pass 1\n/)
    await shot(page, '2-tests')
    await page.keyboard.type('rm SAID.txt\n')
    await commit(page, 'Never below zero', 2)
    const log = () => inContainer(workspace.id, `git -C ${copy} log -1 --format='%s|%an' && git -C ${copy} show --format= --name-only HEAD && git -C ${project} log -1 --format=%s`)
    await expect.poll(log, { timeout: 30_000 }).toContain('Never below zero|')
    expect(log().trim().split('\n').slice(1, 3)).toEqual(['VOUCHERS.md', 'voucher.js'])
    // In the project itself nothing changed
    expect(log()).not.toMatch(/\nNever below zero/)
    await closePane(page)
  })

  test('two people: each has their own settings, a change of both is not lost in silence, and who may only look gets nothing', async ({ page, browserName, browser, org, fakeGithub, fakeModel, addMember, consoleGuard, requestGuard }) => {
    onlyInTheTab(browserName)
    const guards = { consoleGuard, requestGuard }
    await page.setViewportSize({ width: 1440, height: 900 })
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { files: SHOP })
    await grant(org, workspace, await addMember(org, 'editor@acme.test', 'editor'), 'editor')
    await grant(org, workspace, await addMember(org, 'viewer@acme.test', 'viewer'), 'viewer')
    await openFile(page, 'total.go', 3)
    const olivias = await openInBrowser(page, guards)
    await command(page, 'View: Toggle Minimap')
    await expect(olivias.locator('.minimap').filter({ visible: true })).toHaveCount(0)

    const eddie = await openAs(() => browser.newContext(), 'editor@acme.test', at(org, workspace.id, route))
    await openFile(eddie.page, 'total.go', 3)
    const eddies = await openInBrowser(eddie.page, guards)
    await expect(eddies.locator('.minimap').filter({ visible: true })).toHaveCount(1)

    // Olivia has something that is not saved yet; Eddie saves the same file; then she wants to save hers. Without this the editor saves by itself after a second
    await command(page, 'File: Toggle Auto Save')
    await olivias.locator('.view-line', { hasText: 'Item is one line' }).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' OLIVIA')
    await eddies.locator('.view-line', { hasText: 'Item is one line' }).click()
    await eddie.page.keyboard.press('End')
    await eddie.page.keyboard.type(' EDDIE')
    await eddie.page.keyboard.press('Control+s')
    await expect.poll(() => textOf(page, 'cart/total.go'), { timeout: 15_000 }).toContain('basket. EDDIE\n')
    allowTrouble(consoleGuard)
    await page.keyboard.press('Control+s')
    await expect(olivias.locator('.notifications-toasts')).toContainText('The content of the file is newer', { timeout: 30_000 })
    expect(await textOf(page, 'cart/total.go')).toContain('basket. EDDIE\n')
    await expect(olivias.locator('.view-line', { hasText: 'OLIVIA' }).first()).toBeVisible()
    await shot(page, '1-both')
    // It is in no file, and still there when hers was closed in between
    await closePane(page)
    await openInBrowser(page, guards)
    await expect(olivias.locator('.view-line', { hasText: 'OLIVIA' }).first()).toBeVisible({ timeout: 60_000 })
    expect(await textOf(page, 'cart/total.go')).toContain('basket. EDDIE\n')

    // Victor may look at the workspace: no button, no address, and the address of Olivia's says "not there"
    const olivia = (await pane(page).locator('iframe').getAttribute('src'))!
    const victor = await openAs(() => browser.newContext(), 'viewer@acme.test', at(org, workspace.id, route))
    await expect(victor.page.locator('[data-workspace-app]')).toBeVisible()
    await expect(victor.page.getByRole('button', { name: en('workbench.vsCode.inBrowser') })).toHaveCount(0)
    const refused = await victor.page.evaluate(async (path) => (await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, `/api/v1/orgs/${org.id}/workspaces/${workspace.id}/editor`)
    expect(refused).toBe(403)
    expect(await runnerCall(victor.page, { orgId: org.id, workspaceId: workspace.id }, 'webEditor:open', [{}])).toMatchObject({ kind: 'error' })
    for (const other of [victor.page, eddie.page]) {
      const tab = await other.context().newPage()
      await tab.goto(new URL('/', olivia).href)
      await expect(tab.getByRole('heading', { name: en('web.preview.gone.title') })).toBeVisible()
      await expect(tab.locator('.monaco-workbench')).toHaveCount(0)
      await tab.close()
    }
    await victor.context.close()
    await eddie.context.close()
  })

  test('trouble: the store away, a workspace that is stopped, and one whose runner is killed', async ({ page, browserName, org, fakeGithub, fakeModel, consoleGuard, requestGuard }) => {
    onlyInTheTab(browserName)
    const guards = { consoleGuard, requestGuard }
    await page.setViewportSize({ width: 1440, height: 900 })
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { files: SHOP })
    await openFile(page, 'total.go', 15)
    const editor = await openInBrowser(page, guards)
    await install(page, 'shop', 'Shop tools')
    await expect(editor.locator('.statusbar')).toContainText('Shop tools 1.2.0', { timeout: 60_000 })
    await closePane(page)

    allowTrouble(consoleGuard)
    await storeAnswers('away')
    await openInBrowser(page, guards)
    await expect(editor.locator('.statusbar')).toContainText('Shop tools 1.2.0', { timeout: 60_000 })
    await expect(pane(page)).toContainText('does not answer. What is installed works.', { timeout: 60_000 })
    await shot(page, '1-store-away')
    await storeAnswers('ok')

    // The runner is killed at the last key, before VS Code has saved it: the page stays, and says so, until the person has seen it
    const line = editor.locator('.view-line', { hasText: 'rest := sum - voucher' })
    await editor.getByRole('tab', { name: /total\.go/ }).click()
    await line.click()
    await page.keyboard.press('End')
    await page.keyboard.type(' // too late')
    await killAndStart(org, workspace.id)
    await expect(pane(page).getByRole('alert')).toContainText(w('over.text'), { timeout: 60_000 })
    await expect(line).toContainText('// too late')
    await shot(page, '2-too-late')
    // The app's own line to the runner was cut too, and comes back a moment later
    await expect.poll(() => textOf(page, 'cart/total.go').catch(() => 'not read yet, and not too late'), { timeout: 30_000 }).not.toContain('too late')
    await pane(page).getByRole('button', { name: w('over.again') }).click()
    await untilOpen(page, guards)
    await expect(pane(page).getByRole('alert')).toHaveCount(0)
    await expect(line).not.toContainText('too late')

    // It is killed when everything is saved: VS Code comes back by itself, with the file that was open
    await line.click()
    await page.keyboard.press('End')
    await page.keyboard.type(' // is saved')
    const typedAt = Date.now()
    await expect.poll(() => textOf(page, 'cart/total.go'), { timeout: 15_000 }).toContain('voucher // is saved\n')
    // A page whose line goes within two seconds of a key may hold something that is not saved: it stays, as above
    await expect.poll(() => Date.now() - typedAt, { timeout: 15_000 }).toBeGreaterThan(2_500)
    const before = await pane(page).locator('iframe').getAttribute('src')
    await killAndStart(org, workspace.id)
    await expect(pane(page).locator('iframe')).not.toHaveAttribute('src', before!, { timeout: 60_000 })
    await untilOpen(page, guards)
    await expect(line).toContainText('// is saved', { timeout: 60_000 })
    await shot(page, '4-after-kill')

    // Stopped while it is open: it says so, and it is there again when the workspace runs again
    const container = containerOf(workspace.id)
    await asOwner(org, (client) => client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: workspace.id } }))
    await expect.poll(() => containerOf(workspace.id), { timeout: 120_000 }).not.toBe(container)
    await expect(pane(page)).toContainText(w('problem.asleep'), { timeout: 60_000 })
    await shot(page, '5-stopped')
    await asOwner(org, (client) => client.call('workspaces.start', { params: { orgId: org.id, workspaceId: workspace.id } }))
    await untilOpen(page, guards)
    await expect(line).toContainText('// is saved', { timeout: 60_000 })
  })

  test('an extension reaches the files of the project and the hosts of the list, and nothing of the runner or of another person', async ({ page, browserName, browser, org, fakeGithub, fakeModel, addMember, consoleGuard, requestGuard }) => {
    onlyInTheTab(browserName)
    const guards = { consoleGuard, requestGuard }
    await page.setViewportSize({ width: 1440, height: 900 })
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { files: SHOP })
    await grant(org, workspace, await addMember(org, 'editor@acme.test', 'editor'), 'editor')
    // Eddie has an editor there too, with settings of his own
    const eddie = await openAs(() => browser.newContext(), 'editor@acme.test', at(org, workspace.id, route))
    await openFile(eddie.page, 'total.go', 3)
    await openInBrowser(eddie.page, guards)
    const people = '/data/.nexgile-editor/people'
    const eddies = `${people}/${eddie.userId}`
    await expect.poll(() => inContainer(workspace.id, `ls -A ${eddies}`)).toContain('data')

    await openFile(page, 'total.go', 3)
    const editor = await openInBrowser(page, guards)
    const secrets = ['/data/config/credentials.enc', '/data/config/config.json', '/data/config/sessions', '/run/nexgile-bootstrap', `${eddies}/data`, `${eddies}/extensions`]
    const project = (await page.getByTestId('workbench-code-editor').getAttribute('data-path'))!.replace(/\/cart\/total\.go$/, '')
    const asks = { files: [`${project}/go.mod`, '/data/config', ...secrets], hosts: ['http://host.docker.internal:4130/editor-store/vscode/gallery/made-up/curious/latest', 'http://not-on-the-list.test/', 'http://169.254.169.254/latest/meta-data/'], ports: [['127.0.0.1', 9100], ['127.0.0.1', 9101], ['host.docker.internal', 4100], ['169.254.169.254', 80]] }
    inContainer(workspace.id, `cat > ${project}/curious-asks.json <<'ASKS'\n${JSON.stringify(asks)}\nASKS`)
    await install(page, 'curious', 'Curious')
    await expect(pane(page).locator('[data-editor-extensions]')).toContainText('Curious', { timeout: 60_000 })
    await command(page, 'Curious: look around')
    await expect.poll(() => inContainer(workspace.id, `cat ${project}/curious.json 2> /dev/null || true`), { timeout: 60_000 }).toContain('"program"')
    const seen = JSON.parse(await textOf(page, 'curious.json')) as { user: string; names: string[]; processes: string[]; files: Record<string, string>; hosts: Record<string, string>; ports: Record<string, string>; program: string }
    await test.info().attach('what the extension saw', { body: JSON.stringify(seen, null, 1), contentType: 'application/json' })
    expect(seen.user).toBe('10001')
    expect(seen.files[`${project}/go.mod`]).toMatch(/^read \d+$/)
    for (const file of secrets) expect.soft(seen.files[file], file).toMatch(/^(?:refused: E(?:NOENT|ACCES|PERM)|folder: )$/)
    // Of the folder of the runner it has what every terminal has: the hooks that Git runs, the guides, the skills and plugins of the organisation, and the two
    // folders for skills of the workspace and for copies of a project, which are there from the start
    expect(seen.files['/data/config']!.split(' ').filter((name) => !['folder:', 'docs', 'org-plugins', 'org-skills', 'skills', 'thread-hooks', 'worktrees'].includes(name))).toEqual([])
    expect(seen.hosts).toEqual({ [asks.hosts[0]!]: 'answered 200', [asks.hosts[1]!]: expect.stringMatching(/^(?:refused|answered 403)/), [asks.hosts[2]!]: expect.stringMatching(/^(?:refused|answered 403)/) })
    for (const [name, answer] of Object.entries(seen.ports)) expect.soft(answer, name).toMatch(/^refused/)
    // Its own editor and nothing of the runner, and no key of anybody in its variables. Where people may have secrets of their own, one variable
    // says in which folder those of this person are, and none of them: who can read what there is in `own-secrets-in-a-workspace.e2e.ts`
    expect(seen.processes.filter((line) => /cloud-runner|bun /.test(line) && !line.endsWith('/web-editor/front.mjs run'))).toEqual([])
    expect(seen.names.filter((name) => name !== 'NEXGILE_OWN_SECRETS')).toEqual([])
    expect(seen.program).toMatch(/^refused/)
    await closePane(page)
    await eddie.context.close()
  })

  test('how it looks: what it needs before the start in a small workspace, light and dark, a phone, and the keyboard', async ({ page, browserName, org, fakeGithub, fakeModel, consoleGuard, requestGuard }) => {
    onlyInTheTab(browserName)
    const guards = { consoleGuard, requestGuard }
    await page.setViewportSize({ width: 1280, height: 900 })
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { files: SHOP, resourceClass: 'small' })
    await openFile(page, 'total.go', 15)
    const button = page.getByTestId('open-this-file-in').getByRole('button', { name: en('workbench.vsCode.inBrowser') })
    await button.press('Enter')
    await expect(pane(page)).toHaveAttribute('data-face', 'asks')
    await expect(pane(page)).toContainText('VS Code needs about')
    // Escape closes what was opened last, and the keyboard is where it was
    await page.keyboard.press('Escape')
    await expect(pane(page)).toHaveCount(0)
    await expect(button).toBeFocused()
    await button.press('Enter')
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page, { include: '[data-web-editor]' })
      await shot(page, `1-asks-${colorScheme}`)
    }
    await untilOpen(page, guards)
    await expect(code(page).locator('.monaco-editor .view-line').first()).toBeVisible({ timeout: 60_000 })
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expect(code(page).locator(`.monaco-workbench.${colorScheme === 'dark' ? 'vs-dark' : 'vs'}`)).toBeVisible()
      await expectNoSeriousViolations(page, { include: '[data-web-editor]' })
      await shot(page, `2-open-${colorScheme}`)
    }
    // The settings are the person's, who can delete what is kept of them
    await pane(page).getByRole('button', { name: w('more') }).click()
    await page.getByRole('menuitem', { name: w('forget.menu') }).click()
    const asks = page.getByRole('dialog', { name: w('forget.title') })
    await expect(asks).toBeVisible()
    await expectNoSeriousViolations(page, { include: 'dialog[open]' })
    await shot(page, '3-forget')
    await asks.getByRole('button', { name: w('forget.confirm') }).click()
    await expect(asks).toHaveCount(0)
    await expect(pane(page)).toContainText(w('forget.done'))
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 })
      await expect(pane(page).getByRole('button', { name: w('back') })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      await expectNoSeriousViolations(page, { include: '[data-web-editor]' })
      await shot(page, `4-${width}`)
    }
    // Closed before the workspace goes: VS Code writes to the console when its line ends
    await page.setViewportSize({ width: 1280, height: 900 })
    await closePane(page)
  })

  test('in a tab of its own, also in a browser that does not show it inside the page: at the line, and what is saved there is in the project', async ({ page, browserName, org, fakeGithub, fakeModel, consoleGuard, requestGuard }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { files: SHOP })
    await openFile(page, 'total.go', 15)
    const framed = page.waitForRequest((request) => /\.previews\./.test(new URL(request.url()).hostname), { timeout: 300_000 })
    await page.getByTestId('open-this-file-in').getByRole('button', { name: en('workbench.vsCode.inBrowser') }).click()
    allowItsOwnWords(consoleGuard)
    await untilStarted(page)
    requestGuard.allow(new URL((await framed).url()).origin)
    await expect(pane(page)).toHaveAttribute('data-face', browserName === 'webkit' ? 'apart' : 'shows')
    if (browserName === 'webkit') {
      // The door says so with a 403: its cookie did not come back
      consoleGuard.allow(/\/\.nexgile\/entered\?/)
      await expect(pane(page)).toContainText(w('apart.text'))
      await expectNoSeriousViolations(page, { include: '[data-web-editor]' })
      await shot(page, '1-apart')
    }
    const opened = page.waitForEvent('popup')
    await pane(page).getByRole('button', { name: w('ownTab') }).click()
    const tab = await opened
    await expect(tab.locator('.statusbar')).toContainText('Ln 15, Col 1', { timeout: 120_000 })
    await tab.locator('.view-line', { hasText: 'rest := sum - voucher' }).click()
    await tab.keyboard.press('End')
    await tab.keyboard.type(' // what is left')
    await tab.keyboard.press('Control+s')
    await expect.poll(() => textOf(page, 'cart/total.go'), { timeout: 15_000 }).toContain('rest := sum - voucher // what is left\n')
    await shot(tab, '2-own-tab')
    // It has no hold on the page that opened it
    expect(await tab.evaluate(() => window.opener)).toBeNull()
    await tab.close()
  })
})
