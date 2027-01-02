/**
 * CLI-7: a chat of a workspace works with a folder of the person's own computer (docs/desktop/share-a-folder.md), with a real workspace container and a scripted
 * model. The computer is the desktop app's `LocalFolders` as a program (`support/own-computer.ts`); its window is `apps/electron/e2e/cloud-folders.e2e.ts`.
 *
 * - From a phone: the computer stands in the list of the chat's sources; the agent looks, reads, searches, writes after a yes in the chat, and runs a command after a
 *   yes at the computer. A no in the chat and a no at the computer change nothing. What lies outside the folder is refused. After Stop on its page nothing gets there.
 * - Another member who writes in the chat is refused with the name of its owner, and hears nothing of the folders.
 * - The computer dies while a chat reads: the chat hears it and goes on. The runner is killed while a command runs: it runs once.
 * - Two computers of one person, a folder that was moved, a file of 2 GB, a minute without a network in the workspace, and a workspace that slept.
 * - With the switch off a new chat has no such tool, no such row and no such page.
 */
import { existsSync, readFileSync, renameSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { Workspace } from '@nexgile/platform-client'
import { autoModeVerdict, isAutoModeReview, messageText, offeredToolName, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { killAndStart, withoutNetwork } from './support/killed-runner.ts'
import { letComputers, ownComputer, type OwnComputer } from './support/own-computer.ts'
import { STAGING_DIR } from './support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { engineWorkspace, grant, openRpc } from './support/sources.ts'
import { openAs, tooLowForAThumb, writes } from './support/ticket-desk.ts'
import { allowFakeGithubFavicon, asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const words = (key: string, values?: Record<string, string | number>) => en(`cloud.computers.${key}`, values)
const at = (org: TestOrg, workspace: Pick<Workspace, 'id'>, chat: string) => `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(`allSessions/session/${chat}`)}`
const pageOf = (org: TestOrg) => `/o/${org.slug}/agents/computers`
const yes = (page: Page) => page.getByRole('button', { name: en('chat.permissionYes'), exact: true })
const no = (page: Page) => page.getByRole('button', { name: en('chat.permissionNo'), exact: true })
const shot = async (page: Page, name: string) => { await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/${name}.png` : test.info().outputPath(`${name}.png`) }) }
const BUDGET = 'What;Euro\nRent;1200\nPrint;340\n'

const COMPUTER_TOOLS = ['computer_folders', 'computer_list', 'computer_read', 'computer_search', 'computer_write', 'computer_run']
interface ModelRequest { messages: Array<{ role: string }>; tools?: unknown[] }
/** `input`: with what the tools said before it, when it depends on that. */
type Step = [tool: string, input: Record<string, unknown> | ((said: string[]) => Record<string, unknown>)]
/**
 * What the agent does when somebody writes `Task <name>`: one step after the other, and then it answers `Task <name> is done.` `heard` has what the tools said,
 * `offered` the tools of a computer that the chat has.
 */
function agent(tasks: Record<string, Step[]>) {
  const heard: Record<string, string[]> = {}
  const offered: Record<string, string[]> = {}
  const respond = (body: ModelRequest): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    if (!body.tools?.length) return undefined
    // what the app adds to a message (after a killed runner: the message that the model may not have read) is no task
    const wrote = (one: { role: string }) => messageText(one).replace(/<(system-reminder|earlier_message)>[\s\S]*?<\/\1>/g, '')
    const from = body.messages.findLastIndex((one) => one.role === 'user' && /Task \w+/.test(wrote(one)))
    if (from < 0) return undefined
    const name = [...wrote(body.messages[from]!).matchAll(/Task (\w+)/g)].at(-1)![1]!
    offered[name] = COMPUTER_TOOLS.filter((tool) => offeredToolName(body, new RegExp(`${tool}$`)) !== undefined)
    const said = body.messages.slice(from).filter((one) => one.role === 'tool').map(messageText)
    heard[name] = said
    const step = tasks[name]?.[said.length]
    if (!step) return { content: `Task ${name} is done.` }
    return { toolCalls: [{ name: offeredToolName(body, new RegExp(`${step[0]}$`)) ?? step[0], arguments: typeof step[1] === 'function' ? step[1](said) : step[1] }] }
  }
  return { heard, offered, respond }
}

/** A running workspace, the switch and the rule, and a chat of `page`'s person in it. */
async function prepare(page: Page, org: TestOrg, tasks: Record<string, Step[]>, deps: Pick<Parameters<Parameters<typeof test>[2]>[0], 'fakeGithub' | 'scriptedModel' | 'consoleGuard'>) {
  allowFakeGithubFavicon(deps.consoleGuard)
  const { heard, offered, respond } = agent(tasks)
  const model = await deps.scriptedModel(respond as (body: unknown) => FakeTurn | undefined, { reply: 'Ready.' })
  await letComputers(page.request, org, true)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub: deps.fakeGithub, model, guard: deps.consoleGuard })
  const newChat = async () => {
    // a line of its own: the one before went with the page that had it
    const runner = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    return (await runner.call<{ id: string }>('sessions:create', await engineWorkspace(runner), { permissionMode: 'ask', llmConnection: 'pi-api-key', workingDirectory: 'none' })).id
  }
  return { heard, offered, workspace, newChat }
}
const isDone = (page: Page, task: string) => expect(page.getByText(`Task ${task} is done.`).last()).toBeVisible({ timeout: 90_000 })

test.describe('a chat works with a folder of the own computer', () => {
  const computers: OwnComputer[] = []
  test.beforeEach(() => {
    test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
    test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  })
  test.afterEach(async ({ page, org }) => {
    await Promise.all(computers.splice(0).map((one) => one.end()))
    if (test.info().status === 'skipped') return
    await page.goto('about:blank').catch(() => {})
    await signInAs(page, org.owner.email, '/unsubscribe')
    await letComputers(page.request, org, false)
    await deleteWorkspaces(org)
  })

  test('@slow from a phone: look, read, search, write after a yes in the chat, run after a yes at the computer, and Stop', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(420_000)
    const computer = await ownComputer(org, org.owner.email, {
      'Numbers/budget.csv': BUDGET, 'Numbers/older/2025.csv': 'Rent;1100\n', 'Letters/letter.txt': 'Dear all\n', 'Private/diary.txt': 'nobody reads this\n', '.ssh/id': 'the key\n',
    })
    computers.push(computer)
    const on = (path: string) => join(computer.home, path)
    const { heard, workspace, newChat } = await prepare(page, org, {
      look: [['computer_folders', {}], ['computer_list', { path: on('Numbers') }], ['computer_search', { words: 'rent' }], ['computer_read', { path: on('Numbers/budget.csv') }]],
      write: [['computer_write', { path: on('Numbers/summary.md'), content: '# Together\n\n1540 Euro\n' }]],
      again: [['computer_write', { path: on('Numbers/budget.csv'), content: `${BUDGET}Travel;90\n` }]],
      run: [['computer_run', { command: 'wc -l < budget.csv | tee lines.txt' }]],
      rerun: [['computer_run', { command: 'wc -l < budget.csv | tee lines.txt' }]],
      out: [
        ['computer_read', { path: on('Numbers/../Private/diary.txt') }], ['computer_read', { path: 'Numbers/../Private/diary.txt' }], ['computer_list', { path: '~/.ssh' }], ['computer_read', { path: on('Letters/letter.txt') }],
        ['computer_write', { path: on('Letters/letter.txt'), content: 'x' }],
      ],
      stopped: [['computer_read', { path: on('Numbers/budget.csv') }]],
    }, { fakeGithub, scriptedModel, consoleGuard })

    // Nothing there yet: the page says what to do first, and the list of sources says nothing
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(pageOf(org))
    await expect(page.getByText(words('empty'))).toBeVisible()
    const chat = await newChat()
    await page.goto(at(org, workspace, chat))
    const chip = page.locator('[data-composer-sources] button').first()
    const row = page.locator('[data-source-computer]')
    await chip.click({ timeout: 60_000 })
    await expect(page.getByText(en('selectors.sources.noSourcesConfigured')).first()).toBeVisible()
    await expect(row).toHaveCount(0)
    await page.keyboard.press('Escape')

    await computer.share([{ path: 'Numbers', write: true }, { path: 'Letters', write: false }], { mayRun: true })
    await page.goto(at(org, workspace, chat))
    await chip.click({ timeout: 60_000 })
    await expect(row).toHaveCount(1)
    await expect(row).toHaveAttribute('data-there', '')
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await shot(page, `sources-${colorScheme}-390`)
      await expectNoSeriousViolations(page)
    }
    expect([await sideways(page), await tooLowForAThumb(page, '[data-source-computers]')]).toEqual([[], []])
    await page.keyboard.press('Escape')

    await writes(page, 'Task look')
    await isDone(page, 'look')
    const [folders, list, found, read] = heard.look!
    expect(folders).toContain(`${on('Numbers')} (read and write)`)
    expect(folders).toContain(`${on('Letters')} (read only)`)
    expect(list).toMatch(/- older\/ \(folder.*\n- budget\.csv \(30 B/)
    expect(found).toContain('Numbers/budget.csv:2  Rent;1200')
    expect(found).toContain('Numbers/older/2025.csv:1  Rent;1100')
    expect(read).toContain(BUDGET)

    // A no in the chat, then a yes
    await writes(page, 'Task write')
    await expect(yes(page)).toBeVisible({ timeout: 90_000 })
    await expect(page.getByText('Numbers/summary.md', { exact: false }).last()).toBeVisible()
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await shot(page, `yes-${colorScheme}-390`)
      await expectNoSeriousViolations(page)
    }
    expect(await sideways(page)).toEqual([])
    await no(page).click()
    await expect(yes(page)).toHaveCount(0)
    await isDone(page, 'write')
    expect(existsSync(join(computer.home, 'Numbers/summary.md'))).toBe(false)
    for (const [task, file, text] of [['write', 'Numbers/summary.md', '# Together\n\n1540 Euro\n'], ['again', 'Numbers/budget.csv', `${BUDGET}Travel;90\n`]] as const) {
      await writes(page, `Task ${task}`)
      await yes(page).click({ timeout: 90_000 })
      await expect.poll(() => (existsSync(join(computer.home, file)) ? computer.read(file) : null), { timeout: 30_000 }).toBe(text)
      await isDone(page, task)
    }

    // Nobody is there at first: the chat says where it waits. Then a no at the computer, and once more with a yes
    await writes(page, 'Task run')
    await expect(page.getByText(en('chat.computers.waitsRun').split('{{')[0]!, { exact: false }).last()).toBeVisible({ timeout: 90_000 })
    await expect(yes(page)).toHaveCount(0)
    await expect.poll(() => computer.state().questions.map(({ kind, about, isSandboxed }) => ({ kind, about, isSandboxed: typeof isSandboxed }))).toEqual([{ kind: 'run', about: 'wc -l < budget.csv | tee lines.txt', isSandboxed: 'boolean' }])
    await shot(page, 'waits-390')
    await computer.answers('no')
    await isDone(page, 'run')
    expect(heard.run!.join()).toContain('The person said no at the computer.')
    expect(existsSync(join(computer.home, 'Numbers/lines.txt'))).toBe(false)
    await computer.answers('yes')
    await writes(page, 'Task rerun')
    await isDone(page, 'rerun')
    expect(heard.rerun!.join()).toMatch(/^It ended with 0\.[^\n]*\n4$/)
    expect(computer.read('Numbers/lines.txt').trim()).toBe('4')

    await writes(page, 'Task out')
    await yes(page).click({ timeout: 90_000 })
    await isDone(page, 'out')
    expect(heard.out!.map((one) => one.split(/[:(]/)[0]!.trim())).toEqual(['Refused', 'Refused', 'Refused', on('Letters/letter.txt'), 'Refused'])
    expect(heard.out!.join('\n')).not.toMatch(/nobody reads this|the key/)
    expect(computer.read('Letters/letter.txt')).toBe('Dear all\n')
    // … and the person sees at the computer what was done and what was not
    expect(computer.state().calls.filter(({ state }) => state === 'no').map(({ why }) => why)).toEqual(['read_only', 'outside', 'outside', 'outside', 'refused'])

    // From the list of the sources to the page, and Stop
    await chip.click()
    await row.click()
    await expect(page).toHaveURL(new RegExp(`${pageOf(org)}$`))
    const card = page.locator('[data-own-computer]')
    await expect(card).toHaveCount(1)
    await expect(card).toContainText(words('may.all'))
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await shot(page, `page-${colorScheme}-390`)
      await expectNoSeriousViolations(page)
    }
    expect([await sideways(page), await tooLowForAThumb(page, '[data-own-computers]')]).toEqual([[], []])
    await card.locator('[data-stop-computer]').click()
    await page.locator('[data-settings-dialog="stop-computer"]').getByRole('button', { name: words('stop.button'), exact: true }).click()
    await expect(card).toHaveCount(0)
    await expect.poll(() => [computer.state().share, computer.state().ended?.why]).toEqual([null, 'elsewhere'])
    await page.goto(at(org, workspace, chat))
    await writes(page, 'Task stopped')
    await isDone(page, 'stopped')
    expect(heard.stopped!.join()).toMatch(/not used any more|No computer of this person|There is no such computer/)
    await chip.click()
    await expect(page.locator('[data-source-computers]')).toHaveCount(0)
  })

  test('@slow another member is refused with the name of the owner; a computer that dies is said at once, and a killed runner runs a command once', async ({ page, browser, org, addMember, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(480_000)
    const computer = await ownComputer(org, org.owner.email, { 'Numbers/budget.csv': BUDGET })
    computers.push(computer)
    const on = (path: string) => join(computer.home, path)
    const { heard, offered, workspace, newChat } = await prepare(page, org, {
      mine: [['computer_folders', {}]],
      theirs: [['computer_folders', {}], ['computer_read', { path: on('Numbers/budget.csv') }]],
      own: [['computer_folders', {}]],
      dead: [['computer_read', { path: on('Numbers/budget.csv') }]],
      back: [['computer_read', { path: on('Numbers/budget.csv') }]],
      once: [['computer_run', { command: 'echo begun >> times.txt; sleep 8; echo ended >> times.txt' }]],
      later: [['computer_read', { path: on('Numbers/times.txt') }]],
    }, { fakeGithub, scriptedModel, consoleGuard })
    await computer.share([{ path: 'Numbers', write: true }], { mayRun: true })
    await computer.answers('yes')
    const chat = await newChat()
    await page.goto(at(org, workspace, chat))
    await writes(page, 'Task mine')
    await isDone(page, 'mine')
    expect(heard.mine!.join()).toContain(`${on('Numbers')} (read and write)`)

    // Mia writes in Olivia's chat, and in a chat of her own: she has no computer there
    await grant(org, workspace, await addMember(org, 'member@acme.test', 'editor'), 'editor')
    const mia = await openAs(() => browser.newContext(), 'member@acme.test', at(org, workspace, chat))
    try {
      await writes(mia.page, 'Task theirs')
      await isDone(mia.page, 'theirs')
      for (const said of heard.theirs!) {
        expect(said).toContain('Olivia Owner')
        expect(said).not.toMatch(/Numbers|budget|1200/)
      }
      await mia.page.locator('[data-composer-sources] button').first().click()
      await expect(mia.page.getByText(en('selectors.sources.noSourcesConfigured')).first()).toBeVisible()
      await expect(mia.page.locator('[data-source-computer]')).toHaveCount(0)
      await mia.page.goto(pageOf(org))
      await expect(mia.page.getByText(words('empty'))).toBeVisible()
    } finally {
      await mia.context.close()
    }

    // The power goes: the chat hears a sentence, and goes on
    await computer.dies()
    await page.goto(at(org, workspace, chat))
    const began = Date.now()
    await writes(page, 'Task dead')
    await isDone(page, 'dead')
    expect(heard.dead!.join()).toContain('The computer does not answer')
    expect(Date.now() - began).toBeLessThan(30_000)
    await page.locator('[data-composer-sources] button').first().click()
    await expect(page.locator('[data-source-computer]')).not.toHaveAttribute('data-there', '')
    await page.keyboard.press('Escape')
    await computer.start()
    await computer.answers('yes')
    await expect.poll(() => computer.state().share?.line, { timeout: 30_000 }).toBe('open')
    await writes(page, 'Task back')
    await isDone(page, 'back')
    expect(heard.back!.join()).toContain(BUDGET)

    // The runner is killed while a command runs at the computer: it began once, and nobody runs it again
    await writes(page, 'Task once')
    await expect.poll(() => existsSync(join(computer.home, 'Numbers/times.txt')), { timeout: 90_000 }).toBe(true)
    await page.goto('about:blank')
    await killAndStart(org, workspace.id)
    await page.goto(at(org, workspace, chat))
    await writes(page, 'Task later')
    await isDone(page, 'later')
    await expect.poll(() => computer.state().calls.filter(({ kind, state }) => kind === 'run' && state === 'running')).toEqual([])
    expect(computer.read('Numbers/times.txt').split('\n').filter((one) => one === 'begun')).toHaveLength(1)
    // the chat shows that the agent had begun with it, and that it did not end
    await expect(page.getByText(en('chat.unfinishedTurn.cloud'))).toBeVisible()

    // Off again: a new chat has none of it
    expect(offered.later).toEqual([...COMPUTER_TOOLS])
    await letComputers(page.request, org, false)
    await killAndStart(org, workspace.id)
    await page.goto(at(org, workspace, await newChat()))
    await writes(page, 'Task own')
    await isDone(page, 'own')
    expect(offered.own).toEqual([])
    await page.locator('[data-composer-sources] button').first().click()
    await expect(page.getByText(en('selectors.sources.noSourcesConfigured')).first()).toBeVisible()
    await expect(page.locator('[data-source-computer]')).toHaveCount(0)
  })

  test('@slow two computers, a folder that was moved, a file of 2 GB, a minute without a network in the workspace, and a workspace that sleeps', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(480_000)
    const desk = await ownComputer(org, org.owner.email, { 'Numbers/budget.csv': BUDGET, 'Films/readme.txt': 'the word is heron\n' })
    const laptop = await ownComputer(org, org.owner.email, { 'Travel/plan.txt': 'Lisbon\n' })
    computers.push(desk, laptop)
    const film = join(desk.home, 'Films/film.raw')
    writeFileSync(film, 'start\n')
    truncateSync(film, 2 * 1024 ** 3)
    const on = (computer: OwnComputer, path: string) => join(computer.home, path)
    /** Both have the name of this machine: what `computer_folders` calls the one with this folder. */
    const named = (computer: OwnComputer, path: string) => (said: string[]) => ({
      path: on(computer, path), computer: /^"(.*)" \(/.exec(said.find((one) => one.includes('Commands: '))!.split('\n\n').find((one) => one.includes(computer.home))!)![1]!,
    })
    const { heard, workspace, newChat } = await prepare(page, org, {
      both: [
        ['computer_read', { path: on(desk, 'Numbers/budget.csv') }], ['computer_folders', {}], ['computer_read', named(desk, 'Numbers/budget.csv')], ['computer_read', named(laptop, 'Travel/plan.txt')],
        ['computer_read', (said) => ({ ...named(laptop, '')(said), path: on(desk, 'Numbers/budget.csv') })],
      ],
      big: [['computer_folders', {}], ['computer_read', named(desk, 'Films/film.raw')], ['computer_search', (said) => ({ words: 'heron', computer: named(desk, '')(said).computer })], ['computer_list', named(desk, 'Films')]],
      moved: [['computer_folders', {}], ['computer_read', named(desk, 'Numbers/budget.csv')], ['computer_read', named(desk, 'Elsewhere/budget.csv')]],
      cut: [['computer_folders', {}], ['computer_run', (said) => ({ command: 'echo begun >> times.txt; sleep 15; echo ended >> times.txt; echo all done', folder: on(laptop, 'Travel'), computer: named(laptop, '')(said).computer })]],
      slept: [['computer_folders', {}], ['computer_read', named(laptop, 'Travel/plan.txt')]],
    }, { fakeGithub, scriptedModel, consoleGuard })
    await desk.share([{ path: 'Numbers', write: false }, { path: 'Films', write: false }])
    await laptop.share([{ path: 'Travel', write: true }], { mayRun: true })
    await laptop.answers('yes')
    const chat = await newChat()
    await page.goto(at(org, workspace, chat))
    await writes(page, 'Task both')
    await isDone(page, 'both')
    const [which, folders, first, second, mixed] = heard.both!
    expect(which).toContain('Say which computer')
    for (const one of [on(desk, 'Numbers'), on(desk, 'Films'), on(laptop, 'Travel')]) expect(folders).toContain(one)
    expect([first, second]).toEqual([expect.stringContaining(BUDGET), expect.stringContaining('Lisbon')])
    expect(mixed).not.toContain('1200')
    await page.locator('[data-composer-sources] button').first().click()
    await expect(page.locator('[data-source-computer]')).toHaveCount(2)
    await page.keyboard.press('Escape')

    await writes(page, 'Task big')
    await isDone(page, 'big')
    expect(heard.big![1]).toContain('The file has 2147483648 bytes')
    expect(heard.big![2]).toContain('Films/readme.txt:1  the word is heron')
    expect(heard.big![3]).toMatch(/film\.raw \(2(\.0)? GB/)

    renameSync(on(desk, 'Numbers'), on(desk, 'Elsewhere'))
    await writes(page, 'Task moved')
    await isDone(page, 'moved')
    expect(heard.moved![0]).toContain(`${on(desk, 'Numbers')} (not there now: moved, or its drive is not connected)`)
    expect(heard.moved![1]).toContain('is not there any more')
    expect(heard.moved![2]).toContain('Refused')

    // The workspace has no network while the command runs: it ran once, and the chat hears how it ended, or that the line broke
    await writes(page, 'Task cut')
    await expect.poll(() => existsSync(on(laptop, 'Travel/times.txt')), { timeout: 90_000 }).toBe(true)
    await page.goto('about:blank')
    await withoutNetwork(workspace.id, () => new Promise((resolve) => setTimeout(resolve, 60_000)))
    await page.goto(at(org, workspace, chat))
    await isDone(page, 'cut')
    expect(heard.cut![1]).toMatch(/all done|The line to the computer broke/)
    expect(readFileSync(on(laptop, 'Travel/times.txt'), 'utf8')).toBe('begun\nended\n')

    const params = { orgId: org.id, workspaceId: workspace.id }
    for (const [does, state] of [['workspaces.stop', 'stopped'], ['workspaces.start', 'running']] as const) {
      await asOwner(org, (c) => c.call(does, { params }))
      await expect.poll(async () => (await asOwner(org, (c) => c.call('workspaces.get', { params }))).workspace.state, { timeout: 120_000 }).toBe(state)
    }
    await page.goto(at(org, workspace, chat))
    await writes(page, 'Task slept')
    await isDone(page, 'slept')
    expect(heard.slept!.join()).toContain('Lisbon')
  })
})
