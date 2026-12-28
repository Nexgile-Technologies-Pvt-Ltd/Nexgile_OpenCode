/**
 * The files beside the text of a skill (LIB-2): `skills/<name>/template.docx`, `skills/<name>/scripts/days-late.py`. Anything can be in them, so
 * the format says only which names they have, and how many and how large they are. In a model, a file is the text of it, or what `wordsOf` of
 * ../files makes of its bytes.
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { DEVICE_NAMES, idProblem } from './text.ts'

export const SkillFileSchema = z.string().max(PACKAGE_LIMITS.skillFileText).meta({ id: 'SkillFile', title: 'File of a skill' })

/** Endings of programs, and of files that a system runs when somebody opens them. */
const PROGRAMS = /\.(?:py|pyw|js|mjs|cjs|ts|mts|sh|bash|zsh|ps1|psm1|bat|cmd|rb|pl|php|lua|r|go|java|jar|swift|kt|exe|dll|so|dylib|com|scr|vbs|wsf|app|msi|bin)$/i
/** Whether this file is a program, by the ending of its name. */
export const isProgram = (path: string): boolean => PROGRAMS.test(path)

/** What a system or a program puts into a folder for itself. */
const OF_A_SYSTEM = /^(?:__MACOSX|__pycache__|node_modules|Thumbs\.db|ehthumbs\.db|desktop\.ini|\$RECYCLE\.BIN)$/i
/** Whether nobody has put this file there on purpose: `.DS_Store`, `.git/config`, `__pycache__/a.pyc`. A package never has such a file. */
export const isOfASystem = (path: string): boolean => path.split('/').some((name) => name.startsWith('.') || OF_A_SYSTEM.test(name))

/** The two parts of a path in the header of an archive, or null when it is too long for one. A path of up to 100 bytes stands there whole. */
export function partsOfPath(path: string): { before: string; name: string } | null {
  const bytes = (text: string) => new TextEncoder().encode(text).byteLength
  if (bytes(path) <= 100) return { before: '', name: path }
  for (let at = path.indexOf('/'); at >= 0; at = path.indexOf('/', at + 1)) {
    const [before, name] = [path.slice(0, at), path.slice(at + 1)]
    if (bytes(name) <= 100) return bytes(before) <= 155 && name !== '' ? { before, name } : null
  }
  return null
}

/** The name of a skill and the path of its file, from `refund-letters/scripts/days-late.py`. Without a "/" there is no path. */
export function skillOfFile(id: string): { skill: string; path: string } {
  const at = id.indexOf('/')
  if (at < 0) return { skill: id, path: '' }
  return { skill: id.slice(0, at), path: id.slice(at + 1) }
}

/** Characters that cannot stand in a file name on every system, and those that nobody sees. */
const BAD_CHARACTERS = /[\u0000-\u001f\u007f<>:"|?*\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/

/** What is wrong with a path that has to stay inside a folder, or null. `folder`: how a sentence calls it. */
export function insideProblem(path: string, folder: string): string | null {
  if (path.includes('\\')) return 'A path has "/" between its folders and never "\\".'
  if (/^[A-Za-z]:/.test(path)) return `A path begins in the folder of ${folder} and never with a drive.`
  if (path.startsWith('/')) return `A path begins in the folder of ${folder} and never with "/".`
  const names = path.split('/')
  if (names.includes('..')) return `A path never leaves the folder of ${folder}: ".." is not possible.`
  if (names.includes('.') || names.includes('')) return 'A path has the names of its folders, with one "/" between them.'
  if (BAD_CHARACTERS.test(path)) return 'This path has a character that cannot stand in the name of a file on every system.'
  return null
}

/** What is wrong with the path of a file, seen from the folder of its skill, or null. It has to be the same file on every system. */
export function skillPathProblem(path: string): string | null {
  const outside = insideProblem(path, 'the skill')
  if (outside !== null) return outside
  if (path.toLowerCase() === 'skill.md') return 'The text of a skill is called "SKILL.md", in capital letters.'
  if (isOfASystem(path)) return 'A name that begins with a dot, or a folder that a program makes for itself, is no part of a skill.'
  if (path !== path.normalize('NFC')) return 'A letter with a mark is written in two signs in this name. macOS does so. Give the file its name again.'
  const wrong = path.split('/').find((name) => /[. ]$|^ /.test(name) || DEVICE_NAMES.test(name.split('.')[0]!.toLowerCase()))
  if (wrong !== undefined) return `Windows cannot make a file or a folder with the name "${wrong}". Choose another one.`
  if (path.length > PACKAGE_LIMITS.skillFilePath || partsOfPath(`skills/${'x'.repeat(PACKAGE_LIMITS.id)}/${path}`) === null) return `This path is too long. It has at most ${PACKAGE_LIMITS.skillFilePath} characters below the folder of its skill, and a folder in it has a short name.`
  return null
}

export const skillFileProblem = (id: string): string | null => idProblem(skillOfFile(id).skill) ?? skillPathProblem(skillOfFile(id).path)
