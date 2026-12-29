/**
 * `bun run agents:clients`: writes the made part of the small libraries for programs that start runs (`sdks/clients`), in Python, TypeScript, Java
 * and C#, from the description of the API. Run it after `bun run openapi` of the Runtime. `--check` writes nothing and ends with 1 when one is old.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { csharp, java, python, typescript } from './agent-clients/languages.ts'
import { type ApiModel, modelOf, type OpenApi, type Wanted } from './agent-clients/model.ts'

export const CLIENTS = resolve(import.meta.dir, '../sdks/clients')
const OPENAPI_FILE = resolve(import.meta.dir, '../docs/agents/runtime-openapi.json')

const FILES: Record<string, (model: ApiModel) => string> = {
  'python/src/nexgile_runtime/api.py': python,
  'typescript/src/api.ts': typescript,
  'java/src/main/java/com/nexgile/runtime/Api.java': java,
  'csharp/src/Api.cs': csharp,
}

/** What each file has to hold. */
export function madeFiles(api: OpenApi, wanted: Wanted): Map<string, string> {
  const model = modelOf(api, wanted)
  return new Map(Object.entries(FILES).map(([file, write]) => [file, write(model)]))
}
export const madeNow = (): Map<string, string> => madeFiles(JSON.parse(readFileSync(OPENAPI_FILE, 'utf8')) as OpenApi, JSON.parse(readFileSync(resolve(CLIENTS, 'api.json'), 'utf8')) as Wanted)

/** Those whose file says something else, or is not there. */
export function oldFiles(made: Map<string, string>, read: (file: string) => string | null): string[] {
  return [...made].filter(([file, text]) => read(file) !== text).map(([file]) => file)
}
export function readMade(file: string): string | null {
  try {
    return readFileSync(resolve(CLIENTS, file), 'utf8')
  } catch {
    return null
  }
}

if (import.meta.main) {
  const made = madeNow()
  const old = oldFiles(made, readMade)
  if (process.argv.includes('--check')) {
    for (const file of old) console.error(`sdks/clients/${file} is older than docs/agents/runtime-openapi.json: run "bun run agents:clients"`)
    process.exit(old.length > 0 ? 1 : 0)
  }
  for (const file of old) writeFileSync(resolve(CLIENTS, file), made.get(file)!)
  console.log(old.length === 0 ? 'nothing is old' : `wrote ${old.join(', ')}`)
}
