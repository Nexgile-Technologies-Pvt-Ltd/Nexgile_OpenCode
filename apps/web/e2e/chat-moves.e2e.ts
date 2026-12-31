/**
 * CLI-5: a chat of the own computer goes on in a real workspace, on the local stack with runner containers
 * (`NEXGILE_DEV_RUNNERS=provider`) and the fake GitLab (`--gitlab=fake`); it skips without either. `cloud.handoff` is turned on
 * for the test's organisation only. The computer's side is the desktop app's engine and its real SessionManager, as a program of
 * its own (`packages/server-core/src/chat-moves/__tests__/move-program.ts`); its window is `apps/electron/e2e/chat-to-cloud.e2e.ts`.
 *
 * - A chat with 400 steps, five files, two commits that are not pushed, three changed files and a film of 20 MB: it is there in
 *   under a minute, `git status` and `git log` say the same as on the computer, the words name the workspace's folder, the agent
 *   reads once where it is now, the ignored files and the key stayed, and nothing was pushed to the Git host.
 * - A chat with a folder without Git goes on in a folder of its own.
 */
import { spawn, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ChatMoveMark } from '@nexgile/core/types'
import type { MoveLook } from '@nexgile/shared/chat-moves/types'
import type { MoveTargets, MoveUnderWay } from '@nexgile/shared/chat-moves/to-cloud'
import { autoModeVerdict, lastMessageRole, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expect, test } from './support/fixtures.ts'
import { FAKE_GITLAB_PROJECT, fakeGitlabAnswers, fakeGitlabFiles, fakeGitlabToken, NEEDS_FAKE_GITLAB } from './support/gitlab.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, hasTools } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { asOwner, deleteWorkspaces, runnerCall, trustAndOpen } from './support/workspace.ts'

const PROGRAM = fileURLToPath(new URL('../../../packages/server-core/src/chat-moves/__tests__/move-program.ts', import.meta.url))
const KEY = `sk_live_${'a1B2c3D4'.repeat(3)}`
const MOVED_WITHIN_MS = 60_000

interface Sent { look: MoveLook; targets: MoveTargets; move: MoveUnderWay; ms: number; marks: ChatMoveMark[] }

/** A computer: its home, its Git with the fake GitLab's certificate and token, and the desktop app's engine. */
function computer() {
  const home = mkdtempSync(join(tmpdir(), 'nexgile-e2e-computer-'))
  const settings: Record<string, string> = {
    'http.sslCAInfo': fakeGitlabFiles().certFile,
    'http.extraHeader': `Authorization: Basic ${Buffer.from(`oauth2:${fakeGitlabToken()}`).toString('base64')}`,
    'user.name': 'Olivia Owner', 'user.email': 'owner@acme.test', 'init.defaultBranch': 'main',
  }
  const env: Record<string, string> = {
    PATH: process.env.PATH!, HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', NO_PROXY: 'localhost,127.0.0.1',
    GIT_CONFIG_COUNT: String(Object.keys(settings).length),
    ...Object.fromEntries(Object.entries(settings).flatMap(([key, value], i) => [[`GIT_CONFIG_KEY_${i}`, key], [`GIT_CONFIG_VALUE_${i}`, value]])),
  }
  const git = (folder: string, ...args: string[]) => execFileSync('git', ['-C', folder, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const put = (folder: string, path: string, content: string | Buffer) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), content)
  }
  const app = (mode: 'make' | 'send', more: Record<string, unknown>, token = '') => new Promise<unknown>((resolve, reject) => {
    const base = join(home, 'desktop')
    const child = spawn('bun', [PROGRAM, mode, JSON.stringify({ base, ...more })], { env: { ...env, NEXGILE_CONFIG_DIR: join(base, 'settings'), CHAT_MOVE_TOKEN: token }, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let errors = ''
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { errors += chunk })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(JSON.parse(out.trimEnd().split('\n').at(-1)!))
      else reject(new Error(`the desktop app's program ended with ${code}: ${errors.slice(-1_500)}`))
    })
  })
  return { home, git, put, app }
}

/** 400 steps, some of them with paths of the computer. */
function conversation(cue: string) {
  const attachments = Array.from({ length: 5 }, (_, i) => ({ id: `a${i}`, type: 'text', name: `file ${i}.txt`, mimeType: 'text/plain', size: 13, storedPath: `<chat>/attachments/file ${i}.txt` }))
  return [
    { id: 'm-0', type: 'user', content: `${cue} Look at <folder>/README.md.`, timestamp: 1_000, attachments },
    ...Array.from({ length: 400 }, (_, i) => ({ id: `t-${i}`, type: 'tool', content: '', toolName: 'Read', toolUseId: `u${i}`, toolInput: { file_path: '<folder>/README.md' }, toolResult: `line ${i} of <folder>/README.md`, toolStatus: 'completed', timestamp: 1_001 + i, turnId: 'x' })),
    { id: 'm-end', type: 'assistant', content: 'The voucher is counted in <folder>/src/voucher.ts now.', timestamp: 2_000 },
  ]
}

