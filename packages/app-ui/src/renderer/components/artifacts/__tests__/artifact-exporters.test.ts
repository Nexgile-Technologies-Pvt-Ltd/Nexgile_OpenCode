/**
 * The Export menus leave out a format with nothing to write: a dashboard with no chart offers no
 * PNG or SVG, one with no table no CSV (parity audit, 25 Nov 2026: PNG was offered and failed).
 */
import { afterAll, afterEach, describe, expect, it } from 'bun:test'
import { DEFAULT_ARTIFACTS_POLICY } from '@nexgile/shared/artifacts/policy'
import type { ArtifactExportRequest, ArtifactExportResult } from '@nexgile/shared/artifacts/export-formats'
import { artifactExportFormats } from '@nexgile/shared/artifacts/export-formats'
import { allowedArtifactExportersFor, downloadedExtension, downloadExportFormat, registerAppArtifactExporters, runArtifactExport } from '../artifact-exporters'
import { saveSheetCsv } from '../renderers/sheet-files'
import { installAppHost, resetAppHostForTests } from '../../../host'
import { createConsoleLogger } from '../../../host/console'
import { createTestHost } from '../../../host/test'

const off = registerAppArtifactExporters()
afterAll(() => off())

const WEEKS = { columns: ['week', 'visits'], rows: [['W1', 300], ['W2', 900]] }
const formats = (type: string, content?: string | null) => allowedArtifactExportersFor(type, DEFAULT_ARTIFACTS_POLICY, undefined, content).map(e => e.id)

describe('allowedArtifactExportersFor', () => {
  it('offers no PNG or SVG for a dashboard without a chart', () => {
    const noChart = JSON.stringify({ tiles: [{ kind: 'kpi', label: 'Visits', value: 1200 }, { kind: 'table', table: 'weeks' }], data: { tables: { weeks: WEEKS } } })
    expect(formats('data', noChart)).toEqual(['data-csv'])
  })

  it('offers every format for a dashboard with a chart and a table, and while its content is not read yet', () => {
    const full = JSON.stringify({ tiles: [{ kind: 'chart', table: 'weeks', x: 'week', y: 'visits' }], data: { tables: { weeks: WEEKS } } })
    expect(formats('data', full)).toEqual(['data-png', 'data-svg', 'data-csv'])
    expect(formats('data')).toEqual(['data-png', 'data-svg', 'data-csv'])
    expect(formats('data', null)).toEqual(['data-png', 'data-svg', 'data-csv'])
  })

  it('offers no CSV for a dashboard with KPIs alone, and leaves other types as they were', () => {
    expect(formats('data', JSON.stringify({ tiles: [{ kind: 'kpi', label: 'Visits', value: 1200 }] }))).toEqual([])
    expect(formats('doc', '# Brief')).toEqual(['doc-md', 'doc-pdf', 'doc-docx', 'doc-html'])
  })
})

describe('Download', () => {
  it('gives a file that other programs open, not the stored JSON', () => {
    expect(Object.fromEntries(['doc', 'code', 'html', 'svg', 'mermaid', 'slides', 'design', 'sheet', 'whiteboard', 'app'].map(type => [type, downloadedExtension(type, 'python')])))
      .toEqual({ doc: 'md', code: 'py', html: 'html', svg: 'svg', mermaid: 'mmd', slides: 'pptx', design: 'pdf', sheet: 'xlsx', whiteboard: 'png', app: 'tsx' })
  })

  it('runs only an export that the type has', () => {
    for (const type of ['html', 'slides', 'design', 'sheet', 'whiteboard']) expect(artifactExportFormats(type)).toContain(downloadExportFormat(type)!)
  })
})

describe('runArtifactExport: a download of several files (WEB-09)', () => {
  const g = globalThis as unknown as { window?: unknown }
  const originalWindow = g.window
  afterEach(() => {
    resetAppHostForTests()
    if (originalWindow === undefined) delete g.window
    else g.window = originalWindow
  })

  /** A host whose export answers two CSV files, recording what the screens asked of it. */
  function install(localFolders: boolean) {
    const asked: string[] = []
    const saved: string[] = []
    const texts: string[] = []
    const exportArtifact = async (_workspaceId: string, request: ArtifactExportRequest): Promise<ArtifactExportResult> => {
      asked.push(`${request.destination}${request.folder ? ` ${request.folder}` : ''}`)
      const files = ['Weeks.csv', 'Months.csv'].map(name => ({ name, mime: 'text/csv', sizeBytes: 3, base64: btoa('a,b') }))
      return { id: request.id, name: 'Sheet', version: 1, format: request.format, destination: request.destination, files: request.destination === 'folder' ? files.map(file => ({ ...file, base64: undefined, path: `/picked/${file.name}` })) : files }
    }
    const host = createTestHost({
      logger: createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} }),
      capabilities: { localFolders },
      api: {
        exportArtifact,
        openFolderDialog: async () => { asked.push('folder dialog'); return '/picked' },
        saveTextFile: async (options: { defaultFileName: string; content: string }) => { saved.push(options.defaultFileName); texts.push(options.content); return { filePath: options.defaultFileName } },
      },
    })
    g.window = { electronAPI: host.api }
    installAppHost(host)
    return { asked, saved, texts }
  }

  const run = () => runArtifactExport({ workspaceId: 'ws', artifact: { id: 'sheet-1', type: 'sheet' }, version: 1, format: 'csv', destination: 'download' })

  it('the web (no folders of the person\'s own): each file is downloaded, no folder is asked for', async () => {
    const { asked, saved } = install(false)
    const result = await run()
    expect(asked).toEqual(['download'])
    expect(saved).toEqual(['Weeks.csv', 'Months.csv'])
    expect(result?.files.map(file => file.path)).toEqual(['Weeks.csv', 'Months.csv'])
  })

  it('the grid\'s own CSV button writes a file whose Chinese Excel shows right', async () => {
    const { saved, texts } = install(false)
    await saveSheetCsv('七天试算.csv', '日期,订单数\r\n')
    expect(saved).toEqual(['七天试算.csv'])
    expect(texts).toEqual(['\uFEFF日期,订单数\r\n'])
  })

  it('the desktop: one folder for all of them, as before', async () => {
    const { asked, saved } = install(true)
    await run()
    expect(asked).toEqual(['folder dialog', 'folder /picked'])
    expect(saved).toEqual([])
  })
})
