/**
 * ART-36 (#269): one export pipeline for the Export menu and the agent's export_artifact tool,
 * over a real store in a temp workspace: formats, policy, the secret check, destinations.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync, strFromU8 } from 'fflate'
import type { ArtifactType } from '@nexgile/core/types'
import { getSessionToolRegistry, type SessionToolContext } from '@nexgile/session-tools-core'
import { DEFAULT_ARTIFACTS_POLICY, type ArtifactsPolicyState } from '@nexgile/shared/artifacts/policy'
import { createArtifact, updateArtifact } from '@nexgile/shared/artifacts/store'
import { docxToMarkdown } from '@nexgile/shared/artifact-types/office'
import { createProject, listProjectLibrary } from '@nexgile/shared/projects'
import { ArtifactService, type ArtifactWorkspace } from '../service'
import {
  ArtifactExportError,
  buildArtifactExportFiles,
  copyArtifact,
  exportArtifact,
  exportDocDocx,
  type ArtifactExportBuilders,
  type ArtifactVisualExportRequest,
} from '../export'
import { buildArtifactToolCallbacks } from '../tool-callbacks'
import { builtKitReader } from '../../../../shared/src/artifacts/__tests__/kit-source'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'
import { resolveScriptRuntime } from '@nexgile/session-tools-core'

const DOCX_TOOL = join(AGENT_RESOURCES_ROOT, 'resources', 'scripts', 'docx_tool.py')
/** The Word tool runs under uv, which not every machine has (GitHub's runners do not): its tests skip there */
const hasUv = (() => {
  try {
    resolveScriptRuntime('python3')
    return true
  } catch {
    return false
  }
})()
const j = (...parts: string[]) => parts.join('')
// Built from parts so the repository holds no key
const AWS_KEY = j('AKIA', 'Z7QW3RTY', 'UIOP4ASD')

let workspace: ArtifactWorkspace
let service: ArtifactService
let outside: string
let drawn: ArtifactVisualExportRequest[]

const PNG_1x1 = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))

const visual: ArtifactExportBuilders['visual'] = async (request) => {
  drawn.push(request)
  const ext = request.format
  return [{ name: `${request.name}.${ext}`, bytes: ext === 'png' ? PNG_1x1 : new TextEncoder().encode(`%${ext}`), mime: 'application/octet-stream' }]
}

function deps(policy: ArtifactsPolicyState = DEFAULT_ARTIFACTS_POLICY, builders: ArtifactExportBuilders = { visual }) {
  return { workspace, service, policy, builders }
}

async function make(type: ArtifactType, name: string, content: string, extra: { projectId?: string; language?: string } = {}) {
  const written = await service.create(
    workspace,
    { type, name, description: name, icon: 'note', content, ...(extra.language ? { language: extra.language } : {}) } as never,
    { kind: 'agent', facts: { sessionId: 'chat-1', turnId: 'm1', ...(extra.projectId ? { projectId: extra.projectId } : {}) } },
  )
  if (!('config' in written)) throw new Error(`create failed: ${JSON.stringify(written)}`)
  return written.config
}

beforeEach(() => {
  workspace = { id: 'ws-1', rootPath: mkdtempSync(join(tmpdir(), 'artifact-export-')) }
  outside = mkdtempSync(join(tmpdir(), 'artifact-export-out-'))
  service = new ArtifactService()
  drawn = []
})

