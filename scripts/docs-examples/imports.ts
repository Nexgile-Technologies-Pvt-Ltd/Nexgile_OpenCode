/** What the programs of the guides import from our packages: whether the package gives it. */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Glob } from 'bun'
import { ROOT, type Example } from './pages.ts'

/** The folder of each package of ours, by its name. */
const folders = new Map(await Promise.all([...new Glob('{packages,apps,sdks/clients}/*/package.json').scanSync(ROOT)].map(async (path): Promise<[string, string]> => [((await Bun.file(join(ROOT, path)).json()) as { name: string }).name, join(ROOT, path, '..')])))

/** Where an import leads. Null: to a package of somebody else, or to a file that whoever reads the guide has written. */
function sourceOf(from: string): string | null {
  // from the folder packages/<name>/src, as the guide for those who work on the repository has it
  if (from.startsWith('../../../')) return resolve(ROOT, from.slice('../../../'.length))
  const name = /^@nexgile\/[^/]+/.exec(from)?.[0]
  const folder = name && folders.get(name)
  return folder ? Bun.resolveSync(from, folder) : null
}

export async function wrongImports({ text }: Pick<Example, 'text'>): Promise<string[]> {
  const all = await Promise.all([...text.matchAll(/^import (type )?(?:\{([^}]*)\}|[\w*][^'{]*) from '([^']+)'/gm)].map(async ([, isType, names = '', from]) => {
    let source: string | null
    try {
      source = sourceOf(from!)
    } catch {
      return [`there is no "${from}"`]
    }
    if (source === null) return []
    if (!existsSync(source)) return [`there is no "${from}"`]
    const given = (await import(source)) as Record<string, unknown>
    const asked = isType ? [] : names.split(',').map((name) => name.trim().split(/\s+as\s+/)[0]!).filter((name) => name !== '' && !name.startsWith('type '))
    return asked.filter((name) => !Object.hasOwn(given, name)).map((name) => `"${from}" does not give ${name}`)
  }))
  return all.flat()
}
