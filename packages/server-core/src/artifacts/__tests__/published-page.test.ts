/**
 * SHW-3: the page of a creation as it goes out with an address, for every type, over a real store in a temp workspace. What draws pictures (slides, a
 * design, a drawing of Mermaid) is a stand-in here; the real one runs in `apps/cloud-runner` and in the walk by hand.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ARTIFACT_TYPES, type ArtifactType } from '@nexgile/core/types'
import { credentialsInText } from '@nexgile/shared/artifacts/secret-patterns'
import { ArtifactPageNotBuiltError } from '@nexgile/shared/artifacts/page-types'
import { artifactPaths, ArtifactStoreError, changeArtifactConfig } from '@nexgile/shared/artifacts/store'
import { builtKitReader } from '../../../../shared/src/artifacts/__tests__/kit-source'
import { setAppBuildKit, stopAppBuildWorker } from '../app-build'
import type { ArtifactExportBuilders } from '../export'
import { publishedPage } from '../published-page'
import { ArtifactService, type ArtifactWorkspace } from '../service'

const FIXTURES = join(import.meta.dir, '..', '..', '..', '..', '..', 'apps', 'electron', 'e2e', 'fixtures', 'artifacts')
const fixture = (name: string) => readFileSync(join(FIXTURES, name), 'utf8')
const AWS_KEY = ['AKIA', 'Z7QW3RTY', 'UIOP4ASD'].join('')
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))

let workspace: ArtifactWorkspace
let service: ArtifactService
const visual: ArtifactExportBuilders['visual'] = async ({ format, name, type }) =>
  Array.from({ length: type === 'design' || type === 'slides' ? 2 : 1 }, (_, i) => ({ name: `${name} ${i + 1}.${format}`, mime: 'image/png', bytes: format === 'svg' ? new TextEncoder().encode('<svg viewBox="0 0 9 9"><path d="M0 0h9"/></svg>') : PNG }))

beforeEach(() => {
  workspace = { id: 'ws-1', rootPath: mkdtempSync(join(tmpdir(), 'published-page-')) }
  service = new ArtifactService()
})
afterEach(() => rmSync(workspace.rootPath, { recursive: true, force: true }))
afterAll(() => {
  setAppBuildKit(null)
  stopAppBuildWorker()
})

async function make(type: ArtifactType, content: string, more: object = {}): Promise<string> {
  const written = await service.create(workspace, { type, name: `Sample ${type}`, description: `A ${type}.`, icon: 'note', content, ...more } as never, { kind: 'agent', facts: { sessionId: 'chat-1', turnId: 'm1' } })
  if (!('config' in written)) throw new Error(`create failed: ${JSON.stringify(written)}`)
  return written.config.id
}
const allow = (id: string, capabilities: string[]) => changeArtifactConfig(workspace.rootPath, id, (config) => ({ ...config, capabilities }) as never)
/** Changes a file of the creation behind the store's back, as somebody with an editor can. */
function rewrite(id: string, from: string, to: string): void {
  const files = readdirSync(artifactPaths(workspace.rootPath, id).folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
  const file = files.find((path) => readFileSync(path, 'utf8').includes(from))!
  writeFileSync(file, readFileSync(file, 'utf8').replace(from, to))
}
const page = (id: string) => publishedPage({ workspace, service, kit: builtKitReader(), builders: { visual } }, id)

describe('publishedPage', () => {
  const SAMPLES: Record<Exclude<ArtifactType, 'app'>, [content: string, shows: string, more?: object]> = {
    doc: ['# Launch plan\n\nShip it on Friday.', 'Ship it on Friday.'],
    code: ['const a = 1 < 2 && "x"', 'const a = 1 &lt; 2 &amp;&amp; &quot;x&quot;', { language: 'ts' }],
    html: ['<!doctype html><title>x</title><h1>Team dashboard</h1><script>document.body.dataset.ran = "yes"</script>', '<h1>Team dashboard</h1>'],
    svg: ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><circle r="2"/></svg>', '<circle'],
    mermaid: ['graph TD; A-->B', '<path d="M0 0h9"/>'],
    slides: [JSON.stringify({ slides: [{ title: 'One' }, { title: 'Two' }] }), 'Slide 2 of 2'],
    design: [fixture('design.json'), 'data:image/png;base64,'],
    sheet: [JSON.stringify({ sheets: [{ name: 'Costs', cells: { A1: { v: 'item' }, B1: { v: 'cost' }, A2: { v: 'pens' }, B2: { f: '=2+3' } } }, { name: 'Notes', cells: { A1: { v: '<b>x' } } }] }), '&lt;b&gt;x'],
    data: [fixture('data.json'), 'Median build'],
    whiteboard: [fixture('whiteboard.json'), '<path d="M0 0h9"/>'],
  }

  it('has a sample of every type but the app, which is below', () => {
    expect(Object.keys(SAMPLES).concat('app').toSorted()).toEqual([...ARTIFACT_TYPES].toSorted())
  })

  for (const [type, [content, shows, more]] of Object.entries(SAMPLES) as Array<[ArtifactType, [string, string, object?]]>) {
    it(`${type}: one document that needs nothing else`, async () => {
      const id = await make(type, content, more)
      const made = await page(id)
      expect(made).toMatchObject({ id, name: `Sample ${type}`, type, version: 1, collections: [], declares: [], keys: [] })
      expect(made.html).toContain(shows)
      expect(made.html).toMatch(/^\s*<!doctype html>/i)
      // Nothing is loaded from anywhere, and nothing of the kit looks like a key to the platform, which looks once more
      expect(made.html).not.toMatch(/<script[^>]+src=|<link[^>]+href="(?!data:)|<img[^>]+src="(?!data:)|(?:src|href)="kit:/)
      expect(credentialsInText(made.html)).toEqual([])
      // The same creation gives the same page: what a person looked at can be asked for again
      expect((await page(id)).html).toBe(made.html)
    })
  }

  it('a sheet: its numbers worked out, each sheet a table', async () => {
    const { html } = await page(await make('sheet', SAMPLES.sheet[0]))
    expect(html).toMatch(/<t[dh][^>]*>pens<\/t[dh]>/)
    expect(html).toMatch(/<t[dh][^>]*>5<\/t[dh]>/)
    expect(html).toContain('Notes')
  })

  it('the kit is inside: a page that uses it needs no file of the app', async () => {
    const { html } = await page(await make('html', '<!doctype html><link rel="stylesheet" href="kit:artifact-theme.css"><script src="kit:chart.js"></script><h1>Kit</h1>'))
    expect(html).not.toMatch(/(?:src|href)="kit:/)
    expect(html).toContain('<h1>Kit</h1>')
  })

  it('what a page keeps goes along beside it, and what it can not do outside is named', async () => {
    const id = await make('html', '<!doctype html><script>window.nexgile.db.collection("notes")</script>')
    await allow(id, ['db', 'ai', 'files', 'artifact', 'downloads'])
    await service.writeRows(workspace, id, [{ op: 'set', collection: 'notes', id: 'a', data: { text: 'one' } }], 'agent')
    const made = await page(id)
    expect(made.declares.toSorted()).toEqual(['ai', 'artifact', 'db', 'downloads', 'files'])
    expect(made.needs.toSorted()).toEqual(['files', 'model', 'saves_itself'])
    expect(made.collections).toMatchObject([{ name: 'notes', rows: [{ id: 'a', data: { text: 'one' }, by: 'agent' }] }])
    // The rows are the platform's from then on: neither they nor a bridge are in the page
    expect(made.html).not.toContain('"one"')
  })

  it('keys and personal data: in the text with their lines, in what is kept without, never the value', async () => {
    const id = await make('html', '<!doctype html>\n<p>Write to mia.keller@posteo-mail.de</p>\n<script>\nconst id = "later"\n</script>')
    await allow(id, ['db'])
    // The store takes no content with a key; a file that somebody edited by hand can have one
    rewrite(id, 'later', AWS_KEY)
    await service.writeRows(workspace, id, [{ op: 'set', collection: 'people', id: 'a', data: { mail: 'tom.berger@posteo-mail.de', note: 'soon' } }], 'user')
    rewrite(id, '"soon"', JSON.stringify(AWS_KEY))
    const made = await page(id)
    expect(made.keys.map(({ line }) => line)).toEqual([4, null])
    expect(made.personal).toEqual([{ kind: 'email', count: 2, lines: [2] }])
    expect(JSON.stringify([made.keys, made.personal])).not.toMatch(/AKIA|mia|tom/)
  })

  it('a picture inside the page is not read as text', async () => {
    const digits = Buffer.from(Uint8Array.from({ length: 6000 }, (_, i) => (i * 7919) % 256)).toString('base64')
    const made = await page(await make('html', `<!doctype html><img src="data:image/png;base64,${digits}">`))
    expect([made.keys, made.personal]).toEqual([[], []])
    expect(made.html).toContain(digits)
  })

  it('80 slides with pictures, 12 MB as a page: drawn in a moment', async () => {
    const picture = Uint8Array.from({ length: 112_000 }, (_, i) => (i * 7919 + (i >> 7)) % 256)
    let share = 0
    const slides: ArtifactExportBuilders['visual'] = async ({ name, pictureBytes }) => {
      share = (pictureBytes ?? 0) / 80
      return Array.from({ length: 80 }, (_, i) => ({ name: `${name} ${i + 1}.png`, mime: 'image/webp', bytes: picture, words: `Cake ${i + 1} of "Eva"` }))
    }
    const id = await make('slides', JSON.stringify({ slides: Array.from({ length: 80 }, (_, i) => ({ title: `Slide ${i}` })) }))
    const from = performance.now()
    const made = await publishedPage({ workspace, service, kit: builtKitReader(), builders: { visual: slides } }, id)
    expect(Buffer.byteLength(made.html)).toBeGreaterThan(11 * 1024 * 1024)
    expect(made.html).toContain('Slide 80 of 80')
    // The host is told what they may have together, and a page of 20 MB holds them; who can not see a slide hears what is on it
    expect(share).toBeGreaterThan(picture.length)
    expect(share * 80 * 4 / 3).toBeLessThan(20 * 1024 * 1024 - 500_000)
    expect(made.html).toContain('data:image/webp;base64,')
    expect(made.html).toContain('alt="Cake 80 of &quot;Eva&quot;"')
    expect(performance.now() - from).toBeLessThan(5_000)
  }, 20_000)

  it('an app: its built page; one whose page is gone and can not be built, and a creation that is not there', async () => {
    setAppBuildKit(builtKitReader())
    const id = await make('app', 'export default function App() { return <p>Hello shop</p> }')
    expect((await page(id)).html).toContain('Hello shop')
    const paths = artifactPaths(workspace.rootPath, id)
    rmSync(paths.builtPage(1))
    expect((await page(id)).html).toContain('Hello shop')
    rmSync(paths.builtPage(1))
    rewrite(id, 'Hello shop</p> }', 'Hello shop')
    await expect(page(id)).rejects.toBeInstanceOf(ArtifactPageNotBuiltError)
    await expect(page('never-was')).rejects.toBeInstanceOf(ArtifactStoreError)
  }, 60_000)
})