afterEach(() => {
  rmSync(workspace.rootPath, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

describe('buildArtifactExportFiles', () => {
  it('writes a doc as Markdown and as an offline HTML document', async () => {
    const md = await buildArtifactExportFiles({ type: 'doc', name: 'Brief', content: '# Brief\n\nHello.' }, 'md')
    expect(md.map((f) => [f.name, new TextDecoder().decode(f.bytes)])).toEqual([['Brief.md', '# Brief\n\nHello.']])
    const [html] = await buildArtifactExportFiles({ type: 'doc', name: 'Brief', content: '# Brief\n\nHello.' }, 'html')
    const text = new TextDecoder().decode(html!.bytes)
    expect(html!.name).toBe('Brief.html')
    expect(text).toContain('<h1')
    expect(text).not.toMatch(/<script[^>]+src=|<link[^>]+href="https?:/)
  })

  // Parity audit, 25 Nov 2026: the HTML download of a doc was system-ui on white, not the viewer's page
  it("writes a doc's HTML in the viewer's look: its title, byline, contents, the kit's faces inlined, light and dark", async () => {
    const memo = '# Q4 hiring plan\n\nThree roles before the year ends.\n\n## Why now\n\nTickets rose. See [the roles](#the-roles).\n\n## The roles\n\n| Role | Cost |\n| --- | ---: |\n| Lead | 52,000 |\n\n## The roles\n\nAgain.\n\n<script>alert(1)</script>\n'
    const [file] = await buildArtifactExportFiles(
      { type: 'doc', name: 'Hiring plan', content: memo, version: { n: 3, createdAt: '2026-11-26T08:00:00Z', author: 'agent' } },
      'html',
      { kit: builtKitReader() },
    )
    const text = new TextDecoder().decode(file!.bytes)
    expect(text).toContain('<title>Q4 hiring plan</title>')
    expect(text).toContain('<body class="art-document">')
    expect(text).toContain('<h1 id="doc-title">Q4 hiring plan</h1>')
    expect(text).toContain('<time datetime="2026-11-26T08:00:00.000Z">26 November 2026</time>')
    expect(text).toContain('By Nexgile Code')
    expect(text).toContain('Version 3')
    // Its own title is not drawn twice, and headings get anchors the doc's own links reach
    expect(text.match(/Q4 hiring plan<\/h1>/g)).toHaveLength(1)
    expect(text).toContain('<h2 id="why-now">')
    expect(text).toContain('<h2 id="the-roles">')
    expect(text).toContain('<h2 id="the-roles-1">')
    expect(text).toContain('<a href="#the-roles" rel="noopener noreferrer">the roles</a>')
    // A contents list beside the page and folded on a narrow window
    expect(text).toContain('<nav class="doc-contents"')
    expect(text).toContain('<details class="doc-contents-menu"><summary>Contents</summary>')
    expect(text).toContain('<div class="doc-table"><table>')
    // The tokens in light and dark, the viewer's faces as data: fonts, no kit: link or script left
    expect(text).toContain('--art-paper: #fbfcfb')
    expect(text).toContain('@media (prefers-color-scheme: dark)')
    expect(text).toContain('--art-paper: #121716')
    expect(text).toMatch(/font-family: "Fraunces"[\s\S]*?src: url\("?data:font\/woff2;base64,/)
    expect(text).toMatch(/font-family: "IBM Plex Sans"/)
    expect(text).not.toContain('href="kit:')
    expect(text).not.toMatch(/<script/i)
    expect(text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(text).toContain("default-src 'none'")
  })

  it("names a doc without a leading heading by its artifact name, and drops the kit links when there is no kit", async () => {
    const [file] = await buildArtifactExportFiles({ type: 'doc', name: 'Notes & ideas', content: 'Just a paragraph.' }, 'html', { kit: async () => undefined })
    const text = new TextDecoder().decode(file!.bytes)
    expect(text).toContain('<title>Notes &amp; ideas</title>')
    expect(text).toContain('<h1 id="doc-title">Notes &amp; ideas</h1>')
    expect(text).not.toContain('class="doc-byline"')
    expect(text).not.toMatch(/class="doc-contents/)
    expect(text).not.toContain('kit:fonts')
  })

  it.skipIf(!hasUv)('writes DOCX with Word heading styles, a table and code', async () => {
    const [file] = await buildArtifactExportFiles(
      { type: 'doc', name: 'Report', content: '# Title\n\n## Part\n\nSome **bold** text.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```\nconst x = 1\n```\n' },
      'docx',
      { docx: (markdown) => exportDocDocx(markdown, { script: DOCX_TOOL }) },
    )
    expect(file!.name).toBe('Report.docx')
    const entries = unzipSync(file!.bytes)
    const xml = strFromU8(entries['word/document.xml']!)
    expect(xml).toContain('w:val="Heading1"')
    expect(xml).toContain('w:val="Heading2"')
    expect(xml).toContain('<w:tbl>')
    expect(xml).toContain('const x = 1')
  })

  it.skipIf(!hasUv)('a doc is the same after it was a Word file (#2215)', async () => {
    const content = [
      '# Plan für 2026', 'Some **bold**, *slanted* and `bun test`, **`both`**, `` a`b `` and $x_1^2$ for \\*5\\* or $6 a\\_b.', 'A line that breaks.  \nAnd goes on.',
      '- one\n   - inner `code`\n- two', '5. five\n6. six', '- [ ] open\n- [x] done', '> Said `so`.\n>\n> Twice.', '```\nif (a < b) {\n\n\treturn "`"\n}\n```', '`alone`', '---',
      '| Name | Sum | Way |\n| --- | ---: | :---: |\n| a \\| b | -1,250.00 € | `x` |\n| **c** | 2 | y |', '2026\\. was good', '#### Small\n',
    ].join('\n\n')
    const word = async (text: string) => docxToMarkdown(await exportDocDocx(text, { script: DOCX_TOOL }))
    expect(await word(content)).toEqual({ content, dropped: [] })
    // lines that somebody wrapped for the eye are one paragraph, as the page shows them
    expect((await word('One line\ngoes on\nhere.\n\n- an item\n  too\n')).content).toBe('One line goes on here.\n\n- an item too\n')
  }, 60_000)

  it.skipIf(!hasUv)('writes an Arabic doc right to left: the HTML page, and the DOCX paragraphs, runs and tables', async () => {
    const content = '# ترحيب بالطلاب\n\nتبدأ الدروس يوم الثلاثاء 5 يناير 2027.\n\n| البيان | التفاصيل |\n| --- | --- |\n| الغرفة | 12 |\n'
    const [html] = await buildArtifactExportFiles({ type: 'doc', name: 'Welcome', content }, 'html', { kit: async () => undefined })
    const page = new TextDecoder().decode(html!.bytes)
    expect(page).toContain('<html dir="rtl">')
    expect(page).toContain('.doc-table th, .doc-table td { padding: 12px 16px; text-align: start;')
    expect(page).toContain('border-inline-start: 4px solid')
    const [docx] = await buildArtifactExportFiles({ type: 'doc', name: 'Welcome', content }, 'docx', { docx: (markdown) => exportDocDocx(markdown, { script: DOCX_TOOL }) })
    const xml = strFromU8(unzipSync(docx!.bytes)['word/document.xml']!)
    expect(xml).toContain('<w:bidi/>')
    expect(xml).toContain('<w:rtl/>')
    expect(xml).toContain('<w:bidiVisual/>')
    // In the schema's order: after the style, before the table's width
    expect(xml).toMatch(/<w:pStyle w:val="Heading1"\/><w:bidi\/>/)
    expect(xml).toMatch(/<w:bidiVisual\/><w:tblW /)
    // An English doc is unchanged
    const [en] = await buildArtifactExportFiles({ type: 'doc', name: 'Report', content: '# Title\n\nText.' }, 'docx', { docx: (markdown) => exportDocDocx(markdown, { script: DOCX_TOOL }) })
    expect(strFromU8(unzipSync(en!.bytes)['word/document.xml']!)).not.toContain('w:bidi')
    const [enHtml] = await buildArtifactExportFiles({ type: 'doc', name: 'Report', content: '# Title\n\nText.' }, 'html', { kit: async () => undefined })
    expect(new TextDecoder().decode(enHtml!.bytes)).toContain('<html lang="en">')
  })

  it('writes a CSV per sheet with a BOM, and code as its own file', async () => {
    const sheet = JSON.stringify({ sheets: [{ name: 'Costs', cells: { A1: { v: 'item' }, B1: { v: 'cost' }, A2: { v: 'pens' }, B2: { v: 3 } } }, { name: 'Notes', cells: { A1: { v: 'x' } } }] })
    const csv = await buildArtifactExportFiles({ type: 'sheet', name: 'Budget', content: sheet }, 'csv')
    expect(csv.map((f) => f.name)).toEqual(['Budget - Costs.csv', 'Budget - Notes.csv'])
    expect([...csv[0]!.bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(new TextDecoder().decode(csv[0]!.bytes).replace(/\r/g, '').trim()).toBe('item,cost\npens,3')
    const [code] = await buildArtifactExportFiles({ type: 'code', name: 'tool', language: 'python', content: 'print(1)\n' }, 'file')
    expect(code!.name).toBe('tool.py')
  })

  it('sanitises an svg artifact, and refuses a format its type does not have', async () => {
    const [svg] = await buildArtifactExportFiles({ type: 'svg', name: 'Logo', content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><script>alert(1)</script><rect width="1" height="1"/></svg>' }, 'svg')
    expect(new TextDecoder().decode(svg!.bytes)).not.toContain('<script')
    await expect(buildArtifactExportFiles({ type: 'code', name: 'x', content: '' }, 'pdf')).rejects.toMatchObject({ code: 'format' })
  })

  it('asks the app to draw PDF, PNG and PPTX, and says so when it is not running', async () => {
    await buildArtifactExportFiles({ type: 'doc', name: 'Brief', content: '# Brief' }, 'pdf', { visual })
    expect(drawn[0]).toMatchObject({ type: 'doc', format: 'pdf' })
    expect(drawn[0]!.document).toContain('<h1')
    await expect(buildArtifactExportFiles({ type: 'slides', name: 'Deck', content: '{}' }, 'pptx', { visual: null })).rejects.toMatchObject({ code: 'unavailable' })
    // RUN-10: the words fit wherever the agent runs (the cloud runner has no drawing host)
    const refusal = (await buildArtifactExportFiles({ type: 'doc', name: 'Brief', content: '# Brief' }, 'pdf', { visual: null }).catch((e: unknown) => e)) as Error
    expect(refusal.message).toBe('PDF of a doc artifact cannot be drawn where this agent runs.')
    expect(refusal.message).not.toContain('desktop')
  })
})

describe('exportArtifact', () => {
  it('hands a download back as bytes', async () => {
    const config = await make('doc', 'Team brief', '# Brief\n\nHello.')
    const result = await exportArtifact({ id: config.id, format: 'md', destination: 'download' }, deps())
    expect(result).toMatchObject({ id: config.id, name: 'Team brief', version: 1, format: 'md', destination: 'download' })
    expect(Buffer.from(result.files[0]!.base64!, 'base64').toString()).toBe('# Brief\n\nHello.')
  })

  it('WEB-09: a download over the caller\'s limit is refused with its size and the limit; at the limit it goes', async () => {
    const text = '# Brief\n\n' + 'x'.repeat(5000)
    const config = await make('doc', 'Long brief', text)
    const size = Buffer.byteLength(text)
    const refused = await exportArtifact({ id: config.id, format: 'md', destination: 'download', maxDownloadBytes: size - 1 }, deps()).catch((error: unknown) => error)
    expect(refused).toMatchObject({ code: 'TRANSFER_TOO_LARGE', data: { size, limit: size - 1 } })
    expect((refused as Error).message).toMatch(/^This export is \d/)
    const fits = await exportArtifact({ id: config.id, format: 'md', destination: 'download', maxDownloadBytes: size }, deps())
    expect(fits.files[0]!.sizeBytes).toBe(size)
    // The limit is for a download only: a folder export of the same version is written
    const written = await exportArtifact({ id: config.id, format: 'md', destination: 'folder', folder: outside, maxDownloadBytes: 1 }, deps())
    expect(readFileSync(written.files[0]!.path!, 'utf8')).toBe(text)
  })

  it('a deck whose pictures are too large for a download: said while they are drawn, and the rest is not drawn', async () => {
    const config = await make('slides', 'Nine cakes', JSON.stringify({ slides: Array.from({ length: 9 }, (_, i) => ({ title: `Cake ${i}` })) }))
    let drawn = 0
    const nine: ArtifactExportBuilders['visual'] = async ({ onBytes }) => Array.from({ length: 9 }, (_, i) => {
      onBytes?.(++drawn * 1000)
      return { name: `${i}.png`, mime: 'image/png', bytes: new Uint8Array(1000) }
    })
    const refused = await exportArtifact({ id: config.id, format: 'png', destination: 'download', maxDownloadBytes: 2500 }, deps(undefined, { visual: nine })).catch((error: unknown) => error)
    expect(refused).toMatchObject({ code: 'TRANSFER_TOO_LARGE', data: { limit: 2500 } })
    expect((refused as Error).message).toStartWith('This export is larger than one download from here can carry')
    expect(drawn).toBe(3)
    drawn = 0
    expect((await exportArtifact({ id: config.id, format: 'png', destination: 'folder', folder: outside, maxDownloadBytes: 2500 }, deps(undefined, { visual: nine }))).files).toHaveLength(9)
  })

  it('writes into a folder and never overwrites', async () => {
    const config = await make('doc', 'Team brief', '# Brief')
    writeFileSync(join(outside, 'Team brief.md'), 'mine')
    const first = await exportArtifact({ id: config.id, format: 'md', destination: 'folder', folder: outside }, deps())
    const second = await exportArtifact({ id: config.id, format: 'md', destination: 'folder', folder: outside }, deps())
    expect(first.files.map((f) => f.name)).toEqual(['Team brief (2).md'])
    expect(second.files.map((f) => f.name)).toEqual(['Team brief (3).md'])
    expect(readFileSync(join(outside, 'Team brief.md'), 'utf8')).toBe('mine')
    expect(readdirSync(outside).sort()).toEqual(['Team brief (2).md', 'Team brief (3).md', 'Team brief.md'])
  })

  it('refuses a folder that is relative or missing', async () => {
    const config = await make('doc', 'Team brief', '# Brief')
    await expect(exportArtifact({ id: config.id, format: 'md', destination: 'folder', folder: 'out' }, deps())).rejects.toMatchObject({ code: 'destination' })
    await expect(exportArtifact({ id: config.id, format: 'md', destination: 'folder', folder: join(outside, 'gone') }, deps())).rejects.toMatchObject({ code: 'destination' })
  })

  it("adds a copy to the artifact's project Library, naming the artifact and version; again adds a version", async () => {
    const project = createProject(workspace.rootPath, { name: 'Market study' })
    const config = await make('doc', 'Survey findings', '# Findings', { projectId: project.id })
    const first = await exportArtifact({ id: config.id, format: 'md', destination: 'library', session: { id: 'chat-1', name: 'Research' } }, deps())
    expect(first.libraryIds).toHaveLength(1)
    await service.update(workspace, config.id, { base: 1, content: '# Findings\n\nMore.' }, { kind: 'user' })
    await exportArtifact({ id: config.id, format: 'md', destination: 'library' }, deps())
    const items = listProjectLibrary(workspace.rootPath, project.slug)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ name: 'Survey findings.md', artifact: { id: config.id, name: 'Survey findings', format: 'md' } })
    expect(items[0]!.version).toBe(2)
    expect(readFileSync(items[0]!.absolutePath, 'utf8')).toBe('# Findings\n\nMore.')
  })

  it('refuses the Library for an artifact of no project', async () => {
    const config = await make('doc', 'Loose notes', '# Loose')
    await expect(exportArtifact({ id: config.id, format: 'md', destination: 'library' }, deps())).rejects.toMatchObject({ code: 'destination' })
  })

  it("follows the organisation's formats and its switch", async () => {
    const config = await make('code', 'Sum tool', 'print(1)\n', { language: 'python' })
    const onlyPdf = { ...DEFAULT_ARTIFACTS_POLICY, exportFormats: ['pdf'] }
    await expect(exportArtifact({ id: config.id, format: 'file', destination: 'download' }, deps(onlyPdf))).rejects.toMatchObject({ code: 'not_allowed' })
    const py = { ...DEFAULT_ARTIFACTS_POLICY, exportFormats: ['py'] }
    expect((await exportArtifact({ id: config.id, format: 'file', destination: 'download' }, deps(py))).files[0]!.name).toBe('Sum tool.py')
    const off = { ...DEFAULT_ARTIFACTS_POLICY, exportEnabled: false }
    await expect(exportArtifact({ id: config.id, format: 'file', destination: 'download' }, deps(off))).rejects.toThrow('Exports are turned off')
  })

  it('blocks a version that holds a key, naming the line and never the key; writes nothing', async () => {
    // Written straight to the store, as a version from before the write check would be
    const written = await createArtifact(workspace.rootPath, {
      type: 'doc', name: 'Server notes', description: 'Setup', icon: 'note',
      content: `# Server\n\nKey: ${AWS_KEY}\n`,
      provenance: { sessionId: 's', turnId: 't', place: 'chat', createdBy: 'agent' },
      owner: { kind: 'session', sessionId: 's' }, origin: 'local', author: 'agent',
    })
    const id = written.config.id
    let error: unknown
    try {
      await exportArtifact({ id, format: 'md', destination: 'folder', folder: outside }, deps())
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(ArtifactExportError)
    expect((error as ArtifactExportError).code).toBe('secret')
    expect((error as Error).message).toContain('line 3')
    expect((error as Error).message).not.toContain(AWS_KEY)
    expect(readdirSync(outside)).toEqual([])
    await expect(copyArtifact(id, undefined, deps())).rejects.toThrow('cannot be copied')

    // A clean newer version leaves; the older one still does not
    await updateArtifact(workspace.rootPath, id, { base: 1, content: '# Server\n\nThe key is in the vault.\n', author: 'user' })
    expect((await exportArtifact({ id, format: 'md', destination: 'download' }, deps())).version).toBe(2)
    await expect(exportArtifact({ id, version: 1, format: 'md', destination: 'download' }, deps())).rejects.toMatchObject({ code: 'secret' })
  })
})

describe('copyArtifact', () => {
  it("copies a doc's Markdown, code's source, and a visual type's PNG with its size", async () => {
    const doc = await make('doc', 'Team brief', '# Brief')
    expect(await copyArtifact(doc.id, undefined, deps())).toEqual({ kind: 'markdown', text: '# Brief' })
    const svg = await make('svg', 'Team logo', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>')
    expect(await copyArtifact(svg.id, undefined, deps())).toMatchObject({ kind: 'png', width: 1, height: 1 })
    expect(await copyArtifact(svg.id, undefined, deps(), 'source')).toMatchObject({ kind: 'source' })
  })

  // Parity audit, 25 Nov 2026: a dashboard with KPIs and a table but no chart has no picture to copy
  it("copies a dashboard with no chart as its text, and one with a chart as the chart's PNG", async () => {
    const plain = JSON.stringify({ tiles: [{ kind: 'kpi', label: 'Visits', value: 1200 }, { kind: 'table', table: 'weeks' }], data: { tables: { weeks: { columns: ['week', 'visits'], rows: [['W1', 300], ['W2', 900]] } } } })
    const noChart = await make('data', 'Weekly visits', plain)
    expect(await copyArtifact(noChart.id, undefined, deps())).toEqual({ kind: 'source', text: plain })
    const charted = await make('data', 'Weekly chart', JSON.stringify({ tiles: [{ kind: 'chart', table: 'weeks', x: 'week', y: 'visits' }], data: { tables: { weeks: { columns: ['week', 'visits'], rows: [['W1', 300], ['W2', 900]] } } } }))
    expect(await copyArtifact(charted.id, undefined, deps())).toMatchObject({ kind: 'png' })
    expect(drawn.at(-1)).toMatchObject({ type: 'data', format: 'png' })
  })
})

describe('export_artifact tool', () => {
  const registry = getSessionToolRegistry()
  async function call(ctx: SessionToolContext, args: Record<string, unknown>) {
    const result = await registry.get('export_artifact')!.handler!(ctx, args as never)
    return { isError: !!result.isError, text: result.content.map((c) => ('text' in c ? c.text : '')).join('') }
  }
  const ctx = (withPolicy = true) => ({
    artifacts: buildArtifactToolCallbacks({
      workspace,
      service,
      facts: () => ({ sessionId: 'chat-1', turnId: 'm1' }),
      workingDirectory: () => workspace.rootPath,
      isAttended: () => true,
      confirm: async () => true,
      ...(withPolicy ? { exportPolicy: () => DEFAULT_ARTIFACTS_POLICY, sessionName: () => 'Research' } : {}),
    }),
  }) as unknown as SessionToolContext

  it('exports into a folder and names the files it wrote', async () => {
    const config = await make('doc', 'Team brief', '# Brief')
    const result = await call(ctx(), { id: config.id, format: 'md', destination: 'folder', path: outside })
    expect(result.isError).toBe(false)
    expect(result.text).toContain('Exported "Team brief" version 1 as md into the folder')
    expect(existsSync(join(outside, 'Team brief.md'))).toBe(true)
  })

  it('asks for a path for a folder export, and is unavailable without the policy', async () => {
    const config = await make('doc', 'Team brief', '# Brief')
    expect((await call(ctx(), { id: config.id, format: 'md', destination: 'folder' })).isError).toBe(true)
    expect((await call(ctx(false), { id: config.id, format: 'md', destination: 'folder', path: outside })).isError).toBe(true)
    expect(readdirSync(outside)).toEqual([])
  })

  it('passes a refusal on as an error', async () => {
    const config = await make('doc', 'Team brief', '# Brief')
    const result = await call(ctx(), { id: config.id, format: 'xlsx', destination: 'folder', path: outside })
    expect(result).toMatchObject({ isError: true })
    expect(result.text).toContain('exports to md, pdf, docx, html')
  })
})

