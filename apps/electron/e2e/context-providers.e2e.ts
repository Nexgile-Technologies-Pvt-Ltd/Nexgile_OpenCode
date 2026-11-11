/**
 * Issue #56: `#folder` (KR-53), `#git diff` (KR-54), `#url` (KR-57) and `#repository` (KR-59)
 * context providers in the composer. Each token adds its context to the message the model
 * receives and shows as a chip (collapsed badge) in the transcript.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer } from './support/setup'

const REPLY = 'Thanks, I read the context.'
const PROJECT = 'Widget repo'

let llm: FakeLlmServer
let web: Server
let webOrigin: string
let repo: string

/** The session's chat turns (not the connection check or the background title request). */
function chatRequests() {
  return llm.requests.filter(r => r.body?.stream === true && !lastUserText(r.body).startsWith('What topic'))
}

function gitIn(dir: string, ...args: string[]): void {
  execFileSync('git', ['-C', dir, '-c', 'user.name=E2E', '-c', 'user.email=e2e@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })

  // A small repository with one uncommitted edit.
  repo = mkdtempSync(join(tmpdir(), 'nexgile-e2e-repo-'))
  mkdirSync(join(repo, 'src', 'widgets'), { recursive: true })
  writeFileSync(join(repo, 'README.md'), '# Widget repo\n\nBuilds widgets.\n')
  writeFileSync(join(repo, 'src', 'index.ts'), 'export const answer = 41\n')
  writeFileSync(join(repo, 'src', 'widgets', 'spring.ts'), 'export const springRate = 7\n')
  gitIn(repo, 'init', '-q', '-b', 'main')
  gitIn(repo, 'add', '.')
  gitIn(repo, 'commit', '-q', '-m', 'Add widgets')
  writeFileSync(join(repo, 'src', 'index.ts'), 'export const answer = 42\n')

  // A web page for #url.
  web = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<html><head><title>Widget Guide</title></head><body><nav>menu</nav><main><h1>Widget Guide</h1><p>Every widget needs a spring.</p></main></body></html>')
  })
  await new Promise<void>(done => web.listen(0, '127.0.0.1', done))
  webOrigin = `http://127.0.0.1:${(web.address() as AddressInfo).port}`
})

test.afterEach(async () => {
  await llm.close()
  await new Promise(done => web.close(done))
  rmSync(repo, { recursive: true, force: true })
})

