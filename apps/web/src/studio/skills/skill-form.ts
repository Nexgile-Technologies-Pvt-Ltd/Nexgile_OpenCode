/** What a person writes in the form of a skill (LIB-2), without React: its text with the head, and the files beside it. */
import { bytesOfDraft, bytesOfWords, sizeOfWords, valueOfFile, wordsOf } from '@nexgile/agent-spec/files'
import { filePath, isProgram, skillPathProblem } from '@nexgile/agent-spec/schema'
import { SKILL_TEXT } from '@nexgile/agent-spec/skills'
import type { StudioSkill, StudioSkillGiven } from '@nexgile/platform-client'
import { isTyped } from '../unsent'

export interface Fields {
  title: string
  description: string
  body: string
  note: string
}
export const EMPTY: Fields = { title: '', description: '', body: '', note: '' }
const NEEDED = ['title', 'description', 'body'] as const
export const missingIn = (fields: Fields): Array<(typeof NEEDED)[number]> => NEEDED.filter((field) => fields[field].trim() === '')

/** The words of a `SKILL.md`. Its head can say more, such as a licence: that stays when it is written again. */
export function wordsIn(name: string, text: string): Pick<Fields, 'description' | 'body'> {
  const { description = '', body = '' } = (valueOfFile(filePath('skills', name), bytesOfWords(text)) ?? {}) as Partial<Record<'description' | 'body', string>>
  return { description, body: body.replace(/\n$/, '') }
}
/** `before`: the file as it was. Null: a new skill, whose name the service makes from its title. */
export function textWith(name: string, before: string | null, { description, body }: Pick<Fields, 'description' | 'body'>): string {
  const path = filePath('skills', name)
  const bytes = before === null ? undefined : bytesOfWords(before)
  const value = bytes === undefined ? { name } : (valueOfFile(path, bytes) as object)
  return wordsOf(bytesOfDraft(path, { ...value, description: description.trim(), body: `${body.replace(/\s+$/, '')}\n` }, bytes))
}

export interface FormFile {
  /** Of this form, for React. */
  key: number
  path: string
  /** Its path in the version that is changed. Null: it is new. */
  was: string | null
  /** As `wordsOf` writes it. Undefined: as it is in that version. */
  content?: string
  sizeBytes: number
}

export const filesOf = ({ shown }: Pick<StudioSkill, 'shown'>): FormFile[] =>
  shown.list.filter(({ path }) => path !== SKILL_TEXT).map(({ path, sizeBytes }, key) => ({ key, path, was: path, sizeBytes }))
export const nextKey = (files: readonly FormFile[]): number => Math.max(-1, ...files.map(({ key }) => key)) + 1
export const newFile = (files: readonly FormFile[], path: string, content: string): FormFile => ({ key: nextKey(files), path, was: null, content, sizeBytes: sizeOfWords(content) })

/** Where a file goes that a person has chosen: a program only runs from `scripts`. */
export const placeFor = (name: string): string => (isProgram(name) ? `scripts/${name}` : name)

const NO_TEXT = /\.(?:docx?|dotx|odt|xlsx?|xltx|ods|pptx?|potx|odp|pdf|png|jpe?g|gif|webp|bmp|tiff?|ico|zip|gz|woff2?|ttf|otf|mp[34]|wav)$/i
/** Whether the ending lets one expect a text. */
export const isTextByName = (path: string): boolean => !NO_TEXT.test(path)

/** One name on Windows and macOS. */
const onDisk = (path: string): string => path.trim().normalize('NFC').toLowerCase()

export type PathFault = { is: 'empty' } | { is: 'twice' } | { is: 'wrong'; message: string } | null
export function pathFault(files: readonly FormFile[], { key, path }: FormFile): PathFault {
  const said = path.trim()
  if (said === '') return { is: 'empty' }
  if (files.some((other) => other.key !== key && onDisk(other.path) === onDisk(said))) return { is: 'twice' }
  const message = skillPathProblem(said)
  return message === null ? null : { is: 'wrong', message }
}

export const areSame = (files: readonly FormFile[], before: readonly FormFile[]): boolean => files.length === before.length && files.every(({ path, was, content }) => was !== null && path === was && content === undefined)

/** What is new or changed, and the paths that go. `contentOf`: the file as it was, for one that only has another name now. */
export async function givenBy(files: readonly FormFile[], before: readonly FormFile[], text: { was: string | null; now: string }, contentOf: (path: string) => Promise<string>): Promise<Extract<StudioSkillGiven, { kind: 'hand' }>> {
  const sent = text.now === text.was ? [] : [{ path: SKILL_TEXT, content: text.now }]
  const kept = new Set<string>()
  for (const { path: typed, was, content } of files) {
    const path = typed.trim()
    if (was !== null && path === was) kept.add(was)
    if (content !== undefined) sent.push({ path, content })
    else if (path !== was) sent.push({ path, content: await contentOf(was!) })
  }
  const now = new Set(sent.map(({ path }) => path))
  return { kind: 'hand', files: sent, deleted: before.flatMap(({ path }) => (kept.has(path) || now.has(path) ? [] : [path])) }
}

/** `base`: the newest version that the person saw. `from`: the one that they were changing. */
export type Kept = Fields & { base: string; from: string }
export const isKept = (kept: unknown): kept is Kept => isTyped(kept) && [...NEEDED, 'note', 'base', 'from'].every((field) => field in kept)
export const placeOf = (textId: string | null): string => `skill.${textId ?? 'new'}`
export const isSameWords = (one: Fields, other: Fields): boolean => NEEDED.every((field) => one[field].trim() === other[field].trim())