let fakeGitlab = false
test.beforeAll(async () => {
  fakeGitlab = await fakeGitlabAnswers()
})

test.describe('a chat of the own computer goes on in a workspace @gitlab', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('400 steps, two commits that are not pushed, three changed files and 20 MB are there within a minute, and the agent goes on with them', async ({ page, org, scriptedModel }) => {
    test.skip(!fakeGitlab, NEEDS_FAKE_GITLAB)
    test.setTimeout(420_000)
    const hex = randomBytes(4).toString('hex')
    const cue = `Why is the total ${hex} wrong with a voucher?`
    const bodies: string[] = []
    const results: string[] = []
    const model = await scriptedModel((body: unknown): FakeTurn | undefined => {
      if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
      if (askedBy(body) !== 'chat' || !hasTools(body)) return undefined
      bodies.push(JSON.stringify(body))
      if (lastMessageRole(body) === 'user') return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command: 'git status --porcelain && echo == && git log --format=%H:%s && echo == && ls -A && echo == && pwd' } }] }
      results.push(toolResultTexts(body).at(-1) ?? '')
      return { content: 'I looked at the folder here.' }
    }, { reply: 'Ready.' })
    const { home, git, put, app } = computer()
    try {
      await setFlag('cloud.handoff', '--allow-org', org.slug)
      const { workspace, token } = await asOwner(org, async (client) => {
        const { repositories } = await client.call('git.connections.create', { params: { orgId: org.id }, body: { provider: 'gitlab', baseUrl: stack.fakeGitlab, token: fakeGitlabToken(), label: 'Fake GitLab' } })
        const { workspace } = await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'shop', repositoryIds: [repositories.find(one => one.fullName === FAKE_GITLAB_PROJECT)!.id] } })
        await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } })).workspace.state, { timeout: 120_000, intervals: [500, 1_000] }).toBe('running')
        const { token } = await client.call('me.apiTokens.create', { params: { orgId: org.id }, body: { name: 'desktop', scopes: ['workspaces:write'], expiresInDays: 1 } })
        return { workspace, token }
      })
      await page.goto(`/o/${org.slug}/agents/w/${workspace.id}`)
      await trustAndOpen(page, model)

      // The work of the computer
      const folder = join(home, 'code', 'shop demo')
      mkdirSync(dirname(folder), { recursive: true })
      git(home, 'clone', '-q', `${stack.fakeGitlab}/${FAKE_GITLAB_PROJECT}.git`, folder)
      // A runner container reaches the fake at another name, and its checkout has that one
      git(folder, 'remote', 'add', 'container', `${stack.fakeGitlab.replace('//localhost', '//host.docker.internal')}/${FAKE_GITLAB_PROJECT}.git`)
      const onHost = git(folder, 'ls-remote', 'origin')
      git(folder, 'switch', '-qc', `voucher-${hex}`)
      for (const step of [1, 2]) {
        put(folder, 'src/voucher.ts', `export const voucher = ${step}\n`)
        git(folder, 'add', '-A')
        git(folder, 'commit', '-qm', `Voucher, step ${step}`)
      }
      appendFileSync(join(folder, 'src/voucher.ts'), '// three\n')
      put(folder, 'film.bin', randomBytes(20 * 1024 * 1024))
      put(folder, 'test/pay.ts', `test('pays', () => {})\nconst key = '${KEY}'\n`)
      appendFileSync(join(folder, '.git/info/exclude'), '.env\nnode_modules\n')
      put(folder, '.env', 'TOKEN=only-here\n')
      put(folder, 'node_modules/a/index.js', '1\n')
      const status = git(folder, 'status', '--porcelain')
      expect(status.trimEnd().split('\n')).toHaveLength(3)

      const { chatId } = await app('make', { folder, messages: conversation(cue), localSource: 'Notes of the shop' }) as { chatId: string }
      const target = { orgId: org.id, orgSlug: org.slug, organisation: org.name, workspaceId: workspace.id, workspace: 'shop' }
      const sent = await app('send', { chatId, cloud: { address: stack.web, target, keys: 'leave' } }, token) as Sent
      test.info().annotations.push({ type: 'the move of 20 MB', description: `${sent.ms} ms, ${sent.move.bytes} bytes` })
      expect(sent.move, JSON.stringify(sent.move)).toMatchObject({ step: 'done', problem: null })
      expect(sent.move.bytes).toBeGreaterThan(20 * 1024 * 1024)
      expect(sent.ms).toBeLessThan(MOVED_WITHIN_MS)
      expect(sent.look.keys.map(key => key.path)).toEqual(['test/pay.ts'])
      // Its source runs on the computer: that is said before, and the agent hears it there
      expect(sent.look.lacks.sources).toMatchObject([{ name: 'Notes of the shop', why: 'local' }])
      expect(sent.targets).toMatchObject({ state: 'ok', organisations: [{ workspaces: [{ id: workspace.id, hasRepository: true }], repository: FAKE_GITLAB_PROJECT }] })
      expect(sent.marks).toMatchObject([{ way: 'out', lastMessageId: 'm-end', other: { side: 'cloud', address: sent.move.url } }])
      // Nothing changed on the computer, nothing was pushed, and nothing is left of the way
      expect(git(folder, 'status', '--porcelain')).toBe(status)
      expect(git(folder, 'ls-remote', 'origin')).toBe(onHost)
      expect(readdirSync(join(home, 'desktop', 'chat-moves'))).toEqual([])

      // The page that the link opens
      await page.goto(sent.move.url!)
      await expect(page.getByText(cue, { exact: false }).filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 })
      await expect(page.getByTestId('chat-move')).toContainText(en('chat.toCloud.card.in.computer', { time: '' }).split(',')[0]!)
      const answer = page.getByText('The voucher is counted in', { exact: false }).filter({ visible: true }).first()
      await expect(answer).toBeVisible()
      await expect(answer).not.toContainText(home)
      await page.screenshot({ path: test.info().outputPath('arrived.png') })

      // The agent goes on there: it is told once where it is, and finds the same work
      const words = page.locator('[contenteditable="true"], textarea').filter({ visible: true }).last()
      await words.fill('Go on.')
      await words.press('Enter')
      await expect(page.getByText('I looked at the folder here.').filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 })
      expect(bodies[0]!.split('<chat_moved>')).toHaveLength(2)
      expect(bodies[0]!).toContain('It goes on here, in a cloud workspace')
      expect(bodies[0]!).toContain('These sources are not connected here: ')
      expect(bodies[0]!).toContain('Notes of the shop')
      for (const secret of [KEY, 'only-here']) expect(bodies.join('\n')).not.toContain(secret)
      expect(bodies[0]!).not.toContain(home)
      const [here, log, files, place] = results[0]!.split('==').map(part => part.trim())
      expect(log).toBe(git(folder, 'log', '--format=%H:%s').trim())
      // Without the file with the key, which stayed
      expect(here).toBe(status.trim().split('\n').filter(line => !line.includes('test/')).join('\n'))
      expect(files!.split('\n')).toEqual(expect.arrayContaining(['film.bin', 'src']))
      for (const stayed of ['.env', 'node_modules', 'test']) expect(files!.split('\n')).not.toContain(stayed)
      // A folder of its own beside the workspace's checkout, as a thread has one
      expect(place).toContain('/worktrees/')
      expect(place).toContain(`voucher-${hex}`)

      // Once nobody trusts the repository, the chat's own folder is not trusted either: the chat asks about the repository
      const there = { orgId: org.id, workspaceId: workspace.id }
      const workspaceStatus = await runnerCall(page, there, 'cloud-workspace:get-status', []) as { result: { repositories: Array<{ path: string }> } }
      await runnerCall(page, there, 'cloud-workspace:untrust-repository', [workspaceStatus.result.repositories[0]!.path])
      await page.goto(sent.move.url!)
      const question = page.getByRole('region', { name: en('chat.repositoryTrust.plainTitle', { repository: FAKE_GITLAB_PROJECT }) })
      await expect(question).toBeVisible({ timeout: 60_000 })
      await question.getByRole('button', { name: en('chat.repositoryTrust.allow'), exact: true }).click()
      await expect(question).toHaveCount(0)
      await expect(page.getByTestId('folder-trust-banner')).toHaveCount(0)

      // A folder without Git, in a chat of its own
      const notes = join(home, 'notes')
      put(notes, 'offer.md', `# Offer ${hex}\n`)
      const other = await app('make', { folder: notes, messages: [{ id: 'n-1', type: 'user', content: `Write the offer ${hex}.`, timestamp: 1 }, { id: 'n-2', type: 'assistant', content: 'Written in <folder>/offer.md.', timestamp: 2 }] }) as { chatId: string }
      const second = await app('send', { chatId: other.chatId, cloud: { address: stack.web, target, keys: 'leave' } }, token) as Sent
      expect(second.move, JSON.stringify(second.move)).toMatchObject({ step: 'done', problem: null })
      await page.goto(second.move.url!)
      await expect(page.getByText(`Write the offer ${hex}.`).filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 })
      await expect(page.getByText('/offer.md', { exact: false }).filter({ visible: true }).first()).toBeVisible()
    } finally {
      rmSync(home, { recursive: true, force: true })
      await deleteWorkspaces(org).catch(() => {})
    }
  })
})
