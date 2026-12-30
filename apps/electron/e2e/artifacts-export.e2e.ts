/**
 * Export and Copy for every artifact type (ART-36, #269), end to end in the app:
 * - every type exports to each of its formats, each file checked by its signature and contents
 *   (DOCX heading styles, XLSX formula read back with openpyxl, PPTX slide count, PDF pages,
 *   PNG size, a CSV per sheet and per table, sanitised SVG);
 * - the offline HTML page opens with the network blocked and asks for nothing outside;
 * - the viewer's Export menu: Add to project Library (the copy names its artifact and version),
 *   Save to folder… (never overwrites), and Copy (Markdown text; a PNG for a visual type);
 * - a version holding a key is blocked, the notice naming its line, and nothing is written;
 * - the agent's export_artifact asks first: Deny writes nothing, Allow writes the file.
 *
 * Set E2E_SCREENSHOT_DIR to keep screenshots.
 */

import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { clipboardImageSize, clipboardText } from './support/clipboard'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { sendPrompt, setUpFakeModel } from './support/chat'
import { startFakeLlmServer, toolCallsOnPrompt, toolResultTexts, type FakeLlmServer } from './support/fake-llm-server'
import { isWritten } from './support/files'
import {
  TYPE_FIXTURES,
  artifactFixture,
  blockNetwork,
  currentWorkspace,
  isOutsideAddress,
  openArtifactPage,
  readExport,
  seedArtifact,
  seedArtifactOnDisk,
  type ExportKind,
  type WorkspaceRef,
} from './support/artifacts'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI

/** The formats of the issue's table, per type (the app's own map is checked against this). */
const FORMATS: Record<(typeof TYPE_FIXTURES)[number], string[]> = {
  doc: ['md', 'pdf', 'docx', 'html'],
  code: ['file'],
  html: ['html', 'pdf'],
  svg: ['svg', 'png'],
  mermaid: ['svg', 'png', 'mmd'],
  slides: ['pptx', 'pdf', 'png'],
  design: ['png', 'svg', 'pdf', 'pptx'],
  sheet: ['xlsx', 'csv'],
  data: ['png', 'svg', 'csv'],
  whiteboard: ['png', 'svg', 'pdf'],
}

const j = (...parts: string[]) => parts.join('')
// Built from parts so the repository holds no key
const AWS_KEY = j('AKIA', 'Z7QW3RTY', 'UIOP4ASD')

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  await window.screenshot({ path: dir ? join(dir, `${name}.png`) : test.info().outputPath(`${name}.png`) })
}

async function exportViaRpc(window: Page, ws: WorkspaceRef, request: { id: string; format: string; destination: 'folder' | 'library' | 'download'; folder?: string }) {
  return window.evaluate(async ({ ws, request }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    return api.exportArtifact(ws, request as never)
  }, { ws: ws.id, request })
}

const kindOf = (format: string, language?: string): ExportKind =>
  format === 'file' ? (language === 'typescript' ? 'txt' : 'txt') : format === 'mmd' ? 'txt' : (format as ExportKind)

/** Opens a workbook with openpyxl: the formula in `cell` of the first sheet. */
function workbookFormula(path: string, cell: string): string {
  const script = 'import sys, openpyxl\nwb = openpyxl.load_workbook(sys.argv[1])\nprint(wb.worksheets[0][sys.argv[2]].value)'
  let run = spawnSync('python3', ['-I', '-c', script, path, cell], { encoding: 'utf8' })
  if (run.status !== 0) run = spawnSync('uv', ['run', '--no-project', '--with', 'openpyxl', 'python', '-I', '-c', script, path, cell], { encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`openpyxl could not read ${path}: ${run.stderr}`)
  return run.stdout.trim()
}

const answerOpenDialog = (app: ElectronApplication, folder: string) =>
  app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog
  }, folder)

