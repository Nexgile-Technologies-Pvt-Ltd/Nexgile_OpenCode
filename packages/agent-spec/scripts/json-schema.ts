/**
 * Writes the JSON Schema files of the agent package, for editors and for programs in other languages:
 *
 *   bun packages/agent-spec/scripts/json-schema.ts           # write packages/agent-spec/json-schema/*.schema.json
 *   bun packages/agent-spec/scripts/json-schema.ts --check   # exit 1 when a file is old, missing or too many
 *
 * They are made from the Zod schemas and hold less: "undo fits the effect" or "this day exists" cannot be said in JSON Schema. A file that
 * fits them can still have a mistake that `readPart` finds; a file that does not fit them always has one.
 *
 * An editor finds the file for a kind by a line at the top of the YAML file:
 *
 *   # yaml-language-server: $schema=../../agent-spec/json-schema/agents.schema.json
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { jsonSchemaOf } from '../src/hints/index.ts'
import { PACKAGE_FORMAT, PACKAGE_PARTS, PART_NAMES, type PartName } from '../src/schema/index.ts'

const folder = resolve(import.meta.dir, '../json-schema')

/** The kinds of files that are YAML, or have a head in YAML. */
export const SCHEMA_PARTS: PartName[] = PART_NAMES.filter((part) => PACKAGE_PARTS[part].format === 'yaml' || PACKAGE_PARTS[part].format === 'markdown')

/** The text of each file by its name. */
export function jsonSchemaFiles(): Map<string, string> {
  const files = new Map<string, string>()
  for (const part of SCHEMA_PARTS) {
    const { before, after = '' } = PACKAGE_PARTS[part]
    const { $schema, ...schema } = jsonSchemaOf(part) as { $schema?: string }
    const text = JSON.stringify({ $schema, $comment: `${before}${after === '' ? '' : `<id>${after}`} of the format ${PACKAGE_FORMAT}. Made by packages/agent-spec/scripts/json-schema.ts, do not edit.`, ...schema }, null, 2)
    files.set(`${part}.schema.json`, `${text}\n`)
  }
  return files
}

/** The names of the files that are not as they should be. */
export function oldFiles(): string[] {
  const wanted = jsonSchemaFiles()
  let there: string[] = []
  try {
    there = readdirSync(folder)
  } catch {
    // The folder is not there yet: every file is missing.
  }
  const old = [...wanted].filter(([name, text]) => !there.includes(name) || readFileSync(join(folder, name), 'utf8').replaceAll('\r\n', '\n') !== text).map(([name]) => name)
  return [...old, ...there.filter((name) => !wanted.has(name))].sort()
}

if (import.meta.main) {
  const old = oldFiles()
  if (process.argv.includes('--check')) {
    if (old.length > 0) {
      console.error(`Not up to date in packages/agent-spec/json-schema: ${old.join(', ')}. Run: bun packages/agent-spec/scripts/json-schema.ts`)
      process.exit(1)
    }
    console.log('The JSON Schema files are up to date.')
  } else {
    const files = jsonSchemaFiles()
    mkdirSync(folder, { recursive: true })
    for (const name of old) if (!files.has(name)) rmSync(join(folder, name))
    for (const [name, text] of files) writeFileSync(join(folder, name), text)
    console.log(old.length === 0 ? 'Nothing changed.' : `Written: ${old.join(', ')}`)
  }
}
