/** Reads the skills in a file that a person has chosen (LIB-2): a zip, a tar or one SKILL.md. Nothing leaves the browser on the way, and nothing of it is run. */
import { wordsOf } from '@nexgile/agent-spec/files'
import { isProgram } from '@nexgile/agent-spec/schema'
import { lookAtSkill, skillsIn, type SkillsFound } from '@nexgile/agent-spec/skills'
import type { StudioSkillFound } from '@nexgile/platform-client'

export interface SkillInFile extends Omit<StudioSkillFound, 'has' | 'licence' | 'changed'> {
  /** The bytes as `wordsOf` writes them, which is how they are sent. */
  files: Array<{ path: string; content: string }>
}
export type SkillsInFile = { ok: true; skills: SkillInFile[]; hidden: number } | Extract<SkillsFound, { ok: false }>
export interface Question {
  /** How the file is called on the person's machine. */
  name: string
  bytes: Uint8Array
}

/** Empty where a browser counts none, as on a page without https: then nothing is called the same. */
async function sumOf(bytes: Uint8Array): Promise<string> {
  const { subtle } = globalThis.crypto as { subtle?: SubtleCrypto }
  return subtle ? [...new Uint8Array(await subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))].map((one) => one.toString(16).padStart(2, '0')).join('') : ''
}

export async function readSkills({ name, bytes }: Question): Promise<SkillsInFile> {
  const found = skillsIn(name, bytes)
  if (!found.ok) return found
  const skills: SkillInFile[] = []
  for (const { files, ...rest } of found.skills) {
    // What cannot come in is not looked at: its files may be too large or too many
    const canComeIn = rest.mistakes.length === 0
    const look = canComeIn ? await lookAtSkill(files) : null
    const runsIn = new Map(look?.files.map((file) => [file.path, file.runsIn]))
    skills.push({
      ...rest, notices: look?.notices ?? [], sizeBytes: [...files.values()].reduce((sum, { byteLength }) => sum + byteLength, 0),
      list: await Promise.all([...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(async ([path, bytes]) => ({ path, sizeBytes: bytes.byteLength, sha256: canComeIn ? await sumOf(bytes) : '', isProgram: isProgram(path), runsIn: runsIn.get(path) ?? null }))),
      files: canComeIn ? [...files].map(([path, content]) => ({ path, content: wordsOf(content) })) : [],
    })
  }
  return { ok: true, skills, hidden: found.hidden }
}
