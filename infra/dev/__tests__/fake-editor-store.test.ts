import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { FakeEditorStore } from '../fake-editor-store.ts'
import { LAYER_FILES, layerFiles, LAYERS_PATH } from '../layer-files.ts'

const started = (handle: Parameters<typeof createServer>[1]): Promise<{ server: Server; at: string }> =>
  new Promise((resolve) => {
    const server = createServer(handle as never)
    server.listen(0, '127.0.0.1', () => resolve({ server, at: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }))
  })

describe('the made-up store of extensions', () => {
  const store = new FakeEditorStore()
  let server: Server
  let at = ''
  beforeAll(async () => {
    ({ server, at } = await started((req: never, res: never) => {
      const [request, response] = [req, res] as unknown as Parameters<FakeEditorStore['answer']>
      const read = async (): Promise<string> => { const parts: Buffer[] = []; for await (const part of request) parts.push(part as Buffer); return Buffer.concat(parts).toString() }
      void store.answer(request, response, new URL(request.url!, 'http://x'), read).then((isMine) => { if (!isMine) response.writeHead(404).end('not mine') })
    }))
  })
  afterAll(() => server.close())
  const ask = async (criteria: { filterType: number; value: string }[]) => {
    const answer = await fetch(`${at}/editor-store/vscode/gallery/extensionquery`, { method: 'POST', body: JSON.stringify({ filters: [{ criteria }] }) })
    return ((await answer.json()) as { results: [{ extensions: { extensionName: string; versions: { version: string; files: { assetType: string; source: string }[] }[] }[] }] }).results[0].extensions
  }

  test('finds by name, by id and by words, and hands out a package that holds the extension', async () => {
    expect((await ask([{ filterType: 8, value: 'Microsoft.VisualStudio.Code' }])).map((one) => one.extensionName)).toEqual(['shop-tools', 'curious'])
    expect((await ask([{ filterType: 10, value: 'hello' }])).map((one) => one.extensionName)).toEqual(['shop-tools'])
    expect(await ask([{ filterType: 7, value: 'made-up.none' }])).toEqual([])
    const [one] = await ask([{ filterType: 7, value: 'Made-up.Shop-tools' }])
    expect(one!.versions.map(({ version }) => version)).toEqual(['1.2.0', '1.1.0'])
    const file = one!.versions[1]!.files.find(({ assetType }) => assetType.endsWith('VSIXPackage'))!
    const held = unzipSync(new Uint8Array(await (await fetch(file.source)).arrayBuffer()))
    expect(JSON.parse(Buffer.from(held['extension/package.json']!).toString())).toMatchObject({ name: 'shop-tools', publisher: 'made-up', version: '1.1.0' })
    expect(Object.keys(held)).toContain('extension.vsixmanifest')
    for (const wrong of ['/editor-store/vscode/asset/made-up/shop-tools/9.9.9/Microsoft.VisualStudio.Services.VSIXPackage', '/editor-store/other', '/elsewhere']) expect((await fetch(`${at}${wrong}`)).status).toBe(404)
  })

  test('is away when a test says so, and counts what was asked', async () => {
    const say = (state: string) => fetch(`${at}/_dev/editor-store`, { method: 'POST', body: JSON.stringify({ state }) })
    expect((await say('broken')).status).toBe(400)
    await say('away')
    expect((await fetch(`${at}/editor-store/vscode/gallery/made-up/curious/latest`)).status).toBe(503)
    await say('ok')
    expect((await fetch(`${at}/editor-store/vscode/gallery/made-up/curious/latest`)).status).toBe(200)
    expect(((await (await fetch(`${at}/_dev/editor-store`)).json()) as { asked: Record<string, number> }).asked['/vscode/gallery/made-up/curious/latest']).toBe(2)
  })
})

describe('the programs that a workspace fetches', () => {
  const folder = mkdtempSync(join(tmpdir(), 'layer-files-'))
  afterAll(() => rmSync(folder, { recursive: true, force: true }))

  test('come from their publisher once, whole or not at all', async () => {
    const [[name, { url, bytes }]] = [...LAYER_FILES] as [[string, { url: string; bytes: number }]]
    const asked: string[] = []
    let sent = new Uint8Array(3)
    const give = layerFiles(folder, async (address) => { asked.push(address); return new Response(sent) })
    const { server, at } = await started((req: never, res: never) => { void give((req as { url: string }).url, res) })
    try {
      const cut = await fetch(`${at}${LAYERS_PATH}${name}`)
      expect([cut.status, await cut.text()]).toEqual([502, `the publisher sent 3 of ${bytes} bytes`])
      expect(readdirSync(folder)).toEqual([])
      expect((await fetch(`${at}${LAYERS_PATH}../secret`)).status).toBe(404)
      expect((await fetch(`${at}${LAYERS_PATH}other.tar.gz`)).status).toBe(404)
      writeFileSync(join(folder, name), new Uint8Array(bytes))
      const answer = await fetch(`${at}${LAYERS_PATH}${name}`)
      expect([answer.status, (await answer.arrayBuffer()).byteLength]).toEqual([200, bytes])
      expect(asked).toEqual([url])
    } finally {
      server.close()
    }
  }, 30_000)
})