test('ART-36: every type exports to each of its formats; the offline page asks for nothing outside', async ({ launch, profile }) => {
  test.setTimeout(420_000)
  const { app, window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)

  for (const name of TYPE_FIXTURES) {
    const fixture = artifactFixture(name)
    const { config } = await seedArtifact(window, ws, name)
    for (const format of FORMATS[name]) {
      const folder = join(profile.home, 'exports', name, format)
      mkdirSync(folder, { recursive: true })
      const result = await exportViaRpc(window, ws, { id: config.id, format, destination: 'folder', folder })
      expect(result, `${name} → ${format}`).toMatchObject({ id: config.id, version: 1, format, destination: 'folder' })
      const written = readdirSync(folder).sort()
      expect(written.length, `${name} → ${format} wrote nothing`).toBeGreaterThan(0)
      expect(written).toEqual(result.files.map(f => f.name).sort())
      for (const file of written) {
        const read = readExport(join(folder, file), kindOf(format, fixture.language))
        expect(read.bytes.length, `${file} is empty`).toBeGreaterThan(0)
        if (format === 'png') {
          expect(read.width!, `${file} width`).toBeGreaterThan(10)
          expect(read.height!, `${file} height`).toBeGreaterThan(10)
        }
        if (format === 'svg') expect(read.text!).not.toMatch(/<script/i)
      }

      // What each export holds
      const only = join(folder, written[0]!)
      if (name === 'doc' && format === 'md') expect(readFileSync(only, 'utf8')).toBe(fixture.content)
      if (name === 'doc' && format === 'docx') {
        const docx = readExport(only, 'docx')
        const xml = docx.entry!('word/document.xml')
        expect(xml).toContain('w:val="Heading1"')
        expect(xml).toContain('w:val="Heading2"')
        expect(xml).toContain('<w:tbl>')
        expect(xml).toContain('Launch plan')
      }
      if (name === 'doc' && format === 'pdf') expect(readExport(only, 'pdf').pages).toBeGreaterThanOrEqual(1)
      if (name === 'code') expect(written).toEqual(['Paginate helper.ts'])
      if (name === 'mermaid' && format === 'mmd') expect(readFileSync(only, 'utf8')).toBe(fixture.content)
      if (name === 'mermaid' && format === 'svg') expect(readExport(only, 'svg').text).toMatch(/viewBox=/)
      if (name === 'slides' && format === 'pptx') {
        const entries = readExport(only, 'pptx').entries!.filter(e => /^ppt\/slides\/slide\d+\.xml$/.test(e))
        expect(entries).toHaveLength(3)
      }
      if (name === 'slides' && format === 'png') expect(written).toHaveLength(3)
      if (name === 'slides' && format === 'pdf') expect(readExport(only, 'pdf').pages).toBe(3)
      if (name === 'sheet' && format === 'xlsx') expect(workbookFormula(only, 'B4')).toMatch(/^=SUM\(/i)
      if (name === 'sheet' && format === 'csv') {
        expect(written).toEqual(['Trip budget - Budget.csv'])
        expect([...readFileSync(only).subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
        expect(readExport(only, 'csv').rows!.length).toBeGreaterThan(2)
      }
      if (name === 'data' && format === 'csv') expect(readExport(only, 'csv').rows!.length).toBeGreaterThan(1)
      if (name === 'whiteboard' && format === 'pdf') expect(readExport(only, 'pdf').pages).toBeGreaterThanOrEqual(1)
    }
  }

  // The offline page: no address outside this machine, and it opens with the network blocked
  const html = readdirSync(join(profile.home, 'exports', 'html', 'html'))[0]!
  const htmlPath = join(profile.home, 'exports', 'html', 'html', html)
  const text = readFileSync(htmlPath, 'utf8')
  expect(text).not.toMatch(/<(script|link|img)[^>]+(src|href)="https?:/i)
  const network = await blockNetwork(app)
  const title = await app.evaluate(async ({ BrowserWindow }, path) => {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, partition: 'e2e-offline-export' } })
    try {
      await win.loadFile(path)
      await new Promise(resolve => setTimeout(resolve, 1500))
      return await win.webContents.executeJavaScript('document.querySelector("h1")?.textContent ?? document.title')
    } finally {
      win.destroy()
    }
  }, htmlPath)
  expect(String(title).length).toBeGreaterThan(0)
  const outside = (await network.requests()).filter(r => isOutsideAddress(r.url))
  expect(outside.map(r => r.url)).toEqual([])
  expect(pageErrors).toEqual([])
})

test('ART-36: a Mermaid diagram with a line break in a label exports to a PNG and to an SVG that reads as XML', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  // Mermaid writes a label's line break as an HTML <br>; as SVG it must be <br/>, or the picture does not
  // decode (the PNG failed every time, with "[object Object]") and the .svg file is not XML
  const content = 'flowchart TD\n  A["Customer asks<br>for a refund"] --> B{"Under<br/>30 days?"}\n  B -->|Yes| C[Refund paid]'
  const { config } = await seedArtifact(window, ws, { type: 'mermaid', name: 'Refund steps', description: 'The refund steps.', icon: 'flow', file: 'refund.mmd', content })
  for (const format of ['png', 'svg'] as const) {
    const folder = join(profile.home, 'exports', 'mermaid-br', format)
    mkdirSync(folder, { recursive: true })
    const result = await exportViaRpc(window, ws, { id: config.id, format, destination: 'folder', folder })
    expect(result, `mermaid with <br> → ${format}`).toMatchObject({ id: config.id, format, destination: 'folder' })
    const file = join(folder, readdirSync(folder)[0]!)
    const read = readExport(file, format)
    if (format === 'png') {
      expect(read.width!).toBeGreaterThan(10)
      expect(read.height!).toBeGreaterThan(10)
      const dir = process.env.E2E_SCREENSHOT_DIR
      if (dir) writeFileSync(join(dir, 'mermaid-br-export.png'), read.bytes)
    } else {
      const xmlError = await window.evaluate(text => new DOMParser().parseFromString(text, 'image/svg+xml').querySelector('parsererror')?.textContent ?? '', read.text!)
      expect(xmlError, 'the exported SVG reads as XML').toBe('')
      expect(read.text!).toContain('Customer asks')
    }
  }
  expect(pageErrors).toEqual([])
})

