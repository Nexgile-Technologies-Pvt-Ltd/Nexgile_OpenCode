/** The things of a package as pages of the canvas: where the form of one is, and what it is called. */
import type { TFunction } from 'i18next'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, PACKAGE_PARTS, type PartName, type StepPath } from '@nexgile/agent-spec/schema'

export interface Thing {
  part: PartName
  /** The head of the package has none. */
  id: string
}

export const sameThing = (a: Thing | null, b: Thing | null): boolean => a?.part === b?.part && a?.id === b?.id

/** `actions/book-refund` in an address. */
export const nameOfThing = ({ part, id }: Thing): string => (id === '' ? part : `${part}/${id}`)
export function thingOfName(name: string | null): Thing | null {
  const [part = '', id = '', ...more] = (name ?? '').split('/')
  return Object.hasOwn(PACKAGE_PARTS, part) && more.length === 0 && (part === 'manifest') === (id === '') ? { part: part as PartName, id } : null
}

/** The file, and the place in it where the thing stands. */
export function placeOfThing({ part, id }: Thing): { file: string; path: StepPath } {
  if (part === 'connections' || part === 'models') return { file: filePath(part), path: [part, id] }
  return { file: filePath(part, id), path: [] }
}

/** What stands at a place in a file. */
export const valueIn = (files: PackageFiles, file: string, path: StepPath): unknown =>
  path.reduce<unknown>((value, name) => (typeof value === 'object' && value !== null && Object.hasOwn(value, name) ? (value as Record<string | number, unknown>)[name] : undefined), lookAt(files, file)?.value)

export function valueOfThing(files: PackageFiles, thing: Thing): unknown {
  const { file, path } = placeOfThing(thing)
  return valueIn(files, file, path)
}

/** The title that a person gave it, or its name in the files. */
export function titleOfThing(files: PackageFiles, thing: Thing): string {
  const value = valueOfThing(files, thing) as { title?: unknown } | undefined
  return typeof value === 'object' && value !== null && typeof value.title === 'string' && value.title !== '' ? value.title : thing.id
}

/** "Actions", "Business objects": the things of one kind. */
export const partsWord = (t: TFunction, part: PartName): string =>
  part === 'manifest' ? partWord(t, part) : part === 'connections' || part === 'models' ? t(`studio.edit.parts.${part}`) : t(`studio.code.kinds.${part}`)

/** "Action", "Business object": the kind of a thing in a word. */
export const partWord = (t: TFunction, part: PartName): string =>
  part === 'connections' ? t('studio.form.label.connection') : part === 'models' ? t('studio.form.label.model') : t(`studio.code.newFile.kinds.${part}`)
