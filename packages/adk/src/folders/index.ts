/**
 * What stands ready in a folder beside the code, for the kit: `import { skillFolder } from '@nexgile/adk/folders'`. The kit itself opens no disk
 * (../kit/__tests__/node.test.ts), so that it runs wherever JavaScript does.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { valueOfFile, wordsOf } from '@nexgile/agent-spec/files'
import { filePath } from '@nexgile/agent-spec/schema'
import { SKILL_TEXT, skillsAmong } from '@nexgile/agent-spec/skills'
import type { SkillEntry } from '../kit/agent.ts'
import { DescriptionError, inWords, makeEntry } from '../kit/entry.ts'

/**
 * A skill (`skill()` of `@nexgile/adk`) out of a folder beside the code, as others publish them: with its `SKILL.md`, and all its files to the last byte. The skill has the
 * name that stands in its head. What a package does not know in this head stays out.
 *
 * @example
 * export const claimLetters = skillFolder(new URL('./skills/claim-letters/', import.meta.url))
 */
export function skillFolder(folder: URL | string): SkillEntry {
  const root = folder instanceof URL ? fileURLToPath(folder) : folder
  if (typeof root !== 'string') throw new DescriptionError(`skillFolder() takes the folder of the skill: new URL('./skills/claim-letters/', import.meta.url). This is ${inWords(root)}.`)
  let inside
  try {
    inside = readdirSync(root, { recursive: true, withFileTypes: true })
  } catch {
    throw new DescriptionError(`There is no folder "${root}".`)
  }
  const entries = inside.flatMap((one) => {
    if (one.isDirectory()) return []
    const path = join(one.parentPath, one.name)
    const isFile = one.isFile()
    return [{ name: relative(root, path).split(sep).join('/'), kind: isFile ? ('file' as const) : ('link' as const), size: isFile ? statSync(path).size : 0, read: () => new Uint8Array(readFileSync(path)) }]
  })
  const found = skillsAmong(entries)
  const [one] = found.ok ? found.skills : []
  if (!one || one.folder !== '') throw new DescriptionError(`The folder "${root}" is no skill: it has no ${SKILL_TEXT} with a name and a description.`)
  if (one.mistakes[0]) throw new DescriptionError(`The skill in "${root}": ${one.mistakes[0].file}: ${one.mistakes[0].message}`)
  const text = valueOfFile(filePath('skills', one.name), one.files.get(SKILL_TEXT)!)
  return makeEntry('skills', one.name, {}, (compiler) => {
    for (const [path, content] of one.files) if (path !== SKILL_TEXT) compiler.file(path, wordsOf(content))
    return text
  })
}
