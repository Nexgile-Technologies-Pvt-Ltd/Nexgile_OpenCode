/**
 * RUN-06 step 2: the package never imports Electron, the desktop app or the platform's server packages,
 * and never starts Chromium without its sandbox (scripts/__tests__/desktop-only-scope.test.ts checks the
 * other direction).
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

describe('the package stays on its side (RUN-06)', () => {
  const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })

  test('no source imports Electron, the desktop app or the platform\'s server packages', () => {
    const offenders = sources(join(import.meta.dir, '..')).flatMap((file) => {
      const specifiers = [...readFileSync(file, 'utf8').matchAll(/(?:from|import\(|require\()\s*['"]([^'"]+)['"]/g)].map(match => match[1]!)
      return specifiers
        .filter(specifier => /^electron($|\/)|^@nexgile\/(electron|web|cloud-runner|platform-api|db)($|\/)|(^|\/)apps\/|(^|\/)packages\/db($|\/)/.test(specifier))
        .map(specifier => `${file}: ${specifier}`)
    })
    expect(offenders).toEqual([])
  })

  test('Chromium is never started without its sandbox by the host', () => {
    const offenders = sources(join(import.meta.dir, '..')).filter(file => /no-sandbox|chromiumSandbox:\s*false/.test(readFileSync(file, 'utf8')))
    expect(offenders).toEqual([])
  })
})
