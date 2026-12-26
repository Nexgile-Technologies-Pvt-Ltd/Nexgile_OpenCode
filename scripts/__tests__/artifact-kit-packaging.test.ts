/**
 * ART-66 (#308): the packaged app on every platform carries the artifact kit, the React app modules
 * included. Each platform's packaging (scripts/build/darwin.ts, linux.ts, win32.ts) checks its packaged
 * `app` folder with `verifyPackagedArtifactKit`; this tests that check and that every platform calls it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { appendFileSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join, resolve } from 'path'
import * as yaml from 'js-yaml'
import { artifactKitProblems, verifyPackagedArtifactKit } from '../build/common'
import { SOURCE_KIT_DIR, writeAppModules } from '../artifact-kit-app'

const ROOT = resolve(import.meta.dir, '..', '..')

let work: string
beforeEach(() => { work = mkdtempSync(join(tmpdir(), 'nexgile-kit-packaging-')) })
afterEach(() => { rmSync(work, { recursive: true, force: true }) })

/** A packaged `app` folder whose kit is assembled the way copy-assets.ts does it. */
async function packagedApp(): Promise<{ app: string; kit: string }> {
  const app = join(work, 'resources', 'app')
  const kit = join(app, 'dist', 'resources', 'artifact-kit')
  cpSync(SOURCE_KIT_DIR, kit, { recursive: true })
  const manifest = JSON.parse(readFileSync(join(kit, 'manifest.json'), 'utf8')) as { files: Array<{ file: string; copiedFrom?: string }> }
  for (const entry of manifest.files.filter(item => item.copiedFrom)) {
    const to = join(kit, ...entry.file.split('/'))
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(join(ROOT, 'node_modules', ...entry.copiedFrom!.split('/')), to)
  }
  await writeAppModules(kit)
  // ART-67: the app compiler's worker and wasm beside main.cjs (scripts/build/app-build-worker.ts)
  writeFileSync(join(app, 'dist', 'app-build-worker.mjs'), '// worker\n')
  writeFileSync(join(app, 'dist', 'esbuild.wasm'), new Uint8Array([0, 97, 115, 109]))
  return { app, kit }
}

describe('the packaged artifact kit', () => {
  it('passes with every manifest file, the app modules included', async () => {
    const { app, kit } = await packagedApp()
    expect(artifactKitProblems(kit)).toEqual([])
    expect(() => verifyPackagedArtifactKit(app)).not.toThrow()
  }, 30_000)

  it('fails when an app module is missing or changed', async () => {
    const { app, kit } = await packagedApp()
    unlinkSync(join(kit, 'app', 'recharts.mjs'))
    appendFileSync(join(kit, 'app', 'react.mjs'), '\n')
    const problems = artifactKitProblems(kit)
    expect(problems).toContain('kit:app/recharts.mjs is missing')
    expect(problems.some(problem => problem.startsWith('kit:app/react.mjs has sha256 '))).toBe(true)
    expect(() => verifyPackagedArtifactKit(app)).toThrow(/the packaged artifact kit is incomplete/)
  }, 30_000)

  it('fails when the app compiler is missing (ART-67)', async () => {
    const { app } = await packagedApp()
    unlinkSync(join(app, 'dist', 'esbuild.wasm'))
    expect(() => verifyPackagedArtifactKit(app)).toThrow(/the app compiler's esbuild\.wasm is missing/)
  }, 30_000)

  it('fails when there is no kit', () => {
    expect(() => verifyPackagedArtifactKit(join(work, 'nothing'))).toThrow(/no artifact kit at/)
  })

  it('is checked by the packaging of macOS, Linux and Windows', () => {
    const read = (file: string) => readFileSync(join(ROOT, 'scripts', 'build', file), 'utf8')
    expect(read('darwin.ts')).toContain("verifyPackagedArtifactKit(join(appPath, 'Contents', 'Resources', 'app'));")
    expect(read('linux.ts')).toContain("verifyPackagedArtifactKit(join(unpackedPath, 'resources', 'app'));")
    expect(read('win32.ts')).toContain("verifyPackagedArtifactKit(join(unpackedPath, 'resources', 'app'));")
  })

  it('ships from dist/, which no packaging rule leaves out', () => {
    const config = yaml.load(readFileSync(join(ROOT, 'apps', 'electron', 'electron-builder.yml'), 'utf-8')) as { files: string[]; asar: boolean }
    expect(config.files).toContain('dist/**/*')
    expect(config.asar).toBe(false)
    for (const rule of config.files.filter(item => item.startsWith('!'))) {
      expect(rule, rule).not.toMatch(/mjs|wasm|artifact-kit|dist\/resources\/?\*/)
    }
  })
})