test('#git diff, #repository, #url and #folder add their context to the message', async ({ launch }) => {
  const running = await launch()
  const { window } = running
  await completeOnboardingWithFakeLlm(window, llm)

  // A project whose working directory is the repository; its sessions start there.
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: 'New project' }).first().click()
  await window.getByRole('button', { name: /^Start from scratch/ }).click()
  await window.getByPlaceholder('Project name').fill(PROJECT)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await window.getByRole('button', { name: 'Settings', exact: true }).last().click()
  await window.getByPlaceholder('/absolute/path/to/folder').fill(repo)
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await window.getByRole('button', { name: 'Sessions', exact: true }).click()
  // A new project opens on its Chat while Threads is on (THR-02): sessions are on the Sessions tab.
  await window.getByTestId('project-tabs').getByRole('button', { name: 'Sessions', exact: true }).click()
  await window.getByRole('button', { name: `New session in ${PROJECT}` }).click()

  // The # menu offers the providers; picking "git diff" inserts the token.
  await composer(window).click()
  await window.keyboard.type('Review #gi')
  const option = window.getByRole('option', { name: /git diff/ })
  await expect(option).toBeVisible()
  await expect(option).toContainText('uncommitted git changes')
  await option.click()
  await window.keyboard.type(`against #repository, the guide #url ${webOrigin}/guide and #folder src/widgets`)
  await window.getByRole('button', { name: 'Send message' }).click()

  await expect(window.getByText(REPLY).first()).toBeVisible({ timeout: 90_000 })

  // What the model received: the prompt plus one <context> block per token.
  const request = chatRequests().find(r => lastUserText(r.body).includes('Review #git diff against'))
  expect(request, 'the chat request').toBeDefined()
  const sent = lastUserText(request!.body)
  expect(sent).toContain(`<context provider="git" repository="${repo}" language="diff">`)
  expect(sent).toContain('-export const answer = 41')
  expect(sent).toContain('+export const answer = 42')
  expect(sent).toContain(`<context provider="repository" repository="${repo}">`)
  expect(sent).toContain('Recent commits:')
  expect(sent).toContain('src/widgets/spring.ts')
  expect(sent).toContain('# Widget repo')
  expect(sent).toContain(`<context provider="url" url="${webOrigin}/guide" title="Widget Guide">`)
  expect(sent).toContain('Every widget needs a spring.')
  expect(sent).not.toContain('menu')
  expect(sent).toContain(`<context provider="folder" path="${join(repo, 'src', 'widgets')}">`)
  expect(sent).toContain('--- spring.ts ---\nexport const springRate = 7')

  // The transcript shows short chips instead of the raw blocks.
  await expect(window.getByText('git diff (1 file)').first()).toBeVisible()
  await expect(window.getByText(`${repo.split(/[\\/]/).pop()} repository`).first()).toBeVisible()
  await expect(window.getByText('Widget Guide').first()).toBeVisible()
  await expect(window.getByText('widgets/ (1 file)').first()).toBeVisible()

  // A provider that can't resolve says why and the message still goes out.
  await composer(window).click()
  await window.keyboard.type('And #url http://127.0.0.1:9/nothing-here please')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByText("Couldn't add #url http://127.0.0.1:9/nothing-here", { exact: false })).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => chatRequests().some(r => lastUserText(r.body).includes('And #url http://127.0.0.1:9/nothing-here please'))).toBe(true)

  expect(running.pageErrors).toEqual([])
})

test('#folder, #repository and #git diff never send files .nexgileignore excludes (QA 2026-11-10 item 1)', async ({ launch }) => {
  const SECRET = 'QA-SECRET-VALUE-12345'
  writeFileSync(join(repo, '.nexgileignore'), 'secret/**\n')
  mkdirSync(join(repo, 'secret'), { recursive: true })
  writeFileSync(join(repo, 'secret', 'key.txt'), `${SECRET}\n`)
  gitIn(repo, 'add', '.nexgileignore', 'secret')
  gitIn(repo, 'commit', '-q', '-m', 'Add secret')
  // An uncommitted change to the ignored file and a new ignored file
  writeFileSync(join(repo, 'secret', 'key.txt'), `${SECRET} rotated\n`)
  writeFileSync(join(repo, 'secret', 'new.txt'), `${SECRET} new\n`)

  const running = await launch()
  const { window } = running
  await completeOnboardingWithFakeLlm(window, llm)

  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: 'New project' }).first().click()
  await window.getByRole('button', { name: /^Start from scratch/ }).click()
  await window.getByPlaceholder('Project name').fill(PROJECT)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await window.getByRole('button', { name: 'Settings', exact: true }).last().click()
  await window.getByPlaceholder('/absolute/path/to/folder').fill(repo)
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await window.getByRole('button', { name: 'Sessions', exact: true }).click()
  // A new project opens on its Chat while Threads is on (THR-02): sessions are on the Sessions tab.
  await window.getByTestId('project-tabs').getByRole('button', { name: 'Sessions', exact: true }).click()
  await window.getByRole('button', { name: `New session in ${PROJECT}` }).click()

  // The QA repro: #folder secret is refused and says why; the message still goes out.
  await composer(window).click()
  await window.keyboard.type('Summarize #folder secret please')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByText('excluded by the agent ignore files', { exact: false }).first()).toBeVisible({ timeout: 30_000 })
  await expect(window.getByText(REPLY).first()).toBeVisible({ timeout: 90_000 })

  // #repository and #git diff leave the ignored files out.
  await composer(window).click()
  await window.keyboard.type('Review #repository and #git diff now')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect.poll(() => chatRequests().some(r => lastUserText(r.body).includes('Review #repository and #git diff now')), { timeout: 90_000 }).toBe(true)

  const sent = chatRequests().map(r => lastUserText(r.body)).join('\n')
  expect(sent).toContain('Summarize #folder secret please')
  expect(sent).toContain(`<context provider="repository" repository="${repo}">`)
  expect(sent).toContain('src/widgets/spring.ts')
  expect(sent).toContain('+export const answer = 42')
  expect(sent).not.toContain(SECRET)
  expect(sent).not.toContain('secret/key.txt')
  expect(sent).not.toContain('secret/new.txt')
  expect(sent).toContain('left out: excluded by the agent ignore files')
  // Nothing in the whole request log either (titles, connection checks)
  expect(JSON.stringify(llm.requests)).not.toContain(SECRET)

  expect(running.pageErrors).toEqual([])
})

