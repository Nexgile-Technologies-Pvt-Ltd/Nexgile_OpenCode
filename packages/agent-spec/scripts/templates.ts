/**
 * Writes the packages of `packages/agent-spec/templates` into `src/templates/files`, and the ready projects of `packages/agent-spec/ready`
 * into `src/app-store/files`, where the command line and Studio take them from:
 *
 *   bun packages/agent-spec/scripts/templates.ts           # write them
 *   bun packages/agent-spec/scripts/templates.ts --check   # exit 1 when one is old
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { OWN_READY_IDS } from '../src/app-store/ready.ts'
import { summaryOf } from '../src/app-store/summary.ts'
import { readPackage } from '../src/files/index.ts'
import { isTemplateId, TEMPLATE_IDS } from '../src/templates/index.ts'
import { filesOf } from './check-folder.ts'

const root = join(import.meta.dir, '..')

export function moduleOf(id: string): string {
  const folder = isTemplateId(id) ? 'templates' : 'ready'
  const files = [...filesOf(join(root, folder, id))].sort(([a], [b]) => (a < b ? -1 : 1))
  const lines = files.map(([path, bytes]) => `  ${JSON.stringify(path)}: ${JSON.stringify(new TextDecoder().decode(bytes).replaceAll('\r\n', '\n'))},\n`)
  return `// Written by packages/agent-spec/scripts/templates.ts from packages/agent-spec/${folder}/${id}. Change the files there.\nexport default {\n${lines.join('')}} as Readonly<Record<string, string>>\n`
}
export const modulePath = (id: string): string => join(root, isTemplateId(id) ? 'src/templates/files' : 'src/app-store/files', `${id}.ts`)

/** What the page of the store says about each of them, without their files. */
export const SUMMARIES = join(root, 'src/app-store/files/summaries.ts')
export function summariesModule(): string {
  const lines = [...TEMPLATE_IDS, ...OWN_READY_IDS].map((id) => {
    const read = readPackage(filesOf(join(root, isTemplateId(id) ? 'templates' : 'ready', id)))
    if (!read.ok) throw new Error(`${id}: ${read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n')}`)
    return `  ${JSON.stringify(id)}: ${JSON.stringify(summaryOf(read.package.model))},\n`
  })
  return `// Written by packages/agent-spec/scripts/templates.ts. Change the packages.\nimport type { StoreSummary } from '../summary.ts'\n\nexport default {\n${lines.join('')}} as Readonly<Record<string, StoreSummary>>\n`
}

if (import.meta.main) {
  const modules = [...[...TEMPLATE_IDS, ...OWN_READY_IDS].map((id): [string, string, string] => [id, modulePath(id), moduleOf(id)]), ['summaries', SUMMARIES, summariesModule()]]
  const old = modules.filter(([, path, text]) => {
    if (process.argv.includes('--check')) return readFileSync(path!, 'utf8') !== text
    writeFileSync(path!, text!)
    return false
  }).map(([id]) => id)
  if (old.length > 0) {
    console.error(`Old: ${old.join(', ')}. Run bun packages/agent-spec/scripts/templates.ts and commit the result.`)
    process.exit(1)
  }
}
