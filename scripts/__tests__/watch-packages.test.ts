import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer, type ViteDevServer } from 'vite'
import { packageSources, watchPackages } from '../build/watch-packages'

const REPOSITORY = resolve(import.meta.dir, '../..')

let folder = ''
let server: ViteDevServer | undefined

afterEach(async () => {
  await server?.close()
  server = undefined
  if (folder) rmSync(folder, { recursive: true, force: true })
  folder = ''
})

/** What the server answers for the module, asked again until it holds `text` (at most 10 seconds). */
async function servedWith(module: string, text: string): Promise<string> {
  const end = Date.now() + 10_000
  for (;;) {
    const code = (await server!.transformRequest(`/@fs/${module.replace(/\\/g, '/').replace(/^\//, '')}`))?.code ?? ''
    if (code.includes(text) || Date.now() > end) return code
    await Bun.sleep(50)
  }
}

describe('watchPackages', () => {
  it('names the src folder of every package of this repository', () => {
    const sources = packageSources(REPOSITORY)
    expect(sources).toContain(join(REPOSITORY, 'packages', 'app-ui', 'src'))
    expect(sources).toContain(join(REPOSITORY, 'packages', 'shared', 'src'))
    expect(packageSources(join(REPOSITORY, 'no such folder'))).toEqual([])
  })

  it('serves a package\'s module as it is after git or an editor replaced the file, each time', async () => {
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-watch-packages-')))
    const app = join(folder, 'apps', 'web', 'src')
    const source = join(folder, 'packages', 'shared', 'src')
    mkdirSync(app, { recursive: true })
    mkdirSync(source, { recursive: true })
    const module = join(source, 'words.ts')
    writeFileSync(module, 'export const word = "first"\n')

    server = await createServer({
      configFile: false,
      root: app,
      cacheDir: join(folder, 'cache'),
      logLevel: 'silent',
      server: { middlewareMode: true, ws: false, fs: { allow: [folder] } },
      optimizeDeps: { noDiscovery: true },
      plugins: [watchPackages(folder)],
    })
    expect(await servedWith(module, 'first')).toContain('first')

    // Deleted and written anew, as git does
    rmSync(module)
    writeFileSync(module, 'export const word = "second"\n')
    expect(await servedWith(module, 'second')).toContain('second')

    // Saved through a second file, as some editors do
    const saved = join(source, 'words.ts.saving')
    writeFileSync(saved, 'export const word = "third"\n')
    renameSync(saved, module)
    expect(await servedWith(module, 'third')).toContain('third')

    // Gone for a while (another branch), then back
    rmSync(module)
    await Bun.sleep(400)
    writeFileSync(module, 'export const word = "fourth"\n')
    expect(await servedWith(module, 'fourth')).toContain('fourth')
  }, 60_000)
})