test('#current, #code and Ctrl/Cmd+L never send an open file .nexgileignore excludes (QA 2026-11-10 item 1)', async ({ launch }) => {
  const SECRET = 'QA-SECRET-VALUE-12345'
  const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
  writeFileSync(join(repo, '.nexgileignore'), 'secret/**\n')
  mkdirSync(join(repo, 'secret'), { recursive: true })
  writeFileSync(join(repo, 'secret', 'key.txt'), `${SECRET}\nsecond line\n`)

  const running = await launch()
  const { window } = running
  await completeOnboardingWithFakeLlm(window, llm)
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: 'New project' }).first().click()
  await window.getByRole('button', { name: /^Start from scratch/ }).click()
  await window.getByPlaceholder('Project name').fill(PROJECT)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await window.getByRole('button', { name: 'Settings', exact: true }).last().click()
  await window.getByPlaceholder('/absolute/path/to/folder').fill(repo)
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await window.getByRole('button', { name: 'Sessions', exact: true }).click()
  // A new project opens on its Chat while Threads is on (THR-02): sessions are on the Sessions tab.
  await window.getByTestId('project-tabs').getByRole('button', { name: 'Sessions', exact: true }).click()
  await window.getByRole('button', { name: `New session in ${PROJECT}` }).click()

  // Open the ignored file in the editor (the user may look at it; the model may not).
  await window.keyboard.press(`${MOD}+P`)
  await window.keyboard.type('key.txt')
  await window.getByRole('listbox', { name: 'Files' }).getByRole('option').first().click()
  const workbench = window.getByTestId('workbench')
  await expect(workbench.getByRole('tab', { name: /key\.txt/ })).toHaveAttribute('aria-selected', 'true')

  // #current and #code (with a selection) are refused, naming the rule; the message still goes.
  await workbench.locator('.view-line').first().click()
  await window.keyboard.press('Home')
  await window.keyboard.press('Shift+End')
  await composer(window).click()
  await window.keyboard.type('Summarize #current and #code please')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByText('key.txt is excluded by .nexgileignore (pattern secret/**)', { exact: false }).first()).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => chatRequests().some(r => lastUserText(r.body).includes('Summarize #current and #code please')), { timeout: 90_000 }).toBe(true)

  // Ctrl/Cmd+L adds the selection as a chip; it is dropped when sending.
  await workbench.locator('.view-line').first().click()
  await window.keyboard.press('Home')
  await window.keyboard.press('Shift+End')
  await window.keyboard.press(`${MOD}+l`)
  await expect(window.getByTestId('chat-context-chip')).toHaveText(/key\.txt:1/)
  await window.keyboard.type('What is this line?')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect.poll(() => chatRequests().some(r => lastUserText(r.body).includes('What is this line?')), { timeout: 90_000 }).toBe(true)

  expect(JSON.stringify(llm.requests)).not.toContain(SECRET)
  expect(running.pageErrors).toEqual([])
})
