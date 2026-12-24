/**
 * Every `text-…` size class names a role that `packages/ui/src/styles/tokens.css` declares.
 *
 * Tailwind says nothing about a class it does not know: the text then has the size of whatever stands around it.
 * `text-label-xs` was written 54 times and never existed, so the small print of the workflows page, the knowledge
 * panel and the automation runs was larger than the titles beside it.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dir, '../..')
const SOURCES = ['apps/web/src', 'apps/electron/src', 'packages/ui/src', 'packages/app-ui/src']
const ROLE_CLASS = /(?<![\w-])text-((?:label|copy|caption|title|display|mono)(?:-[a-z0-9]+)*)(?![\w-])/g

function declaredRoles(): Set<string> {
  const css = readFileSync(join(root, 'packages/ui/src/styles/tokens.css'), 'utf8')
  return new Set([...css.matchAll(/^\s*--text-([a-z]+(?:-[a-z0-9]+)*):/gm)].map((m) => m[1]!))
}

describe('text size classes', () => {
  it('are all declared in tokens.css', async () => {
    const roles = declaredRoles()
    expect(roles.has('label-sm')).toBe(true)
    const unknown: string[] = []
    for (const folder of SOURCES) {
      for await (const file of new Bun.Glob('**/*.{ts,tsx}').scan({ cwd: join(root, folder) })) {
        if (file.includes('__tests__')) continue
        const text = await Bun.file(join(root, folder, file)).text()
        for (const m of text.matchAll(ROLE_CLASS)) {
          if (!roles.has(m[1]!)) unknown.push(`${folder}/${file}: text-${m[1]}`)
        }
      }
    }
    expect(unknown).toEqual([])
  })
})
