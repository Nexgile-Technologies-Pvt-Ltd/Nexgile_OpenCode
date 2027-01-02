/**
 * CLI-6: a chat of a workspace goes on at the person's computer, on the local stack with runner containers (`NEXGILE_DEV_RUNNERS=provider`); it skips
 * without them. `cloud.handoff` is turned on for the test's organisation only. The computer is the desktop app's engine with its real SessionManager, as a
 * program (`support/computer.ts`); its window is `apps/electron/e2e/chat-from-cloud.e2e.ts`.
 *
 * - Out and back three times (with the fake GitLab, `--gitlab=fake`): one chat on each side, every step once and in order, and no commit and no change is lost.
 * - A chat that began in the workspace: the question in the browser with its link, its branch and its file, in light and dark, at 390 pixels, while the
 *   platform is slow and when it fails; nobody who may only look is offered it; it comes to a computer that never saw it.
 * - With the switch off nothing of it is there.
 */
import { randomBytes } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Page } from '@playwright/test'
import type { ChatMoveMark } from '@nexgile/core/types'
import type { ComingChat, PlaceHere, ToComputerLook } from '@nexgile/shared/chat-moves/to-computer'
import type { MoveUnderWay } from '@nexgile/shared/chat-moves/to-cloud'
import { savedAt } from './support/downloads.ts'
import { autoModeVerdict, lastMessageRole, offeredToolName, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { onlyOf } from './support/all-work.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { allowClipboard } from './support/clipboard.ts'
import { computer, conversation } from './support/computer.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { FAKE_GITLAB_PROJECT, fakeGitlabAnswers, fakeGitlabToken, NEEDS_FAKE_GITLAB } from './support/gitlab.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, hasTools } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { stack } from './support/stack.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, runnerCall, trustAndOpen } from './support/workspace.ts'

interface Shown { messages: Array<{ id: string; role: string; content: string }>; moves: ChatMoveMark[]; workingDirectory: string; waits: string[] }
interface Brought { look: ToComputerLook; place: PlaceHere | null; coming: ComingChat; ms: number; chat: Shown }

const button = (page: Page) => page.getByTestId('chat-to-computer-button')
const question = (page: Page) => page.getByTestId('to-computer-question')
/** The menu of the open chat: a workstream in the side bar has one of the same kind before it. */
const actions = (page: Page) => page.getByRole('button', { name: /^Actions for/ }).filter({ visible: true }).last()
const words = (page: Page) => page.locator('[contenteditable="true"], textarea').filter({ visible: true }).last()
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const tokenOf = (org: TestOrg): Promise<string> => asOwner(org, async client => (await client.call('me.apiTokens.create', { params: { orgId: org.id }, body: { name: 'desktop', scopes: ['workspaces:write'], expiresInDays: 1 } })).token)

/** The agent runs `command(what was said)`, and answers. */
const agent = (command: (said: string) => string) => (body: unknown): FakeTurn | undefined => {
  if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
  if (askedBy(body) !== 'chat' || !hasTools(body)) return undefined
  const said = [...JSON.stringify(body).matchAll(/Cloud round (\w+)\./g)].at(-1)?.[1] ?? ''
  if (lastMessageRole(body) === 'user') return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command: command(said) } }] }
  return { content: `Done in the cloud: ${said}.` }
}

