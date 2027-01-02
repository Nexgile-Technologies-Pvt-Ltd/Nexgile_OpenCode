/**
 * **Bring your setup** in a cloud workspace (CLI-9, docs/desktop/bring-your-setup.md), with a real workspace, a scripted model and made-up files of other tools:
 *
 * - the normal way: the repository's files are there, the home folder is picked in the page, its keys never leave the browser, what is ticked is taken over, a
 *   second look offers nothing of it again, a file that changed is offered alone, and a command that was taken over works in a chat. The audit log has its entry;
 * - a refusal: somebody who only looks on sees what was found and takes nothing over, in the page or by calling it. A person of another organisation finds nothing;
 * - failures: a file that changed after the look, a folder that cannot be written, an answer that does not come. What was typed is still there;
 * - 390 pixels, light and dark, the keyboard alone, and 1,000 entries in under a second.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import type { Workspace } from '@nexgile/platform-client'
import { SETUPS, writeFiles } from '../../../packages/shared/src/setup-import/__tests__/homes.ts'
import { lastUserText, type FakeResponder } from '../../electron/e2e/support/fake-llm-server.ts'
import { alone } from './support/alone.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { loadUntilShown } from './support/load.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { routeRunnerSockets } from './support/runner-sockets.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, runnerCall } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const b = (key: string, values?: Record<string, string | number>) => en(`settings.bringSetup.${key}`, values)
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const table = (page: Page) => page.getByTestId('setup-table')
const group = (page: Page, name: string) => page.getByTestId(`setup-group-${name}`)
const take = (page: Page) => page.getByTestId('setup-take')
const outcome = (page: Page) => page.getByTestId('setup-outcome')
const composer = (page: Page) => page.locator('[contenteditable="true"]').first()

/** The repository of the made-up tools. Its links and programs are none: the checkout has only files. */
const REPOSITORY = { ...SETUPS.claude.repository, ...SETUPS.cursor.repository, ...SETUPS.copilot.repository }

function homeFolder(): string {
  const home = test.info().outputPath('home')
  for (const { home: files } of [SETUPS.claude, SETUPS.cursor, SETUPS.copilot]) writeFiles(home, files)
  return home
}
const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const containerOf = (workspace: Workspace) => docker('ps', '-q', '--filter', `label=nexgile.workspace=${workspace.id}`, '--filter', 'name=^nexgile-runner-')

