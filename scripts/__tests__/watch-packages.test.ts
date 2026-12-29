import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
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
    writeFileSync(join(folder, 'packages', 'shared', 'package.json'), '{ "name": "shared" }\n')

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

  it('serves the last one of many replacements that come within milliseconds, as a rebase makes them', async () => {
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-watch-packages-')))
    const app = join(folder, 'apps', 'web', 'src')
    const source = join(folder, 'packages', 'shared', 'src')
    mkdirSync(app, { recursive: true })
    mkdirSync(source, { recursive: true })
    const module = join(source, 'words.ts')
    const word = (text: string) => `export const word = "${text}"\n`
    writeFileSync(module, word('first'))
    writeFileSync(join(folder, 'packages', 'shared', 'package.json'), '{ "name": "shared" }\n')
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
    for (const [round, pause] of [0, 1, 3, 10, 25, 60].entries()) {
      for (let i = 0; i < 6; i++) {
        const saved = join(source, 'words.ts.saving')
        writeFileSync(saved, word(`${round}-${i}`))
        renameSync(saved, module)
        // somebody has the page open, so the server reads the module in between
        void server.transformRequest(`/@fs/${module.replace(/\\/g, '/').replace(/^\//, '')}`).catch(() => undefined)
        await Bun.sleep(pause)
      }
      expect({ pause, code: await servedWith(module, `${round}-5`) }).toEqual({ pause, code: expect.stringContaining(`${round}-5`) })
    }
  }, 90_000)

  it('finds a module that a pull added to a package\'s exports, without a new start', async () => {
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-watch-packages-')))
    const app = join(folder, 'apps', 'web')
    const shared = join(folder, 'packages', 'shared')
    mkdirSync(join(app, 'node_modules', '@words'), { recursive: true })
    mkdirSync(join(shared, 'src'), { recursive: true })
    symlinkSync(shared, join(app, 'node_modules', '@words', 'shared'), 'junction')
    const manifest = (...modules: string[]) => JSON.stringify({ name: '@words/shared', type: 'module', exports: Object.fromEntries(modules.map(name => [`./${name}`, `./src/${name}.ts`])) })
    writeFileSync(join(shared, 'package.json'), manifest('old'))
    writeFileSync(join(shared, 'src', 'old.ts'), 'export const word = "old"\n')
    writeFileSync(join(app, 'old.ts'), 'export * from "@words/shared/old"\n')
    writeFileSync(join(app, 'new.ts'), 'export * from "@words/shared/new"\n')

    server = await createServer({
      configFile: false,
      root: app,
      cacheDir: join(folder, 'cache'),
      logLevel: 'silent',
      server: { middlewareMode: true, ws: false, fs: { allow: [folder] } },
      optimizeDeps: { noDiscovery: true },
      plugins: [watchPackages(folder)],
    })
    expect((await server.transformRequest('/old.ts'))?.code).toContain('old')
    await expect(server.transformRequest('/new.ts')).rejects.toThrow('./new')

    writeFileSync(join(shared, 'src', 'new.ts'), 'export const word = "new"\n')
    // Gone for a while, as during a rebase. Vite reads it once more, and no longer watches it.
    rmSync(join(shared, 'package.json'))
    await Bun.sleep(400)
    writeFileSync(join(shared, 'package.json'), manifest('old'))
    await expect(server.transformRequest('/new.ts')).rejects.toThrow('./new')
    await Bun.sleep(400)
    const saved = join(shared, 'package.json.saving')
    writeFileSync(saved, manifest('old', 'new'))
    renameSync(saved, join(shared, 'package.json'))
    const end = Date.now() + 10_000
    let code = ''
    while (!code && Date.now() < end) {
      code = await server.transformRequest('/new.ts').then(result => result?.code ?? '', () => '')
      if (!code) await Bun.sleep(50)
    }
    expect(code).toContain('/src/new.ts')
  }, 60_000)
})