test.describe('a chat of a workspace goes on at the computer', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  // The number beside All work is of all organisations of the person: the other ones of the test people do not have the switch
  test.beforeEach(({ page, org }) => onlyOf(page, org))
  test.afterEach(async ({ org }) => { await deleteWorkspaces(org).catch(() => {}) })

  test('out and back three times: one chat, every step once and in order, and no change is lost @gitlab', async ({ page, org, scriptedModel }) => {
    test.skip(!await fakeGitlabAnswers(), NEEDS_FAKE_GITLAB)
    test.setTimeout(600_000)
    const hex = randomBytes(4).toString('hex')
    const model = await scriptedModel(agent(round => `printf 'cloud ${round}\\n' >> rounds.txt && git add -A && git -c user.name=Agent -c user.email=agent@example.test commit -qm "Cloud ${round}" && printf 'open in the cloud ${round}\\n' >> open.txt`), { reply: 'Ready.' })
    const { home, git, put, app } = computer()
    try {
      await setFlag('cloud.handoff', '--allow-org', org.slug)
      const workspace = await asOwner(org, async (client) => {
        const { repositories } = await client.call('git.connections.create', { params: { orgId: org.id }, body: { provider: 'gitlab', baseUrl: stack.fakeGitlab, token: fakeGitlabToken(), label: 'Fake GitLab' } })
        const { workspace } = await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'shop', repositoryIds: [repositories.find(one => one.fullName === FAKE_GITLAB_PROJECT)!.id] } })
        await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } })).workspace.state, { timeout: 120_000, intervals: [500, 1_000] }).toBe('running')
        return workspace
      })
      const token = await tokenOf(org)
      await page.goto(`/o/${org.slug}/agents/w/${workspace.id}`)
      await trustAndOpen(page, model)

      const folder = join(home, 'code', 'shop demo')
      mkdirSync(dirname(folder), { recursive: true })
      git(home, 'clone', '-q', `${stack.fakeGitlab}/${FAKE_GITLAB_PROJECT}.git`, folder)
      git(folder, 'remote', 'add', 'container', `${stack.fakeGitlab.replace('//localhost', '//host.docker.internal')}/${FAKE_GITLAB_PROJECT}.git`)
      git(folder, 'switch', '-qc', `voucher-${hex}`)
      put(folder, 'src/voucher.ts', 'export const voucher = 1\n')
      git(folder, 'add', '-A')
      git(folder, 'commit', '-qm', 'Voucher')
      // Open work, which goes along and stays here as it is
      appendFileSync(join(folder, 'src/voucher.ts'), '// open at home\n')
      const status = git(folder, 'status', '--porcelain')

      const { chatId } = await app('make', { folder, messages: conversation(`Why is the total ${hex} wrong?`) }) as { chatId: string }
      const target = { orgId: org.id, orgSlug: org.slug, organisation: org.name, workspaceId: workspace.id, workspace: 'shop' }
      const there = { orgId: org.id, workspaceId: workspace.id }
      const cloudChats = new Set<string>()
      let last: Brought | undefined
      for (const round of [1, 2, 3]) {
        const sent = await app('send', { chatId, cloud: { address: stack.web, target, keys: 'send' } }, token) as { move: MoveUnderWay }
        expect(sent.move, JSON.stringify(sent.move)).toMatchObject({ step: 'done', problem: null })
        const cloudChat = decodeURIComponent(new URL(sent.move.url!).searchParams.get('route')!).split('/').at(-1)!
        cloudChats.add(cloudChat)
        await page.goto(sent.move.url!)
        await expect(page.getByTestId('chat-move').last()).toContainText(en(`chat.toCloud.card.in.computer${round > 1 ? 'Back' : ''}`, { time: '' }).split(',')[0]!, { timeout: 60_000 })
        await words(page).fill(`Cloud round r${round}.`)
        await words(page).press('Enter')
        await expect(page.getByText(`Done in the cloud: r${round}.`).filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 })

        last = await app('bring', { bring: { chat: { address: stack.web, organisation: org.slug, workspaceId: workspace.id, chatId: cloudChat }, organisation: { id: org.id, name: org.name } } }, token) as Brought
        test.info().annotations.push({ type: `the way back ${round}`, description: `${last.ms} ms, ${last.coming.bytes} bytes` })
        expect(last.coming, JSON.stringify(last.coming)).toMatchObject({ step: 'done', problem: null, here: { sessionId: chatId, comesAs: 'first', differs: 0 } })
        expect(last.look.comesAs).toEqual({ kind: 'first', name: 'Why is the total wrong?' })
        // First beside the person's folder, in which something is open; then in the folder that the chat has, which is clean by then
        expect(last.place!.kind).toBe(round === 1 ? 'beside' : 'in')
        const here = last.coming.here!.folder!
        expect(readFileSync(join(here, 'open.txt'), 'utf8')).toBe(Array.from({ length: round }, (_, i) => `open in the cloud r${i + 1}\n`).join(''))
        // At home: a word in the chat, and a commit
        await app('say', { chatId, messages: [{ id: `home-${round}`, type: 'user', content: `At home ${round}.`, timestamp: Date.now() }, { id: `home-${round}-a`, type: 'assistant', content: `Done at home ${round}.`, timestamp: Date.now() }] })
        put(here, 'home.txt', `home ${round}\n`)
        git(here, 'add', '-A')
        git(here, 'commit', '-qm', `Home ${round}`)
      }

      // One chat on each side
      expect(cloudChats.size).toBe(1)
      const { messages, moves, waits, workingDirectory } = await app('show', { chatId }) as Shown
      const ids = messages.map(message => message.id)
      expect(new Set(ids).size).toBe(ids.length)
      expect(moves.map(move => move.way)).toEqual(['out', 'in', 'out', 'in', 'out', 'in'])
      expect(waits).toEqual([])
      // The 402 steps of the beginning, and then of each round what was said in the cloud and at home, in this order
      expect(ids.slice(0, 402)).toEqual(['m-0', ...Array.from({ length: 400 }, (_, i) => `t-${i}`), 'm-end'])
      const said = messages.slice(402).filter(message => message.role === 'user' || (message.role === 'assistant' && message.content.startsWith('Done'))).map(message => message.content)
      expect(said).toEqual([1, 2, 3].flatMap(round => [`Cloud round r${round}.`, `Done in the cloud: r${round}.`, `At home ${round}.`, `Done at home ${round}.`]))
      expect(messages.slice(402).filter(message => message.role === 'tool')).toHaveLength(3)
      // Every commit once, on one branch
      const log = git(workingDirectory, 'log', '--format=%s').trim().split('\n')
      expect(log.slice(0, 7)).toEqual(['Home 3', 'Cloud r3', 'Home 2', 'Cloud r2', 'Home 1', 'Cloud r1', 'Voucher'])
      expect(readFileSync(join(workingDirectory, 'rounds.txt'), 'utf8')).toBe('cloud r1\ncloud r2\ncloud r3\n')
      expect(readFileSync(join(workingDirectory, 'src/voucher.ts'), 'utf8')).toBe('export const voucher = 1\n// open at home\n')
      expect(workingDirectory).not.toBe(folder)
      // The person's folder was never written to, and nothing was pushed
      expect(git(folder, 'status', '--porcelain')).toBe(status)
      expect(git(folder, 'log', '-1', '--format=%s').trim()).toBe('Voucher')
      const onHost = git(folder, 'ls-remote', 'origin')
      for (const commit of git(workingDirectory, 'log', '-7', '--format=%H').trim().split('\n')) expect(onHost).not.toContain(commit)
      expect(onHost).not.toContain(hex)
      // The chat in the cloud says where it went on, each time
      const cloud = await runnerCall(page, there, 'sessions:getMessages', [[...cloudChats][0]!]) as { result: Shown }
      expect(cloud.result.moves.map(move => move.way)).toEqual(['in', 'out', 'in', 'out', 'in', 'out'])
      const cloudIds = cloud.result.messages.map(message => message.id)
      expect(cloudIds).toEqual(ids.slice(0, ids.indexOf('home-3')))
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  test('a chat that began in the workspace: the question, its link, its branch and its file; then it is at a computer that never saw it', async ({ page, browser, org, fakeGithub, scriptedModel, addMember, signInAs, consoleGuard }) => {
    test.setTimeout(420_000)
    page.setDefaultTimeout(60_000)
    const model = await scriptedModel(agent(() => 'git switch -qc fix/voucher && printf "two\\n" > voucher.txt && git add -A && git -c user.name=Agent -c user.email=agent@example.test commit -qm "Voucher" && printf "open\\n" > open.txt'), { reply: 'Ready.' })
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    await expect.poll(() => new URL(page.url()).searchParams.get('route') ?? '', { timeout: 30_000 }).toContain('/session/')
    await expect(actions(page)).toBeVisible({ timeout: 30_000 })
    await expect(words(page)).toHaveText('')
    await words(page).fill('Cloud round one.')
    await words(page).press('Enter')
    await expect(page.getByText('Done in the cloud: one.').filter({ visible: true }).first()).toBeVisible({ timeout: 90_000 })

    // The switch is off: no button, no entry in the menu, and nobody asks for it
    const asked: string[] = []
    page.on('request', request => { if (request.url().includes('/chat-moves')) asked.push(request.url()) })
    const menu = async () => {
      await actions(page).click()
      await expect(page.getByRole('menuitem', { name: en('sessionMenu.exportMarkdown') }).or(page.getByRole('menuitem', { name: en('sessionMenu.archive') })).first()).toBeVisible()
      return page.getByRole('menuitem', { name: en('chat.toComputer.title') })
    }
    await expect(button(page)).toHaveCount(0)
    await expect(await menu()).toHaveCount(0)
    await page.keyboard.press('Escape')
    expect(asked).toEqual([])
    await setFlag('cloud.handoff', '--allow-org', org.slug)
    await page.reload()

    // From the menu, and from the button
    await expect(button(page)).toBeVisible({ timeout: 60_000 })
    await (await menu()).click()
    await expect(question(page)).toBeVisible()
    // on a busy computer the menu is still fading away, and takes the key for itself
    await expect(page.getByRole('menu')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(question(page)).toHaveCount(0)
    const chatId = decodeURIComponent(new URL(page.url()).searchParams.get('route')!).split('/').at(-1)!

    // The platform is slow, and then it fails: the question is there at once, says it, and tries again
    let answers: 'slow' | 'outdated' | 'real' = 'slow'
    await page.route('**/chat-moves/look', async (route) => {
      if (answers === 'slow') await new Promise(resolve => setTimeout(resolve, 5_000))
      if (answers === 'real') return route.fallback()
      if (answers === 'outdated') return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'conflict', message: 'old', requestId: 'r-1', details: { reason: 'workspace_outdated' } } }) })
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'no' } }) })
    })
    consoleGuard.allow(/500 \(Internal Server Error\)|409 \(Conflict\)/)
    await button(page).click()
    await expect(page.getByTestId('to-computer-open')).toBeVisible()
    await expect(question(page)).toContainText(en('chat.toComputer.looking'))
    await expect(question(page)).toContainText(en('chat.toComputer.problem.folder'), { timeout: 40_000 })
    const again = question(page).getByRole('button', { name: en('chat.toCloud.tryAgain') })
    answers = 'outdated'
    await again.click()
    await expect(question(page)).toContainText(en('chat.toComputer.problem.workspaceOutdated'))
    answers = 'real'
    const branch = page.getByTestId('to-computer-branch')
    // the workspace hears of the switch with its next sign of life, and until then it does not know the question
    await expect(async () => {
      if (await again.isVisible()) await again.click()
      await expect(branch).toContainText('fix/voucher', { timeout: 5_000 })
    }).toPass({ timeout: 90_000 })
    await expect(branch.locator('pre')).toHaveText('git fetch\ngit switch fix/voucher')
    await expect(branch).toContainText(en('cloud.toComputer.onlyThere_one', { count: 1 }))
    await expect(branch).toContainText(en('cloud.toComputer.changedThere_one', { count: 1 }))
    await expect(page.getByTestId('to-computer-open')).toHaveAttribute('href', `nexgilecode://cloud-chat/${org.slug}/${workspace.id}/${chatId}?at=${encodeURIComponent(new URL(stack.web).origin)}`)
    await expect(question(page).getByRole('link', { name: en('cloud.toComputer.install') })).toHaveAttribute('href', /\/download\/$/)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
      await shot(page, `question-${colorScheme}`)
    }
    if (await allowClipboard(page)) {
      await question(page).getByRole('button', { name: en('cloud.toComputer.copyCommands') }).click()
      await expect(question(page).getByRole('button', { name: en('cloud.toComputer.copied') })).toBeVisible()
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('git fetch\ngit switch fix/voucher')
    }
    const [file] = await Promise.all([page.waitForEvent('download'), question(page).getByRole('button', { name: en('cloud.toComputer.saveFile') }).click()])
    expect(file.suggestedFilename()).toMatch(/\.md$/)
    expect(readFileSync(await savedAt(file), 'utf8')).toContain('Cloud round one.')
    await page.keyboard.press('Escape')
    await expect(button(page)).toBeFocused()

    // On a phone: from the menu, nothing is wider than the page
    await page.setViewportSize({ width: 390, height: 844 })
    await actions(page).click()
    await page.getByText(en('chat.toComputer.title')).filter({ visible: true }).last().click()
    await expect(branch).toContainText('fix/voucher', { timeout: 60_000 })
    expect(await sideways(page)).toEqual([])
    await expectNoSeriousViolations(page)
    await shot(page, 'question-390')
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 1280, height: 844 })

    // Victor may only look: no button, no entry, and the route refuses
    const victorId = await addMember(org, 'viewer@acme.test', 'viewer')
    await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId: victorId }, body: { role: 'viewer' } }))
    const context = await browser.newContext({ baseURL: stack.web })
    const victor = await context.newPage()
    const { pathname, search } = new URL(page.url())
    await signInAs(victor, 'viewer@acme.test')
    await victor.goto(`${pathname}${search}`)
    await expect(victor.getByText('Done in the cloud: one.').filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 })
    await expect(button(victor)).toHaveCount(0)
    const refused = await victor.evaluate(async ([orgId, workspaceId, chat]) => (await fetch(`/api/v1/orgs/${orgId}/workspaces/${workspaceId}/chat-moves/look`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chatId: chat }) })).status, [org.id, workspace.id, chatId] as const)
    expect(refused).toBe(403)
    await context.close()

    // A computer without the repository, and without this chat
    const { home, git, app } = computer()
    try {
      const token = await tokenOf(org)
      const brought = await app('bring', { bring: { chat: { address: stack.web, organisation: org.slug, workspaceId: workspace.id, chatId }, organisation: { id: org.id, name: org.name } } }, token) as Brought
      expect(brought.coming, JSON.stringify(brought.coming)).toMatchObject({ step: 'done', here: { comesAs: 'new', branch: 'fix/voucher', differs: 0 } })
      expect(brought.place!.kind).toBe('new')
      expect(brought.chat.messages.filter(message => message.role === 'user').map(message => message.content)).toEqual(['Cloud round one.'])
      const here = brought.coming.here!.folder!
      expect(git(here, 'log', '-1', '--format=%s').trim()).toBe('Voucher')
      expect(git(here, 'status', '--porcelain').trim()).toBe('?? open.txt')
      expect(readFileSync(join(here, 'voucher.txt'), 'utf8')).toBe('two\n')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
    await page.reload()
    await expect(page.getByTestId('chat-move')).toContainText(en('chat.toCloud.card.out.computer', { time: '' }).split(',')[0]!, { timeout: 60_000 })
    await shot(page, 'card')
  })
})