test('ART-36: Export menu to the Library and a folder, Copy, and a version with a key is blocked', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { app, window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)

  // A doc of a project: Add to project Library → Word
  const seeded = await seedArtifact(window, ws, 'doc', { place: 'project' })
  const view = await openArtifactPage(window, seeded.config.id)
  await view.getByTestId('artifact-export-menu').click()
  await expect(window.locator('[data-export-id]')).toHaveCount(4)
  await shot(window, 'art36-export-menu')
  await window.getByTestId('artifact-export-to-library').click()
  await window.locator('[data-export-library-id="doc-docx"]').click()
  await expect(window.getByText('Added Launch plan.docx to the workstream\'s Library').first()).toBeVisible({ timeout: 60_000 })
  const slug = await window.evaluate(async ({ ws, projectId }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const projects = (await api.getProjects(ws)) as Array<{ config: { id: string; slug: string } }>
    return projects.find(p => p.config.id === projectId)!.config.slug
  }, { ws: ws.id, projectId: seeded.projectId! })
  const library = await window.evaluate(async ({ ws, slug }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    return api.listProjectLibrary(ws, slug)
  }, { ws: ws.id, slug })
  expect(library).toEqual([expect.objectContaining({ name: 'Launch plan.docx', artifact: expect.objectContaining({ id: seeded.config.id, version: 1, format: 'docx' }) })])
  readExport(library[0]!.absolutePath, 'docx')

  // Save to folder… → PDF, twice: the second gets " (2)", nothing is overwritten
  const folder = join(profile.home, 'picked')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'keep.txt'), 'mine')
  await answerOpenDialog(app, folder)
  for (let i = 0; i < 2; i++) {
    await view.getByTestId('artifact-export-menu').click()
    await window.getByTestId('artifact-export-to-folder').click()
    await window.locator('[data-export-folder-id="doc-pdf"]').click()
    await expect.poll(() => readdirSync(folder).filter(f => f.endsWith('.pdf')).length, { timeout: 60_000 }).toBe(i + 1)
  }
  expect(readdirSync(folder).sort()).toEqual(['Launch plan (2).pdf', 'Launch plan.pdf', 'keep.txt'])
  expect(readFileSync(join(folder, 'keep.txt'), 'utf8')).toBe('mine')
  readExport(join(folder, 'Launch plan (2).pdf'), 'pdf')

  // Copy: the Markdown
  await view.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect.poll(() => clipboardText(app)).toBe(artifactFixture('doc').content)

  // Copy of a visual type: a PNG
  const board = await seedArtifact(window, ws, 'whiteboard')
  const boardView = await openArtifactPage(window, board.config.id)
  await app.evaluate(({ clipboard }) => clipboard.clear())
  await boardView.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect.poll(async () => (await clipboardImageSize(app)).width, { timeout: 30_000 }).toBeGreaterThan(10)

  // A version with a key (from before the write check): blocked, the notice names its line
  const secretFolder = join(profile.home, 'secret-out')
  mkdirSync(secretFolder, { recursive: true })
  const secret = await seedArtifactOnDisk(window, ws, { type: 'doc', name: 'Server notes', description: 'How the server is set up.', icon: 'note', content: `# Server\n\nKey: ${AWS_KEY}\n` }, 'scheduled')
  const secretView = await openArtifactPage(window, secret.config.id)
  await answerOpenDialog(app, secretFolder)
  await secretView.getByTestId('artifact-export-menu').click()
  await window.getByTestId('artifact-export-to-folder').click()
  await window.locator('[data-export-folder-id="doc-md"]').click()
  const notice = window.getByText(/line 3/).first()
  await expect(notice).toBeVisible({ timeout: 30_000 })
  await shot(window, 'art36-export-blocked')
  await expect(window.getByText(AWS_KEY)).toHaveCount(1) // only the document itself shows it
  expect(readdirSync(secretFolder)).toEqual([])
  const viaRpc = await window.evaluate(async ({ ws, id, folder }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    try {
      await api.exportArtifact(ws, { id, format: 'md', destination: 'folder', folder })
      return 'exported'
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }, { ws: ws.id, id: secret.config.id, folder: secretFolder })
  expect(viaRpc).toContain('line 3')
  expect(viaRpc).not.toContain(AWS_KEY)
  expect(readdirSync(secretFolder)).toEqual([])
  expect(pageErrors).toEqual([])
})

