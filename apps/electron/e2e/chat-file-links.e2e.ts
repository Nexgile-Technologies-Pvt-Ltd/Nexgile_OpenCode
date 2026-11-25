/**
 * Links to local files in a chat reply open the file (Windows QA run, F12; issues #25, #18):
 * a Markdown link whose destination is the file's path (on Windows `C:\…\README.md`, which
 * react-markdown percent-encodes), a file:// link, and a bare absolute path in the text.
 * The paths use the platform's own form, so on Windows this covers drive letters and
 * backslashes.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from './support/fixtures'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'

let llm: FakeLlmServer
let folder: string

test.afterEach(async () => {
  await llm?.close()
  if (folder) rmSync(folder, { recursive: true, force: true })
})

test('file links in a reply open the file, with either path separator (F12)', async ({ launch }) => {
  folder = mkdtempSync(join(tmpdir(), 'nexgile-file-links-'))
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
