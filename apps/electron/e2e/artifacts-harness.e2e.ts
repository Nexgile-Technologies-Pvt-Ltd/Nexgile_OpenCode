/**
 * ART-11 (#244): the shared artifacts harness (`support/artifacts.ts`) and its self-tests.
 *
 * - With only the helpers, a scripted model creates an artifact, updates it with an old/new pair,
 *   reads and lists it, and the viewer opens both versions, in under 30 s from the first message.
 *   The model saw the artifact tools, the request log has only model requests and the chat's
 *   fixture folder is untouched in git.
 * - Every fixture seeds through the helpers in every place (chat, project, project chat, thread,
 *   scheduled, automation), reads back from disk as written and opens in the viewer; a Download
 *   and a PDF export are read by their first bytes.
 * - Self-tests: the network helper fails a test that makes an outside request (from a window and
 *   from the main process), the git helper fails a test that writes into the fixture folder, and
 *   `readExport` fails a file that is not what it is said to be.
 *
 * Set E2E_SCREENSHOT_DIR to a folder to keep screenshots.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { enterWithoutConnection } from './support/setup'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import {
  ArtifactScript,
  TYPE_FIXTURES,
  artifactFixture,
  blockNetwork,
  createFixtureCall,
  currentWorkspace,
  expectCleanGit,
  expectLightAndDark,
  expectOnlyModelRequests,
  gitStatus,
  listArtifactsCall,
  makeFixtureFolder,
  modelSaw,
  openArtifactInPanel,
  openArtifactPage,
  openArtifactsHome,
  readArtifactCall,
  readExport,
  readVersionFromDisk,
  seedArtifact,
  sessionTool,
  stubNextSave,
  updateArtifactCall,
  useFolderForNewChats,
  versionsOnDisk,
  waitForArtifact,
  waitForSavedFile,
  type SeedPlace,
} from './support/artifacts'

const INTRO = 'Ship the beta to design partners on Friday, then open sign-ups a week later.'
const SHORT_INTRO = 'Ship the beta on Friday.'
const REPLY = 'Done with the artifact.'

let llm: FakeLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

test('ART-11: create, update, read, list and open an artifact through scripted tool calls with only the helpers', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const folder = makeFixtureFolder(join(profile.home, 'fixture-app'))
  const script = new ArtifactScript(REPLY)
    .on('MAKE_PLAN', createFixtureCall('doc'))
    .on('SHORTER', () => updateArtifactCall(script.lastId(), 1, { edits: [{ old: INTRO, new: SHORT_INTRO }] }, 'Shorter intro'))
    .on('READ_AND_LIST', () => readArtifactCall(script.lastId()), listArtifactsCall({ type: 'doc' }))
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: script.responder })

  const { app, window, pageErrors } = await launch()
  // The screenshot below needs the window at the size asked for. Not 1440x900: that is the xvfb
  // screen of the Linux runs (CI's test.yml), and on X11 Chromium makes a window asked for at a
  // screen's exact size 1px smaller each way (1439x899), so a window manager does not take it as
  // full screen.
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1400, 900) })
  const network = await blockNetwork(app)
  await setUpFakeModel(window, llm)
  useFolderForNewChats(profile.configDir, folder)
  await window.locator('[data-tutorial="new-chat-button"]').first().click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  const ws = await currentWorkspace(window)

  const started = Date.now()
  // Create
  await sendPrompt(window, 'Write a one-page launch plan MAKE_PLAN')
  const made = await waitForArtifact(window, ws, a => a.name === 'Launch plan')
  expect(made.type).toBe('doc')
  expect(made.provenance.place).toBe('chat')
  expect(script.resultsOf('create_artifact')[0]?.json).toMatchObject({ id: made.id, version: 1, type: 'doc' })
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 30_000 })

  // Update with an old/new pair
  await sendPrompt(window, 'Make the intro shorter SHORTER')
  await expect.poll(() => versionsOnDisk(ws, made.id), { timeout: 30_000 }).toEqual([1, 2])
  // The store writes the version's folder before the artifact's config names it current (updateArtifact), so the
  // folder can be there while the config still says 1 (Windows, run 48791788024): wait for the config too.
  await expect.poll(() => {
    try { return readVersionFromDisk(ws, made.id).meta.n } catch { return undefined }
  }, { timeout: 30_000 }).toBe(2)
  const v2 = readVersionFromDisk(ws, made.id)
  expect(v2.meta).toMatchObject({ n: 2, author: 'agent', changeNote: 'Shorter intro' })
  expect(v2.content).toContain(SHORT_INTRO)
  expect(v2.content).not.toContain(INTRO)
  expect(readVersionFromDisk(ws, made.id, 1).content).toBe(artifactFixture('doc').content)
  await expect(window.getByRole('paragraph').filter({ hasText: REPLY })).toHaveCount(2, { timeout: 30_000 })

  // Read and list
  await sendPrompt(window, 'What does the plan say now? READ_AND_LIST')
  await expect.poll(() => script.resultsOf('list_artifacts').length, { timeout: 30_000 }).toBe(1)
  expect(script.resultsOf('read_artifact')[0]!.text).toContain(SHORT_INTRO)
  expect(script.resultsOf('list_artifacts')[0]!.text).toContain(made.id)

  // Open: beside the chat from its card, then the full page at each version
  const panel = await openArtifactInPanel(window, made.id, 2)
  await expect(panel.getByTestId('artifact-version-label')).toHaveText('v2 of 2')
  await openArtifactPage(window, made.id, 1)
  const view = await openArtifactPage(window, made.id)
  await expect(view.getByTestId('artifact-version-label')).toHaveText('v2 of 2')
  await expect(view.getByTestId('artifact-content')).toContainText(SHORT_INTRO)
  const elapsed = Date.now() - started
  console.log(`[ART-11] create, update, read, list and open took ${elapsed} ms`)
  expect(elapsed).toBeLessThan(30_000)

  // What the model saw: the artifact tools and a system prompt
  const saw = await modelSaw(llm, 'MAKE_PLAN')
  expect(saw.systemPrompt.length).toBeGreaterThan(0)
  for (const tool of ['create_artifact', 'update_artifact', 'read_artifact', 'list_artifacts']) expect(saw.toolNames).toContain(sessionTool(tool))

  // Nothing left this machine, and the chat's folder is as it was
  await expectOnlyModelRequests(network, llm)
  expectCleanGit(folder)

  // The visual helper: the viewer's paper in light and dark against the baselines
  const content = view.getByTestId('artifact-content')
  await expectLightAndDark(app, window, content, 'harness-doc', { settleMs: 300, mask: [content.locator('.artifact-doc-byline time')] })
  await openArtifactsHome(window)
  expect(pageErrors).toEqual([])
})

test('ART-11: every fixture seeds in every place, reads back from disk and opens; exports are read by their first bytes', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  llm = await startFakeLlmServer({ reply: 'Noted.' })
  const { app, window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  const ws = await currentWorkspace(window)

  // Every place, with the provenance the server records for it
  const expected: Record<SeedPlace, { place: string; owner: string }> = {
    none: { place: 'chat', owner: 'user' },
    chat: { place: 'chat', owner: 'session' },
    project: { place: 'chat', owner: 'session' },
    'project-chat': { place: 'project-chat', owner: 'coordinator' },
    thread: { place: 'thread', owner: 'thread' },
    scheduled: { place: 'scheduled', owner: 'session' },
    automation: { place: 'automation', owner: 'session' },
  }
  for (const [place, want] of Object.entries(expected) as Array<[SeedPlace, { place: string; owner: string }]>) {
    const seeded = await seedArtifact(window, ws, 'doc', { place, name: `Plan from ${place}`.slice(0, 40) })
    expect(seeded.config.provenance.place, place).toBe(want.place)
    expect(seeded.config.owner.kind, place).toBe(want.owner)
    if (place === 'project' || place === 'project-chat') expect(seeded.config.provenance.projectId, place).toBe(seeded.projectId)
    if (place === 'thread') expect(seeded.config.provenance.threadId).toBe('seeded-thread')
  }

  // Every type (and the data-store page) reads back as written and opens in the viewer
  const ids: Record<string, string> = {}
  for (const name of [...TYPE_FIXTURES, 'page-data-store'] as const) {
    const fixture = artifactFixture(name)
    const { config } = await seedArtifact(window, ws, name)
    ids[name] = config.id
    expect(config.type).toBe(fixture.type)
    expect(readVersionFromDisk(ws, config.id).content).toBe(fixture.content)
    const view = await openArtifactPage(window, config.id)
    await expect(view.getByTestId('artifact-name')).toHaveText(fixture.name)
    await expect(view.getByTestId('artifact-version-label')).toHaveText('v1 of 1')
  }
  // The page that breaks the contract is a fixture for the page-contract issues (ART-19, ART-20)
  const broken = artifactFixture('page-breaks-contract')
  expect(broken.content).not.toMatch(/^<!doctype html>/i)
  expect(broken.content).toMatch(/alert\(|fetch\('https:/)

  // The artifacts list shows what was seeded
  const home = await openArtifactsHome(window)
  await expect(home).toContainText('Build health')

  // Exports: a doc's Download is its Markdown; a deck's PDF has a page a slide
  const downloads = join(profile.home, 'Downloads')
  await stubNextSave(app, downloads)
  const doc = await openArtifactPage(window, ids.doc!)
  await doc.getByRole('button', { name: 'Export' }).click()
  await window.getByRole('menuitem', { name: 'Download as .md' }).click()
  const md = readExport(await waitForSavedFile(downloads, '.md'), 'md')
  expect(md.text).toBe(artifactFixture('doc').content)
  const deck = await openArtifactPage(window, ids.slides!)
  // The deck's own Export menu (the slides renderer's), not the viewer header's
  await deck.getByTestId('slides-viewer').getByRole('button', { name: 'Export' }).click()
  await window.getByRole('menuitem', { name: 'Download PDF' }).click()
  const pdf = readExport(await waitForSavedFile(downloads, '.pdf'), 'pdf')
  expect(pdf.pages).toBe(3)
  expect(pageErrors).toEqual([])
})

test('ART-11 self-tests: the network and git helpers fail a test that breaks their rule', async ({ launch, profile }) => {
  // git: a clean fixture folder passes; a file written into it fails, naming the file
  const folder = makeFixtureFolder(join(profile.home, 'fixture-git'))
  expect(gitStatus(folder)).toEqual([])
  expectCleanGit(folder)
  writeFileSync(join(folder, 'notes.txt'), 'written by the test\n')
  writeFileSync(join(folder, 'README.md'), '# Changed\n')
  expect(() => expectCleanGit(folder)).toThrow(/notes\.txt/)
  expect(() => expectCleanGit(folder, ['notes.txt'])).toThrow(/README\.md/)
  expectCleanGit(folder, ['notes.txt', 'README.md'])

  // readExport: a file that is not a PDF fails as one
  const notPdf = join(profile.home, 'not-a.pdf')
  writeFileSync(notPdf, 'PK\u0003\u0004 a zip, not a PDF')
  expect(() => readExport(notPdf, 'pdf')).toThrow(/pdf signature/)

  // network: an outside request from a window and from the main process is blocked and fails the check
  const { app, window } = await launch()
  await enterWithoutConnection(window)
  const network = await blockNetwork(app)
  await expectOnlyModelRequests(network)
  const fromWindow = await window.evaluate(() => fetch('https://example.com/harness-self-test').then(() => 'reached', () => 'blocked'))
  expect(fromWindow).toBe('blocked')
  await expect(expectOnlyModelRequests(network)).rejects.toThrow(/renderer: https:\/\/example\.com\/harness-self-test/)
  const fromMain = await app.evaluate(() => fetch('https://example.org/harness-main').then(() => 'reached', () => 'blocked'))
  expect(fromMain).toBe('blocked')
  const log = await network.requests()
  expect(log.filter(r => r.blocked).map(r => `${r.from} ${r.url}`)).toEqual([
    'renderer https://example.com/harness-self-test',
    'main https://example.org/harness-main',
  ])
  // A request to this machine (the fake model) goes through and is not an outside request
  llm = await startFakeLlmServer({ reply: 'Noted.' })
  await window.evaluate(url => fetch(`${url}/models`, { mode: 'no-cors' }).catch(() => undefined), llm.baseUrl)
  await expect.poll(() => llm!.requests.some(r => r.url.endsWith('/models'))).toBe(true)
  const local = (await network.requests()).filter(r => r.url.startsWith(llm!.baseUrl))
  expect(local.length).toBeGreaterThan(0)
  expect(local.every(r => !r.blocked)).toBe(true)
})
