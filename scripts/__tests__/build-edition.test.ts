/**
 * PRV-07: which edition a build makes. Only `--taa` or the TAA build scripts make a TAA
 * build; an NEXGILE_EDITION left in a shell or .env is ignored. The define each bundler
 * gets, and the marker written next to the bundles.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  TRUSTED_EDITION_SOURCE,
  editionBunDefineArgs,
  editionChildEnv,
  editionBuilderArgs,
  editionDefineFlag,
  editionMarker,
  editionViteDefine,
  resolveBuildEdition,
} from '../build/edition'
import { parseBuildArgs } from '../build'

describe('resolveBuildEdition', () => {
  const quiet = () => {}

  it('is standard by default', () => {
    expect(resolveBuildEdition([], {}, quiet)).toBe('standard')
  })

  it('is taa with --taa or the TAA build scripts', () => {
    expect(resolveBuildEdition(['bun', 'build.ts', '--taa'], {}, quiet)).toBe('taa')
    expect(resolveBuildEdition([], { NEXGILE_EDITION: 'taa', NEXGILE_EDITION_SOURCE: TRUSTED_EDITION_SOURCE }, quiet)).toBe('taa')
  })

  it('ignores an ambient NEXGILE_EDITION, with a warning', () => {
    const warnings: string[] = []
    expect(resolveBuildEdition([], { NEXGILE_EDITION: 'taa' }, w => warnings.push(w))).toBe('standard')
    expect(resolveBuildEdition([], { NEXGILE_EDITION: 'taa', NEXGILE_EDITION_SOURCE: 'shell' }, w => warnings.push(w))).toBe('standard')
    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toContain('ignoring NEXGILE_EDITION=taa')
  })

  it('hands child builds the same edition', () => {
    expect(resolveBuildEdition([], editionChildEnv('taa'), quiet)).toBe('taa')
    expect(resolveBuildEdition([], editionChildEnv('standard'), quiet)).toBe('standard')
  })
})

describe('edition defines and marker', () => {
  it('bakes the edition in as a string literal for each bundler', () => {
    expect(editionDefineFlag('taa')).toBe('--define:__NEXGILE_EDITION__="taa"')
    expect(editionBunDefineArgs('standard')).toEqual(['--define', '__NEXGILE_EDITION__="standard"'])
    expect(editionViteDefine('taa')).toEqual({ __NEXGILE_EDITION__: '"taa"' })
    expect(editionMarker('taa')).toBe('nexgile-edition:taa\n')
  })

  it('is wired into the main, Pi agent server and renderer builds and the TAA scripts', () => {
    const root = join(import.meta.dir, '..', '..')
    const main = readFileSync(join(root, 'scripts/electron-build-main.ts'), 'utf-8')
    expect(main).toContain('editionDefineFlag(edition)')
    expect(main).toContain('define: editionViteDefine(edition)')
    expect(main).toContain('EDITION_MARKER_FILE')
    expect(readFileSync(join(root, 'apps/electron/vite.config.ts'), 'utf-8')).toContain('define: editionViteDefine(resolveBuildEdition(process.argv, process.env))')
    expect(readFileSync(join(root, 'scripts/electron-build-renderer.ts'), 'utf-8')).toContain('EDITION_MARKER_FILE')
    const scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8')).scripts as Record<string, string>
    expect(scripts['electron:build:taa']).toBe(`NEXGILE_EDITION=taa NEXGILE_EDITION_SOURCE=${TRUSTED_EDITION_SOURCE} bun run electron:build`)
    expect(parseBuildArgs(['--taa'], { platform: 'linux', arch: 'x64' }).taa).toBe(true)
  })

  it('a bundle built for one edition keeps it whatever the environment says', async () => {
    const entry = join(import.meta.dir, '..', '..', 'packages/shared/src/config/taa.ts')
    for (const edition of ['standard', 'taa'] as const) {
      const out = await Bun.build({ entrypoints: [entry], target: 'bun', format: 'esm', define: editionViteDefine(edition) })
      expect(out.success).toBe(true)
      const code = await out.outputs[0]!.text()
      expect(code).not.toContain('__NEXGILE_EDITION__')
      expect(code).not.toContain('process.env')
      const dir = join(import.meta.dir, '..', '..', 'node_modules', '.cache', 'prv07-edition')
      const file = join(dir, `taa-${edition}.mjs`)
      await Bun.write(file, code)
      const run = Bun.spawnSync(['bun', '-e', `const m = await import(${JSON.stringify(file)}); console.log(m.NEXGILE_EDITION, m.editionSentinel)`], {
        env: { ...process.env, NEXGILE_EDITION: edition === 'taa' ? 'standard' : 'taa', NEXGILE_EDITION_SOURCE: TRUSTED_EDITION_SOURCE },
        stdout: 'pipe',
      })
      expect(run.stdout.toString().trim()).toBe(`${edition} nexgile-edition:${edition}`)
    }
  })
})

describe('the TAA installer reads its own update feed (PRV-07)', () => {
  it('points app-update.yml at releases/taa/latest for a TAA build only', () => {
    expect(editionBuilderArgs('standard')).toEqual([])
    expect(editionBuilderArgs('taa')).toEqual(['-c.publish.url=https://code.nexgile.com/releases/taa/latest'])
    expect(editionBuilderArgs('taa', 'http://127.0.0.1:8787/')).toEqual(['-c.publish.url=http://127.0.0.1:8787/releases/taa/latest'])
  })

  it('is passed to electron-builder by scripts/build.ts and the release workflow', () => {
    const root = join(import.meta.dir, '..', '..')
    expect(readFileSync(join(root, 'scripts', 'build.ts'), 'utf-8')).toContain("editionBuilderArgs(args.taa ? 'taa' : 'standard')")
    const workflow = readFileSync(join(root, '.github', 'workflows', 'release.yml'), 'utf-8')
    expect(workflow).toContain('args+=(--taa)')
    expect(workflow).toContain('--edition "$EDITION"')
  })
})
