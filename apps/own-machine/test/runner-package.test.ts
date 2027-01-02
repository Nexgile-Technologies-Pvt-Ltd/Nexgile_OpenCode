/** MCH-11: the program of a workspace for Windows and macOS has every file that it loads. In the first package one was missing, and no workspace started. */
import { expect, test } from 'bun:test'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, posix, resolve } from 'node:path'
import { sourceFiles } from '../scripts/runner-package.ts'

const ROOT = resolve(import.meta.dir, '../../..')

test('everything that the runner imports is in the package', () => {
  const files = new Set(sourceFiles())
  const loaders = { ts: 'ts', tsx: 'tsx', js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx' } as const
  const scan = Object.fromEntries(Object.values(loaders).map((loader) => [loader, new Bun.Transpiler({ loader })]))
  const packages = new Map([...files].filter((f) => /^(?:apps|packages)\/[^/]+\/package\.json$/.test(f)).map((f) => {
    const { name, exports, main } = JSON.parse(readFileSync(join(ROOT, f), 'utf8')) as { name: string; exports?: Record<string, unknown>; main?: string }
    return [name, { at: dirname(f), exports: exports ?? { '.': main } }] as const
  }))
  /** The file of this repository that `name` means in `from`; null for a package of somebody else. */
  const found = (name: string, from: string): string | null => {
    if (!name.startsWith('.')) {
      const own = [...packages].find(([one]) => name === one || name.startsWith(`${one}/`))
      const to = own?.[1].exports[`.${name.slice(own[0].length)}`]
      const file = typeof to === 'string' ? to : (to as { import?: string; default?: string; bun?: string } | undefined)?.bun ?? (to as { import?: string } | undefined)?.import ?? (to as { default?: string } | undefined)?.default
      return own && typeof file === 'string' ? posix.join(own[1].at, file) : null
    }
    const path = posix.join(posix.dirname(from), name).replace(/\.js$/, '')
    return ['', '.ts', '.tsx', '.js', '/index.ts', '/index.tsx', '/index.js'].map((end) => path + end).find((one) => existsSync(join(ROOT, one)) && statSync(join(ROOT, one)).isFile()) ?? name
  }
  const missing: string[] = []
  const seen = new Set<string>()
  // some of its files are programs of their own, such as the gateway of a workspace
  const waiting = [...files].filter((file) => file.startsWith('apps/cloud-runner/src/'))
  for (let file = waiting.pop(); file; file = waiting.pop()) {
    if (seen.has(file)) continue
    seen.add(file)
    const loader = loaders[file.split('.').at(-1) as keyof typeof loaders]
    if (!loader) continue
    for (const { path } of scan[loader]!.scanImports(readFileSync(join(ROOT, file), 'utf8').replace(/^#!.*/, ''))) {
      const to = found(path, file)
      if (!to || to.includes('/dist/')) continue
      if (files.has(to)) waiting.push(to)
      else missing.push(`${file}: ${to}`)
    }
  }
  expect(seen).toContain('infra/runner/security/provider-hosts.json')
  expect(missing).toEqual([])
})