test.describe('the agent', () => {
  let llm: FakeLlmServer
  test.afterEach(async () => {
    await llm?.close()
  })

  test('ART-36: export_artifact asks first; Deny writes nothing, Allow writes the file', async ({ launch, profile }) => {
    test.setTimeout(300_000)
    const target = join(profile.home, 'Desktop', 'exports')
    mkdirSync(target, { recursive: true })
    let briefId = ''
    llm = await startFakeLlmServer({
      reply: 'ok',
      respond: (body) => toolCallsOnPrompt({
        EXPORT_NOW: [{ name: 'mcp__session__export_artifact', arguments: { id: briefId, format: 'md', destination: 'folder', path: target } }],
      })(body),
    })
    const { window, pageErrors } = await launch()
    await setUpFakeModel(window, llm)
    const ws = await currentWorkspace(window)
    briefId = (await seedArtifact(window, ws, 'doc')).config.id

    await window.getByRole('button', { name: /^Permissions:/ }).first().click()
    await window.getByRole('option', { name: /^Manual(?![a-z])/ }).click()
    await expect(window.getByRole('button', { name: /^Permissions: Manual/ }).first()).toBeVisible()

    const visible = (locator: ReturnType<Page['locator']>) => locator.filter({ visible: true }).first()
    const lastResult = () => toolResultTexts(llm.requests.filter(r => toolResultTexts(r.body).length > 0).at(-1)?.body).at(-1) ?? ''

    // No: nothing is written (the prompt's choices are Claude Code's: Yes, ..., No)
    await sendPrompt(window, 'Save the plan as Markdown on my desktop EXPORT_NOW')
    await expect(visible(window.getByText(/Export artifact .* as md into/))).toBeVisible({ timeout: 90_000 })
    await shot(window, 'art36-agent-asks')
    await visible(window.getByRole('button', { name: 'No', exact: true })).click()
    await expect.poll(lastResult, { timeout: 60_000 }).not.toBe('')
    expect(readdirSync(target)).toEqual([])

    // Yes: the file is written
    const before = llm.requests.length
    await sendPrompt(window, 'Please save it after all EXPORT_NOW')
    await expect(visible(window.getByText(/Export artifact .* as md into/))).toBeVisible({ timeout: 90_000 })
    await visible(window.getByRole('button', { name: 'Yes', exact: true })).click()
    await expect.poll(() => isWritten(join(target, 'Launch plan.md')), { timeout: 60_000 }).toBe(true)
    expect(readFileSync(join(target, 'Launch plan.md'), 'utf8')).toBe(artifactFixture('doc').content)
    await expect.poll(() => llm.requests.slice(before).some(r => toolResultTexts(r.body).some(t => t.includes('Exported "Launch plan" version 1 as md'))), { timeout: 60_000 }).toBe(true)
    expect(pageErrors).toEqual([])
  })
})
