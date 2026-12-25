/** Writes the package of this project into the folder ".nexgile/package". Run it with: bun build.ts */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { build } from '@nexgile/adk'
import firstAgent from './src/index.ts'

const built = build(firstAgent)
if (!built.ok) {
  // each mistake with the line of the code that wrote it
  for (const { message, source } of built.problems) console.error(`${source?.file}:${source?.line}: ${message}`)
  process.exit(1)
}
const folder = join('.nexgile', 'package')
for (const [path, bytes] of built.files) {
  mkdirSync(dirname(join(folder, path)), { recursive: true })
  writeFileSync(join(folder, path), bytes)
}
console.log(`${built.files.size} files in ${folder}`)