const openPage = (page: Page, org: TestOrg, workspace: Workspace, shown: (page: Page) => Locator = table) =>
  loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=settings%2Fbring-setup`), shown(page), { timeout: 60_000 })

/** Picks the folder of one tool, as the person does in the dialog of their system */
async function pick(page: Page, folder: string, files: RegExp): Promise<void> {
  await page.getByTestId('setup-home-folder').setInputFiles(folder)
  await expect(page.getByTestId('setup-home')).toContainText(files)
}

test('the normal way: the repository and a picked home folder, without its keys, and nothing twice', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.setTimeout(240_000)
  const asked: string[] = []
  const respond: FakeResponder = (body) => { asked.push(lastUserText(body)); return { text: 'Repaired.' } }
  const model = await scriptedModel(respond)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model }, { files: REPOSITORY })
  const sent: string[] = []
  await routeRunnerSockets(page, undefined, message => { sent.push(message) })
  await openPage(page, org, workspace)
  await expect(page.getByText(b('lead.repository'))).toBeVisible()
  await shot(page, 'repository')

  const home = homeFolder()
  await pick(page, join(home, '.claude'), /\d+ files of your home folder were read/)
  await expect(page.getByText(b('lead.sent'))).toBeVisible()
  await pick(page, join(home, '.cursor'), /\d+ files of your home folder were read/)
  await expect(group(page, 'command-person')).toContainText('/lint-fix')
  await expect(group(page, 'command-person')).toContainText('Commands of this workspace')
  // Keys stay in the browser, wherever they stood, and so does what the tools keep about their chats
  const all = sent.join('\n')
  expect(all).toContain('.claude/commands/lint-fix.md')
  for (const secret of ['made-up-token', 'made-up-key', 'chat.jsonl']) expect(all).not.toContain(secret)
  await expectNoSeriousViolations(page)
  await shot(page, 'light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectNoSeriousViolations(page)
  await shot(page, 'dark')
  await page.emulateMedia({ colorScheme: 'light' })

  // One key is entered before the source is here
  const sources = group(page, 'source-person')
  await sources.getByRole('button', { name: /^Enter \d+ keys?$/ }).click()
  await page.getByRole('dialog', { name: /^Keys of/ }).getByLabel('X-Api-Key').fill('typed-in-this-test')
  await page.getByRole('button', { name: b('keys.note') }).click()
  await expect(sources.getByRole('button', { name: '1 key entered' })).toBeVisible()

  // Pressed twice: it happens once
  await take(page).dblclick()
  await expect(outcome(page)).toContainText('things were taken over')
  await expect(outcome(page)).toContainText(b('result.repository'))
  await expect(outcome(page)).not.toContainText('not taken over')
  await shot(page, 'taken')
  expect(sent.filter(message => message.includes('"setupImport:take"'))).toHaveLength(1)
  await expect(group(page, 'command-person')).toHaveCount(0)

  // Everything after a reload: the repository's part is known to be here, and the same home folder has nothing new
  await openPage(page, org, workspace)
  await expect(group(page, 'command-repository')).toHaveCount(0)
  await expect(page.getByText(b('waiting.title'))).toBeVisible()
  writeFileSync(join(home, '.claude', 'commands', 'lint-fix.md'), 'Repair it in $ARGUMENTS, gently.\n')
  await pick(page, join(home, '.claude'), /\d+ files of your home folder were read/)
  await expect(group(page, 'command-person')).toContainText('1 command')
  await expect(group(page, 'command-person')).toContainText('1 changed there')
  await expect(group(page, 'skill-person')).toHaveCount(0)
  await take(page).click()
  await expect(outcome(page)).toContainText('1 thing was taken over.')

  // The command works in a chat of the workspace
  await page.keyboard.press('Escape')
  await expect(table(page)).toHaveCount(0)
  await page.keyboard.press('Alt+n')
  await expect.poll(() => new URL(page.url()).searchParams.get('route') ?? '', { timeout: 30_000 }).toContain('/session/')
  await expect(composer(page)).toBeFocused({ timeout: 30_000 })
  await composer(page).fill('/lint-fix src/cart.ts')
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect.poll(() => asked.some(text => text.includes('Repair it in src/cart.ts, gently.')), { timeout: 60_000 }).toBe(true)

  // The audit log says who took how much over, and not what stood in it
  await asOwner(org, async (client) => {
    const list = async () => (await client.call('audit.list', { params: { orgId: org.id }, query: { action: 'setup.taken', limit: 10 } })).items
    await expect.poll(async () => (await list()).length, { timeout: 60_000 }).toBe(2)
    const items = await list()
    expect(JSON.stringify(items)).toContain('command')
    expect(JSON.stringify(items)).not.toContain('lint-fix')
  })
})

const inside = (workspace: Workspace, script: string, user = '10001'): string => docker('exec', '-u', user, containerOf(workspace), 'sh', '-c', `cd "$(dirname "$(find /data/workspace -maxdepth 6 -name .git -not -path '*/.index/*' 2>/dev/null | head -1)")" && ${script}`)
const settingsPage = (page: Page, name: string) => page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name, exact: true })

test('who only looks on takes nothing over, also not by calling it, and another organisation finds nothing', async ({ page, browser, org, fakeGithub, fakeModel, addMember, signInAs }) => {
  test.setTimeout(180_000)
  const people = { viewer: await addMember(org, 'viewer@acme.test', 'viewer'), editor: await addMember(org, 'editor@acme.test', 'editor') }
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel }, { files: SETUPS.claude.repository })
  await asOwner(org, async (client) => {
    for (const role of ['viewer', 'editor'] as const) await client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId: people[role] }, body: { role } })
  })
  const target = { orgId: org.id, workspaceId: workspace.id }
  const written = () => inside(workspace, 'find .nexgile -type f 2>/dev/null | sort')
  const place = async (on: Page): Promise<string> => on.evaluate(async () => (await (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>> } }).electronAPI.getWorkspaces())[0]!.id)
  await openPage(page, org, workspace)
  const id = await place(page)
  const found = await runnerCall(page, target, 'setupImport:look', [id])
  expect(found.kind).toBe('result')
  const choices = ((found as { result: { items: Array<{ id: string; print: string; isTicked: boolean }> } }).result.items).filter(item => item.isTicked).map(({ id: item, print }) => ({ id: item, print }))
  expect(choices.length).toBeGreaterThan(0)
  const before = written()

  for (const email of ['viewer@acme.test', 'editor@acme.test']) {
    const context = await browser.newContext()
    const theirs = await context.newPage()
    await signInAs(theirs, email, '/account')
    await openPage(theirs, org, workspace)
    await expect(theirs.getByText(b('ownerOnly'))).toBeVisible()
    await expect(take(theirs)).toHaveCount(0)
    await expect(theirs.getByTestId('setup-home')).toHaveCount(0)
    await expect(table(theirs).getByRole('switch').first()).toBeDisabled()
    await shot(theirs, email.split('@')[0]!)
    for (const [channel, args] of [['take', [id, undefined, choices]], ['setKeys', [id, undefined, 'x', []]], ['letRun', [id, undefined, 'x', 'y']]] as const) {
      expect(await runnerCall(theirs, target, `setupImport:${channel}`, [...args]), `${email} ${channel}`).toMatchObject({ kind: 'error' })
    }
    await context.close()
  }
  expect(written()).toBe(before)

  const context = await browser.newContext()
  const grace = await context.newPage()
  await signInAs(grace, 'owner@globex.test', '/account')
  expect((await grace.request.get(`/api/v1/orgs/${org.id}/workspaces/${workspace.id}`)).status()).toBe(404)
  expect(await runnerCall(grace, target, 'setupImport:look', [id])).toMatchObject({ kind: 'closed' })
  await context.close()
})

test('what goes wrong is said, nothing is lost, and what was typed stays', async ({ page, org, fakeGithub, fakeModel }) => {
  test.setTimeout(240_000)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel }, {
    files: { '.gemini/commands/ship.toml': 'prompt = "Ship it."\n', '.gemini/commands/plan.toml': 'prompt = "Plan it."\n', 'opencode.json': JSON.stringify({ mcp: { tickets: { type: 'remote', url: 'https://tickets.example.com/mcp', headers: { 'X-Api-Key': 'made-up-key' } } } }), '.claude/settings.json': '{ broken' },
  })
  const line = await routeRunnerSockets(page)
  await openPage(page, org, workspace)
  await expect(page.getByTestId('setup-quiet-broken')).toContainText('The file has a mistake in it and cannot be read.')

  // One file is changed after the look, and the folder of the commands cannot be written
  inside(workspace, `printf 'prompt = "Ship it now."' > .gemini/commands/ship.toml && mkdir -p .nexgile && chmod 500 .nexgile`)
  await take(page).click()
  await expect(outcome(page)).toContainText(b('problems.changed'))
  await expect(outcome(page)).toContainText('The folder .nexgile cannot be written.')
  await shot(page, 'problems')
  await expectNoSeriousViolations(page)
  inside(workspace, 'chmod 700 .nexgile')
  await take(page).click()
  await expect(outcome(page)).not.toContainText('not taken over')
  await expect(group(page, 'command-repository')).toHaveCount(0)
  expect(inside(workspace, 'cat .nexgile/commands/ship.md')).toContain('Ship it now.')

  // The line is gone while a key is typed: the key is still in its field, and is saved when the line is back
  await page.getByRole('button', { name: `${b('look.enterKeys_one', { count: 1 })}: tickets` }).click()
  const dialog = page.getByRole('dialog', { name: 'Keys of tickets' })
  await dialog.getByLabel('X-Api-Key').fill('typed-in-this-test')
  line.refuse(1013)
  await line.closeOpen(1013)
  await dialog.getByRole('button', { name: b('keys.save') }).click()
  await shot(page, 'line-gone')
  await expect(dialog.getByLabel('X-Api-Key')).toHaveValue('typed-in-this-test')
  line.refuse(null)
  await expect(async () => {
    if (await dialog.count()) await dialog.getByRole('button', { name: b('keys.save') }).click({ timeout: 1_000 })
    await expect(dialog).toHaveCount(0, { timeout: 2_000 })
  }).toPass({ timeout: 90_000 })
  await expect(page.getByText(b('waiting.title'))).toHaveCount(0)
  expect(inside(workspace, 'cat .nexgile/mcp.json')).not.toContain('typed-in-this-test')
})

const LONG = `Ärger 🚀 <b>fett<b> \u05e9\u05dc\u05d5\u05dd ${'sehr-lang-'.repeat(16)}`

test('on a phone, in both themes, with the keyboard alone, and with names of every kind', async ({ page, org, fakeGithub, fakeModel }) => {
  test.setTimeout(180_000)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel }, {
    files: { ...SETUPS.cursor.repository, '.gemini/commands/fix.toml': 'prompt = "Fix it."\n', [`.gemini/commands/${LONG}.toml`]: 'prompt = "Say hello."\n' },
  })
  await openPage(page, org, workspace)
  for (const width of [1440, 1280, 640, 390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    // A page of the settings is a window over the app on a desk and a page of its own on a phone: open it anew
    await openPage(page, org, workspace)
    expect(await sideways(page), `${width} pixels`).toEqual([])
    await shot(page, `w${width}`)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  const seen = await onPhone(page)
  expect(seen.wide).toEqual([])
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }

  // The normal way with the keyboard alone
  await page.setViewportSize({ width: 1280, height: 900 })
  await openPage(page, org, workspace)
  const commands = group(page, 'command-repository')
  const title = commands.getByRole('button', { name: '3 commands', exact: true })
  await title.focus()
  await page.keyboard.press('Enter')
  await expect(title).toHaveAttribute('aria-expanded', 'true')
  await expect(commands.getByTestId('setup-entry')).toHaveCount(3)
  // The app has a /review of its own
  await expect(commands.getByText('/review has another use here, so it gets another name.')).toBeVisible()
  await expect(commands.getByText('/Ärger 🚀 <b>fett<b>').first()).toBeVisible()
  await shot(page, 'open')
  const hook = group(page, 'hook-repository')
  const readIt = hook.getByRole('button', { name: /^Read it/ })
  await readIt.focus()
  await page.keyboard.press('Enter')
  // The dialog hears the keys from the moment it has the focus, which a busy machine reaches after it is drawn
  await expect(page.getByRole('dialog', { name: b('read.title') }).locator(':focus')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: b('read.title') })).toHaveCount(0)
  await expect(readIt).toBeFocused()
  const onOff = commands.getByRole('switch')
  await onOff.focus()
  await page.keyboard.press('Space')
  await expect(onOff).not.toBeChecked()
  await page.keyboard.press('Space')
  await expect(onOff).toBeChecked()
  await take(page).focus()
  await page.keyboard.press('Enter')
  await expect(outcome(page)).toContainText('taken over')
  await expect(outcome(page)).not.toContainText('not taken over')
})

test('@speed 1,000 entries are there in under a second, and can be searched', async ({ page, org, fakeGithub, fakeModel }) => {
  test.setTimeout(240_000)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
  // A folder has room for 500 commands: the other half are rules for permission
  inside(workspace, `mkdir -p .gemini/commands .claude && i=0 && while [ $i -lt 500 ]; do printf 'prompt = "Do %s"' $i > .gemini/commands/many-$i.toml; printf '%s"Bash(tool-%s:*)"' "$([ $i -gt 0 ] && echo ,)" $i >> rules.txt; i=$((i+1)); done && printf '{"permissions":{"ask":[%s]}}' "$(cat rules.txt)" > .claude/settings.json && rm rules.txt`)
  await openPage(page, org, workspace)
  await expect(group(page, 'command-repository')).toContainText('500 commands')
  await expect(group(page, 'permission-repository')).toContainText('500 ')
  const { value: samples } = await alone(async () => {
    const took: number[] = []
    for (let i = 0; i < 10; i++) {
      await settingsPage(page, 'Hooks').click()
      await expect(table(page)).toHaveCount(0)
      const from = Date.now()
      await settingsPage(page, 'Bring your setup').click()
      await group(page, 'command-repository').waitFor()
      took.push(Date.now() - from)
    }
    return took
  })
  await test.info().attach('measured', { body: samples.join(' ms, '), contentType: 'text/plain' })
  test.info().annotations.push({ type: 'measured', description: samples.join(' ms, ') })
  await page.getByRole('searchbox', { name: b('searchLabel') }).fill('many-377')
  await expect(page.getByTestId('setup-entry')).toHaveCount(1)
  await page.getByRole('searchbox', { name: b('searchLabel') }).fill('nothing like this')
  await expect(page.getByText(b('noMatch'))).toBeVisible()
  if (await budgetCounts(page)) expect(percentile(samples, 0.95)).toBeLessThan(1_000)
})
