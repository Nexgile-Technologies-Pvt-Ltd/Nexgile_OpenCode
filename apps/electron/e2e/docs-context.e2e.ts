/**
 * KR-62 (issue #57): `#docs <library>` looks up a library's documentation (the installed
 * copy first, then the package registry) and adds it to the message the model receives.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer } from './support/setup'

const REPLY = 'Got the docs.'
const PROJECT = 'Docs app'

let llm: FakeLlmServer
let registry: Server
let registryUrl: string
let project: string

/** The session's chat turns (not the connection check or the background title request). */
function chatRequests() {
  return llm.requests.filter(r => r.body?.stream === true && !lastUserText(r.body).startsWith('What topic'))
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })

  // A project with one library installed in node_modules.
  project = mkdtempSync(join(tmpdir(), 'nexgile-e2e-docs-'))
  writeFileSync(join(project, 'package.json'), '{"name":"docs-app","dependencies":{"widget-kit":"^2.3.0"}}')
  const kit = join(project, 'node_modules', 'widget-kit')
  mkdirSync(kit, { recursive: true })
  writeFileSync(join(kit, 'package.json'), JSON.stringify({ name: 'widget-kit', version: '2.3.1', description: 'Widgets for apps' }))
  writeFileSync(join(kit, 'README.md'), '# widget-kit\n\nCall `mountWidget(el)` to start a widget.\n')

  // A stand-in npm registry for a library that isn't installed.
  registry = createServer((req, res) => {
    res.writeHead(req.url === '/left-pad' ? 200 : 404, { 'content-type': 'application/json' })
    res.end(req.url === '/left-pad'
      ? JSON.stringify({ name: 'left-pad', 'dist-tags': { latest: '1.3.0' }, readme: '# left-pad\n\nleftPad(str, len) pads on the left.', versions: { '1.3.0': {} } })
      : '{}')
  })
  await new Promise<void>(done => registry.listen(0, '127.0.0.1', done))
  registryUrl = `http://127.0.0.1:${(registry.address() as AddressInfo).port}`
})

test.afterEach(async () => {
  await llm.close()
  await new Promise(done => registry.close(done))
  rmSync(project, { recursive: true, force: true })
})

test('#docs adds the installed library docs and registry docs to the message (KR-62)', async ({ launch }) => {
  const running = await launch({ env: { NEXGILE_DOCS_NPM_REGISTRY: registryUrl } })
  const { window } = running
  await completeOnboardingWithFakeLlm(window, llm)

  // A project session working in the folder where widget-kit is installed.
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: 'New project' }).first().click()
  await window.getByRole('button', { name: /^Start from scratch/ }).click()
  await window.getByPlaceholder('Project name').fill(PROJECT)
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await window.getByRole('button', { name: 'Settings', exact: true }).last().click()
  await window.getByPlaceholder('/absolute/path/to/folder').fill(project)
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await window.getByRole('button', { name: 'Sessions', exact: true }).click()
  // A new project opens on its Chat while Threads is on (THR-02): sessions are on the Sessions tab.
  await window.getByTestId('project-tabs').getByRole('button', { name: 'Sessions', exact: true }).click()
  await window.getByRole('button', { name: `New session in ${PROJECT}` }).click()

  // #docs is offered in the # menu.
  await composer(window).click()
  await window.keyboard.type('How do I use #do')
  const option = window.getByRole('option', { name: /docs/ })
  await expect(option).toContainText('library documentation')
  await option.click()
  await window.keyboard.type('widget-kit with #docs left-pad?')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByText(REPLY).first()).toBeVisible({ timeout: 90_000 })

  const request = chatRequests().find(r => lastUserText(r.body).includes('How do I use #docs widget-kit'))
  expect(request, 'the chat request').toBeDefined()
  const sent = lastUserText(request!.body)
  // The installed copy, at the version the project uses.
  expect(sent).toContain('<context provider="docs" library="widget-kit" version="2.3.1" source="installed">')
  expect(sent).toContain('Call `mountWidget(el)` to start a widget.')
  // Not installed: from the registry.
  expect(sent).toContain('<context provider="docs" library="left-pad" version="1.3.0" source="npm">')
  expect(sent).toContain('leftPad(str, len) pads on the left.')

  // Chips in the transcript.
  await expect(window.getByText('widget-kit 2.3.1 docs').first()).toBeVisible()
  await expect(window.getByText('left-pad 1.3.0 docs').first()).toBeVisible()

  // An unknown library says where it looked.
  await composer(window).click()
  await window.keyboard.type('And #docs no-such-library-xyz')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByText("Couldn't add #docs no-such-library-xyz", { exact: false })).toBeVisible({ timeout: 30_000 })

  expect(running.pageErrors).toEqual([])
})
