/**
 * What comes into the library of skills (LIB-2): files that somebody wrote, sent as a zip, or that stand in a repository. Whatever the way, it is
 * read as the folder of a stranger: the same rules for its names, sizes and head, and the same look at what is in it. Nothing of it is run.
 */
import { areNoBytes, bytesOfDraft, bytesOfWords, valueOfFile, wordsOf } from '@nexgile/agent-spec/files'
import { filePath, isProgram } from '@nexgile/agent-spec/schema'
import { languageOfProgram, lookAtSkill, SKILL_TEXT, skillsAmong, type FoundSkill, type SkillEntry, type SkillMistake, type SkillNotice } from '@nexgile/agent-spec/skills'
import type { StudioSkillFile } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { packageFile } from '../projects/files.ts'
import type { FolderFile } from '../texts/store.ts'

/** A folder that can come in. */
export interface Incoming {
  name: string
  description: string
  /** The whole SKILL.md, and its sum. */
  file: string
  sha256: string
  characters: number
  files: FolderFile[]
  notices: SkillNotice[]
}

const refuse = (mistakes: readonly SkillMistake[]): never => {
  const [first] = mistakes as [SkillMistake]
  throw new ApiError('validation_failed', first.file === '' ? first.message : `${first.file}: ${first.message}`, { details: { reason: 'skill', mistakes: mistakes.slice(0, 100), total: mistakes.length } })
}

const entryOf = (name: string, bytes: Uint8Array): SkillEntry => ({ name, kind: 'file', size: bytes.byteLength, read: () => bytes })

/** The bytes of what was sent. */
export function bytesOfSent(files: ReadonlyArray<{ path: string; content: string }>): Map<string, Uint8Array> {
  const wrong = files.filter(({ content }) => areNoBytes(content)).map(({ path }): SkillMistake => ({ file: path, message: 'These are not the bytes of a file: only Base64 can stand behind the mark.' }))
  const paths = files.map(({ path }) => path)
  const twice = paths.find((path, index) => paths.indexOf(path) !== index)
  if (twice !== undefined) wrong.push({ file: twice, message: 'This file is there twice.' })
  if (wrong.length > 0) refuse(wrong)
  return new Map(files.map(({ path, content }) => [path, bytesOfWords(content)]))
}

/** The one skill that these files are. Refuses what cannot be one, with every file that is wrong. */
export function skillOf(files: ReadonlyMap<string, Uint8Array>): FoundSkill {
  const found = skillsAmong([...files].map(([path, bytes]) => entryOf(path, bytes)))
  if (!found.ok) return refuse([found.why === 'leaves' ? { file: found.file, message: 'This name leads out of the folder of the skill.' } : { file: SKILL_TEXT, message: 'A skill has a file "SKILL.md", which begins with a head between two lines of "---" with "name" and "description".' }])
  const own = found.skills.find(({ folder }) => folder === '')
  if (!own) return refuse([{ file: SKILL_TEXT, message: 'This file stands in the folder of the skill itself, not in one below it.' }])
  return own.mistakes.length > 0 ? refuse(own.mistakes) : own
}

/** What is wrong when a person wrote it here: elsewhere such a line stays out, and here somebody would look for it. */
export function refuseLeftOut({ notes }: Pick<FoundSkill, 'notes'>): void {
  const left = notes.flatMap((note) => (note.code === 'field_left' ? [{ file: SKILL_TEXT, message: `A skill has no field "${note.field}" with this value. Its fields are: name, description, license, compatibility, metadata, allowed-tools.` }] : []))
  if (left.length > 0) refuse(left)
}

/** The folder with this name, which is that of its folder in every project, and what the look at it has found. `also`: what has to be known of the place where it stood. */
export async function incoming(found: Pick<FoundSkill, 'name' | 'files'>, name: string, also: readonly SkillNotice[] = []): Promise<Incoming> {
  const path = filePath('skills', name)
  const files = new Map(found.files)
  const text = files.get(SKILL_TEXT)!
  if (found.name !== name) files.set(SKILL_TEXT, bytesOfDraft(path, { ...(valueOfFile(filePath('skills', found.name), text) as object), name }, text))
  const { notices } = await lookAtSkill(files)
  const own = packageFile(path, wordsOf(files.get(SKILL_TEXT)!))
  const { description, body } = valueOfFile(path, files.get(SKILL_TEXT)!) as { description: string; body: string }
  files.delete(SKILL_TEXT)
  return {
    name, description, file: own.content, sha256: own.sha256, characters: Math.max(1, [...body.trim()].length), notices: [...also, ...notices],
    files: [...files].map(([at, bytes]) => packageFile(at, wordsOf(bytes))),
  }
}

/** In the order in which a person reads them: the text, then the files by their paths. */
export const listOfFiles = (files: ReadonlyArray<{ path: string; sizeBytes: number; sha256: string }>): StudioSkillFile[] =>
  files.map(({ path, sizeBytes, sha256 }) => ({ path, sizeBytes, sha256, isProgram: isProgram(path), runsIn: languageOfProgram(path) }))
    .sort((a, b) => Number(b.path === SKILL_TEXT) - Number(a.path === SKILL_TEXT) || (a.path < b.path ? -1 : 1))
