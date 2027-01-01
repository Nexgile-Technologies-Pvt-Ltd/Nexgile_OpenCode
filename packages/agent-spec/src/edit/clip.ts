/**
 * A step that goes to another project, with what it needs there: the action, the read or the agent that it names, and what these name. It
 * is a text on the clipboard, so whoever takes it in expects anything.
 */
import { z } from 'zod'
import { referencesOf } from '../changes/references.ts'
import { startOf } from '../cut/index.ts'
import { bytesOfWords, wordsOf } from '../files/bytes.ts'
import { same } from '../files/edit.ts'
import { lookAt } from '../files/look.ts'
import { unreadableBecause, valueOfFile } from '../files/one-file.ts'
import type { PackageFiles } from '../files/read.ts'
import { decode } from '../files/text.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import { PACKAGE_PARTS, filePath, partOfPath, type PartName } from '../schema/package.ts'
import { skillOfFile } from '../schema/skill-files.ts'
import { STEP_KINDS } from '../schema/step-kinds.ts'
import type { Json } from '../schema/values.ts'
import { EditError } from './problem.ts'
import { isFields, stepsIn, type Fields, type StepAt } from './raw.ts'
import { find } from './steps.ts'
import { addThing, filesOfSkill, has, type NewValues } from './things.ts'

export const CLIP_FORMAT = 'nexgile.step/v1'

const ClipSchema = z.strictObject({
  format: z.literal(CLIP_FORMAT),
  step: z.looseObject({ kind: z.enum(STEP_KINDS) }),
  /** The files that the step needs, as texts, by their paths. */
  files: z.record(z.string().max(500), z.string().max(PACKAGE_LIMITS.fileBytes)),
  /** The entries of `connections.yaml` and `models.yaml` that it needs. */
  connections: z.record(z.string().max(500), z.looseObject({})),
  models: z.record(z.string().max(500), z.looseObject({})),
})
export type Clip = z.infer<typeof ClipSchema>

/** What came along with a step, and what is another thing here than where it came from. */
export interface Pasted {
  /** Things that were missing here. An entry of the business map is a draft: nobody has approved it for this project. */
  brought: { part: PartName; id: string }[]
  /** Things that this project has with the same name and other content. They stay as they are here. */
  different: { part: PartName; id: string }[]
}

/** All that a step names, and all that this names. */
function neededBy(files: PackageFiles, step: Fields): { part: PartName; id: string }[] {
  const needed = new Map<string, { part: PartName; id: string }>()
  const look = (part: PartName, value: unknown) => {
    let names: { part: PartName; id: string }[]
    try {
      names = referencesOf(part, value as Json)
    } catch {
      // Half-written: what it names cannot be said
      return
    }
    for (const { part: kind, id } of names) {
      if (needed.has(`${kind}/${id}`) || !has(files, kind, id)) continue
      needed.set(`${kind}/${id}`, { part: kind, id })
      if (PACKAGE_PARTS[kind].after !== undefined) look(kind, lookAt(files, filePath(kind, id))?.value)
      else if (kind === 'models') look('models', { models: { [id]: entry(files, 'models', id) } })
    }
  }
  look('workflows', { steps: [step] })
  return [...needed.values()]
}

const entry = (files: PackageFiles, part: 'connections' | 'models', id: string): Fields => {
  const all = (lookAt(files, filePath(part))?.value as Fields | undefined)?.[part]
  return isFields(all) && isFields(all[id]) ? all[id] : {}
}

/** A step of this workflow, ready for another project. */
export function clipOf(files: PackageFiles, workflow: Fields, which: StepAt): Clip {
  const step = structuredClone(find(workflow, which).step)
  const clip: Clip = { format: CLIP_FORMAT, step: step as Clip['step'], files: {}, connections: {}, models: {} }
  for (const { part, id } of neededBy(files, step)) {
    if (part === 'connections' || part === 'models') clip[part][id] = entry(files, part, id)
    else {
      const path = filePath(part, id)
      const read = decode(files.get(path)!)
      if (PACKAGE_PARTS[part].format === 'file') clip.files[path] = wordsOf(files.get(path)!)
      else if (read.ok) clip.files[path] = read.file.text
      for (const file of part === 'skills' ? filesOfSkill(files, id) : []) clip.files[filePath('skillFiles', `${id}/${file}`)] = wordsOf(files.get(filePath('skillFiles', `${id}/${file}`))!)
    }
  }
  return clip
}

/** A clip from a text that came from somewhere. */
export function readClip(text: string): Clip | null {
  if (text.length > PACKAGE_LIMITS.packageBytes || !text.includes(CLIP_FORMAT)) return null
  try {
    const read = ClipSchema.safeParse(JSON.parse(text))
    return read.success ? read.data : null
  } catch {
    return null
  }
}

const WAITING = { state: 'draft', approved: undefined }

/** What a clip brings into this package: only what is missing here. */
export function bring(files: PackageFiles, clip: Clip): { values: NewValues; pasted: Pasted } {
  const values: NewValues = new Map()
  const pasted: Pasted = { brought: [], different: [] }
  for (const [path, text] of Object.entries(clip.files)) {
    const bytes = bytesOfWords(text)
    const [wrong] = unreadableBecause(path, bytes)
    if (wrong) throw new EditError('bad_clip', `This step cannot be taken in: "${startOf(path, 100)}" cannot be read. ${wrong.message}`)
    const { part, id } = partOfPath(path)!
    // the head, the connections and the models, and what people of the other project wrote to each other
    if (id === undefined || part === 'notes') throw new EditError('bad_clip', `This step cannot be taken in: "${path}" belongs to the other project.`)
    const value = valueOfFile(path, bytes)
    if (part === 'skillFiles') {
      // the folder of a skill comes whole, or not at all: half of it would be neither the one of here nor the one of there
      const { skill } = skillOfFile(id)
      if (!Object.hasOwn(clip.files, filePath('skills', skill))) throw new EditError('bad_clip', `This step cannot be taken in: "${startOf(path, 100)}" belongs to no skill.`)
      if (!has(files, 'skills', skill)) values.set(path, value)
      else if (lookAt(files, path)?.value !== value && !pasted.different.some((one) => one.part === 'skills' && one.id === skill)) pasted.different.push({ part: 'skills', id: skill })
      continue
    }
    if (has(files, part, id)) {
      if (!same(withoutApproval(lookAt(files, path)?.value), withoutApproval(value)) && !pasted.different.some((one) => one.part === part && one.id === id)) pasted.different.push({ part, id })
      continue
    }
    values.set(path, isFields(value) && value.state !== undefined ? { ...value, ...WAITING } : value)
    pasted.brought.push({ part, id })
  }
  for (const part of ['connections', 'models'] as const) {
    for (const [id, value] of Object.entries(clip[part])) {
      if (has(files, part, id)) {
        if (!same(entry(files, part, id), value)) pasted.different.push({ part, id })
        continue
      }
      // One after the other into the same file
      const [[file, next]] = addThing(files, part, id, value as Json) as unknown as [[string, Fields]]
      const before = values.get(file) as Fields | undefined
      values.set(file, before ? { ...before, [part]: { ...(before[part] as Fields), [id]: value } } : next)
      pasted.brought.push({ part, id })
    }
  }
  return { values, pasted }
}

/** The state of an entry is that of its project, and says nothing about what it does. */
const withoutApproval = (value: unknown): unknown => (isFields(value) && value.state !== undefined ? { ...value, ...WAITING } : value)

/** How many steps are in it, for the line that offers it. */
export const stepsInClip = (clip: Clip): number => stepsIn({ steps: [clip.step] }).length
