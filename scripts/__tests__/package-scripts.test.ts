/**
 * Issue #5: every file a package.json script runs must exist. The OSS export
 * left scripts pointing at files that were never published (scripts/build.ts,
 * scripts/release.ts, apps/marketing/...); this keeps that from coming back.
 */
import { describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'fs'
import { join, resolve } from 'path'

const ROOT = resolve(import.meta.dir, '..', '..')

const FILE_TOKEN = /^(?:\.\/)?[\w@.-]+(?:\/[\w@.-]+)*\.(?:ts|tsx|js|cjs|mjs|sh|ps1|json|yml|yaml)$/

/** Files (and `cd` folders) referenced by one script, resolved against the folder each command runs in. */
export function referencedFiles(script: string, packageDir: string): string[] {
  const files: string[] = []
  let cwd = packageDir
  for (const command of script.split(/&&|\|\||;|\|/)) {
    const tokens = command.trim().split(/\s+/).map(t => t.replace(/^["']|["']$/g, ''))
    if (tokens[0] === 'cd' && tokens[1]) {
      cwd = resolve(cwd, tokens[1])
      files.push(cwd)
      continue
    }
    for (const token of tokens) {
      // skip globs, variables, URLs and flags with inline values
      if (/[*$]|:\/\//.test(token) || token.startsWith('-')) continue
      if (FILE_TOKEN.test(token) && token.includes('/')) files.push(resolve(cwd, token))
    }
    // `bun run <file>`/`bun <file>` with a bare file name
    const runIndex = tokens.findIndex(t => t === 'bun' || t === 'node')
    const target = runIndex >= 0 ? tokens.slice(runIndex + 1).find(t => !t.startsWith('-') && t !== 'run' && t !== 'test') : undefined
    if (target && FILE_TOKEN.test(target) && !target.includes('/')) files.push(resolve(cwd, target))
  }
  return files
}

function scriptsOf(packageDir: string): Record<string, string> {
  return (JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf-8')) as { scripts?: Record<string, string> }).scripts ?? {}
}

describe('package.json scripts', () => {
  for (const dir of ['.', 'apps/electron']) {
    it(`${dir === '.' ? 'root' : dir}: every referenced file exists`, () => {
      const packageDir = resolve(ROOT, dir)
      const missing: string[] = []
      for (const [name, script] of Object.entries(scriptsOf(packageDir))) {
        for (const file of referencedFiles(script, packageDir)) {
          if (!existsSync(file)) missing.push(`${name}: ${file.slice(ROOT.length + 1)}`)
        }
      }
      expect(missing).toEqual([])
    })
  }

  it('finds files after cd, with bun run, and ignores flags and globs', () => {
    expect(referencedFiles('cd apps/electron && bun scripts/copy-assets.ts', ROOT)).toEqual([join(ROOT, 'apps/electron'), join(ROOT, 'apps/electron/scripts/copy-assets.ts')])
    expect(referencedFiles('bun run scripts/build.ts --platform=linux', ROOT)).toEqual([join(ROOT, 'scripts/build.ts')])
    expect(referencedFiles('vite build --config apps/webui/vite.config.ts', ROOT)).toEqual([join(ROOT, 'apps/webui/vite.config.ts')])
    expect(referencedFiles("for f in $(find . -name '*.isolated.ts'); do bun test \"$f\"; done", ROOT)).toEqual([])
  })

  it('has the release scripts the release and rollout workflows use', () => {
    const scripts = scriptsOf(ROOT)
    for (const name of ['build', 'release', 'release:publish', 'release:rollout', 'release:verify-signature', 'check-version']) {
      expect(scripts[name]).toBeDefined()
    }
  })
})
