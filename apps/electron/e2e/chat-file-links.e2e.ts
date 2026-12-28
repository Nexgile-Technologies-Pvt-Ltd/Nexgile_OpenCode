/**
 * Links to local files in a chat reply open the file (Windows QA run, F12; issues #25, #18):
 * a Markdown link whose destination is the file's path (on Windows `C:\…\README.md`, which
 * react-markdown percent-encodes), a file:// link, and a bare absolute path in the text.
 * The paths use the platform's own form, so on Windows this covers drive letters and
 * backslashes.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from './support/fixtures'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'

let llm: FakeLlmServer
const folders: string[] = []
const newFolder = (prefix: string): string => {
  const folder = mkdtempSync(join(tmpdir(), prefix))
  folders.push(folder)
  return folder
}

test.afterEach(async () => { await llm?.close() })
// Not after each test: the app still runs then, and Windows removes no folder that a program works in
test.afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

test('file links in a reply open the file, with either path separator (F12)', async ({ launch }) => {
  const folder = newFolder('nexgile-file-links-')
  const readme = join(folder, 'README.md')
  const notes = join(folder, 'notes.md')
  const server = join(folder, 'server.js')
  writeFileSync(readme, '# Readme heading for the link test\n')
  writeFileSync(notes, '# Notes heading for the link test\n')
  writeFileSync(server, 'console.log("server file for the link test")\n')

  const reply = [
    `Here is the [README.md](${readme}) file.`,
    `And the [notes](${pathToFileURL(notes).href}).`,
    `The entry point is ${process.platform === 'win32' ? server.replace(/\\/g, '/') : server} for now.`,
  ].join('\n\n')
  llm = await startFakeLlmServer({ reply })

  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)
  await sendMessage(window, 'where are the files?')
  await expect(window.getByText('Here is the').first()).toBeVisible({ timeout: 60_000 })

  // (a) A Markdown link with the path as destination
  await window.getByRole('link', { name: 'README.md', exact: true }).first().click()
  await expect(window.getByText('Readme heading for the link test').first()).toBeVisible({ timeout: 15_000 })
  await window.keyboard.press('Escape')
  await expect(window.getByText('Readme heading for the link test')).toHaveCount(0)

  // (b) A file:// link opens that file, not a "closest match"
  await window.getByRole('link', { name: 'notes', exact: true }).first().click()
  await expect(window.getByText('Notes heading for the link test').first()).toBeVisible({ timeout: 15_000 })
  await expect(window.getByText(/Opened closest match/)).toHaveCount(0)
  await window.keyboard.press('Escape')

  // (c) A bare absolute path is linked
  const bare = window.getByRole('link', { name: /server\.js$/ }).first()
  await expect(bare).toBeVisible()
  await bare.click()
  await window.getByRole('menuitem', { name: 'Preview here' }).click()
  await expect(window.getByText('server file for the link test').first()).toBeVisible({ timeout: 15_000 })

  expect(pageErrors).toEqual([])
})

test('a file name that several files have offers them, and part of a path finds its file (#1799)', async ({ launch }) => {
  const folder = newFolder('nexgile-file-names-')
  for (const project of ['Ordering.API', 'Catalog.API', 'Basket.API']) {
    const file = join(folder, 'src', project, 'Extensions', 'Extensions.cs')
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `// the extensions of ${project}\n`)
  }
  llm = await startFakeLlmServer({ reply: 'I changed Extensions.cs today.\n\nBefore that it was Ordering.API/Extensions.cs alone.' })

  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)
  await sendMessage(window, 'hello')
  const links = window.getByRole('link', { name: 'Extensions.cs', exact: true })
  await expect(links.first()).toBeVisible({ timeout: 60_000 })
  await window.evaluate(async (dir) => {
    const api = (globalThis as unknown as { electronAPI: { getSessions(): Promise<Array<{ id: string }>>; sessionCommand(id: string, command: unknown): Promise<unknown> } }).electronAPI
    const [session] = await api.getSessions()
    await api.sessionCommand(session!.id, { type: 'updateWorkingDirectory', dir })
  }, folder)

  await expect(window.getByRole('button', { name: basename(folder) }).last()).toBeVisible()
  await sendMessage(window, 'which files?')
  await expect(links).toHaveCount(2, { timeout: 60_000 })

  // Part of its path: one file goes through it
  await window.getByRole('link', { name: 'Ordering.API/Extensions.cs', exact: true }).last().click()
  await window.getByRole('menuitem', { name: 'Preview here' }).click()
  await expect(window.getByText('// the extensions of Ordering.API').first()).toBeVisible({ timeout: 15_000 })
  await window.keyboard.press('Escape')
  await expect(window.getByText('// the extensions of Ordering.API')).toHaveCount(0)

  // The bare name: the person chooses
  await links.last().click()
  const palette = window.getByTestId('command-palette')
  await expect(palette.getByRole('combobox')).toHaveValue('Extensions.cs')
  await expect(window.getByText('Several files are called Extensions.cs. Choose the one you mean.')).toBeVisible()
  await expect(palette.getByRole('option')).toHaveCount(3)
  await palette.getByRole('option', { name: /Catalog\.API/ }).click()
  await expect(window.locator('.monaco-editor').getByText('the extensions of Catalog.API')).toBeVisible({ timeout: 30_000 })

  expect(pageErrors).toEqual([])
})
