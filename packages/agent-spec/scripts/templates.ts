/**
 * Writes the packages of `packages/agent-spec/templates` into `src/templates/files`, where the command line and Studio take them from:
 *
 *   bun packages/agent-spec/scripts/templates.ts           # write them
 *   bun packages/agent-spec/scripts/templates.ts --check   # exit 1 when one is old
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { TEMPLATE_IDS } from '../src/templates/index.ts'
import { filesOf } from './check-folder.ts'

const root = join(import.meta.dir, '..')

export function moduleOf(id: string): string {
  const files = [...filesOf(join(root, 'templates', id))].sort(([a], [b]) => (a < b ? -1 : 1))
  const lines = files.map(([path, bytes]) => `  ${JSON.stringify(path)}: ${JSON.stringify(new TextDecoder().decode(bytes).replaceAll('\r\n', '\n'))},\n`)
  return `// Written by packages/agent-spec/scripts/templates.ts from packages/agent-spec/templates/${id}. Change the files there.\nexport default {\n${lines.join('')}} as Readonly<Record<string, string>>\n`
}
export const modulePath = (id: string): string => join(root, 'src/templates/files', `${id}.ts`)

if (import.meta.main) {
  const old = TEMPLATE_IDS.filter((id) => {
    const text = moduleOf(id)
    if (process.argv.includes('--check')) return readFileSync(modulePath(id), 'utf8') !== text
    writeFileSync(modulePath(id), text)
    return false
  })
  if (old.length > 0) {
    console.error(`Old: ${old.join(', ')}. Run bun packages/agent-spec/scripts/templates.ts and commit the result.`)
    process.exit(1)
  }
}
