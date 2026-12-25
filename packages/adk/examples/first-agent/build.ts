/** Writes the package of this project into the folder ".nexgile/package", and says what the checks find. Run it with: bun build.ts */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { build } from '@nexgile/adk'
import { checkPackage } from '@nexgile/agent-spec/check'
import firstAgent from './src/index.ts'

// the folder holds this build and nothing of an earlier one, also when this one fails
const folder = join('.nexgile', 'package')
rmSync(folder, { recursive: true, force: true })

const built = build(firstAgent)
if (!built.ok) {
  // each mistake with the line of the code that wrote it
  for (const { message, source } of built.problems) console.error(`${source?.file}:${source?.line}: ${message}`)
  process.exit(1)
}
for (const [path, bytes] of built.files) {
  mkdirSync(dirname(join(folder, path)), { recursive: true })
  writeFileSync(join(folder, path), bytes)
}
console.log(`${built.files.size} files in ${folder}`)

// what the checks of the format find in the package, each with the line of the code that wrote the place
const { findings } = checkPackage(built.files)
for (const { severity, file, path, message, fix } of findings) {
  const source = built.sourceOf(file, path)
  console.error(`${source ? `${source.file}:${source.line}` : file}: ${severity}: ${message}${fix ? `\n    ${fix}` : ''}`)
}
if (findings.some(({ severity }) => severity === 'error')) process.exit(1)
