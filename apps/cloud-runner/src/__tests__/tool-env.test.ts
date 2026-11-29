/**
 * RUN-01 step 9: the environment the agent's document tools need (NEXGILE_UV, NEXGILE_SCRIPTS, PATH...).
 */
import { describe, expect, it } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { REPO_ROOT } from '../config.ts'
import { buildToolEnv, TOOL_ENV_UNSET } from '../tool-env.ts'

const KEY = `${process.platform}-${process.arch}`

function layout(opts: { uv?: boolean; vendorBun?: boolean; scripts?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'tool-env-'))
  mkdirSync(join(root, 'resources', 'bin', KEY), { recursive: true })
  if (opts.scripts !== false) mkdirSync(join(root, 'resources', 'scripts'), { recursive: true })
  if (opts.uv) executable(join(root, 'resources', 'bin', KEY, 'uv'))
  if (opts.vendorBun) executable(join(root, 'vendor', 'bun', 'bun'))
  return root
}

function executable(path: string) {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, '#!/bin/sh\nexit 0\n')
  chmodSync(path, 0o755)
}

/** A PATH with nothing on it (no uv), so the fallback is predictable on any machine. */
function emptyPath(): string {
  return mkdtempSync(join(tmpdir(), 'empty-path-'))
}

function collect() {
  const warnings: Array<[string, string]> = []
  return { warnings, warn: (binary: string, detail: string) => warnings.push([binary, detail]) }
}

describe('buildToolEnv', () => {
  it('points every variable at the bundled assets and puts resources/bin first on PATH', () => {
    const root = layout({ uv: true })
    const { warnings, warn } = collect()
    const env = buildToolEnv({ resourcesBase: root, appRoot: '/app', version: '1.2.3', platformKey: KEY, bunRuntime: process.execPath }, { PATH: '/usr/bin' }, warn)
    expect(env).toMatchObject({
      NEXGILE_IS_PACKAGED: '0',
      NEXGILE_RESOURCES_BASE: root,
      NEXGILE_RESOURCES_PATH: join(root, 'resources'),
      NEXGILE_APP_ROOT: '/app',
      NEXGILE_SCRIPTS: join(root, 'resources', 'scripts'),
      NEXGILE_AGENT_VERSION: '1.2.3',
      NEXGILE_UV: join(root, 'resources', 'bin', KEY, 'uv'),
      NEXGILE_BUN: process.execPath,
    })
    expect(env.PATH.split(delimiter)).toEqual([join(root, 'resources', 'bin'), join(root, 'resources', 'bin', KEY), '/usr/bin'])
    expect(warnings).toEqual([])
    for (const name of TOOL_ENV_UNSET) expect(env[name]).toBeUndefined()
  })

  it('uses an absolute uv from PATH when none is bundled', () => {
    const root = layout()
    const pathDir = emptyPath()
    executable(join(pathDir, 'uv'))
    const { warnings, warn } = collect()
    const env = buildToolEnv({ resourcesBase: root, appRoot: '/app', version: '1', platformKey: KEY, bunRuntime: process.execPath }, { PATH: pathDir }, warn)
    expect(env.NEXGILE_UV).toBe(join(pathDir, 'uv'))
    expect(warnings).toEqual([])
  })

  it('warns once, naming uv, when uv is neither bundled nor on PATH', () => {
    const root = layout()
    const { warnings, warn } = collect()
    const env = buildToolEnv({ resourcesBase: root, appRoot: '/app', version: '1', platformKey: KEY, bunRuntime: process.execPath }, { PATH: emptyPath() }, warn)
    expect(env.NEXGILE_UV).toBe('uv')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]![0]).toBe('uv')
    expect(warnings[0]![1]).toContain('document tools')
  })

  it('prefers a vendored Bun, then the runtime, and warns when there is neither', () => {
    const vendored = layout({ uv: true, vendorBun: true })
    expect(buildToolEnv({ resourcesBase: vendored, appRoot: '/a', version: '1', platformKey: KEY, bunRuntime: process.execPath }, {}).NEXGILE_BUN)
      .toBe(join(vendored, 'vendor', 'bun', 'bun'))

    const plain = layout({ uv: true })
    const { warnings, warn } = collect()
    const env = buildToolEnv({ resourcesBase: plain, appRoot: '/a', version: '1', platformKey: KEY, bunRuntime: null }, {}, warn)
    expect(env.NEXGILE_BUN).toBeUndefined()
    expect(warnings.map(w => w[0])).toEqual(['bun'])
  })

  it('uses the Bun running the runner by default', () => {
    const env = buildToolEnv({ resourcesBase: layout({ uv: true }), appRoot: '/a', version: '1', platformKey: KEY }, {})
    expect(env.NEXGILE_BUN).toBe(process.execPath)
  })

  it('warns when resources/scripts is missing', () => {
    const { warnings, warn } = collect()
    buildToolEnv({ resourcesBase: layout({ uv: true, scripts: false }), appRoot: '/a', version: '1', platformKey: KEY, bunRuntime: process.execPath }, {}, warn)
    expect(warnings.map(w => w[0])).toEqual(['scripts'])
  })

  it('looks for uv.exe on Windows', () => {
    const root = mkdtempSync(join(tmpdir(), 'tool-env-win-'))
    executable(join(root, 'resources', 'bin', 'win32-x64', 'uv.exe'))
    mkdirSync(join(root, 'resources', 'scripts'), { recursive: true })
    const env = buildToolEnv({ resourcesBase: root, appRoot: '/a', version: '1', platformKey: 'win32-x64', bunRuntime: process.execPath }, {})
    expect(env.NEXGILE_UV).toBe(join(root, 'resources', 'bin', 'win32-x64', 'uv.exe'))
  })

  it('finds the real document scripts in this checkout (apps/electron, what server:dev passes)', () => {
    const base = join(REPO_ROOT, 'apps', 'electron')
    const env = buildToolEnv({ resourcesBase: base, appRoot: REPO_ROOT, version: '0', platformKey: KEY, bunRuntime: process.execPath }, { PATH: process.env.PATH })
    expect(existsSync(join(env.NEXGILE_SCRIPTS, 'pdf_tool.py'))).toBe(true)
    expect(existsSync(join(base, 'resources', 'bin', 'pdf-tool'))).toBe(true)
    expect(env.PATH.split(delimiter)[0]).toBe(join(base, 'resources', 'bin'))
  })
})
