import type { PackageFiles } from '../../files/index.ts'
import { good, text } from '../../check/__tests__/helpers.ts'
import { checkPackage } from '../../check/index.ts'
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { valueOfFile } from '../../files/index.ts'
import { edit, type Command, type Edited } from '../index.ts'
import { stepsIn, type Fields } from '../raw.ts'

export const REFUND = 'workflows/refund.yaml'
export const refund = good('refund')
export const everything = good('everything')

export const valueIn = (files: PackageFiles, path: string) => valueOfFile(path, files.get(path)!) as Fields
export const textIn = (files: PackageFiles, path: string) => text(files.get(path))

/** The files after these commands. One that is refused is an error of the test. */
export function after(files: PackageFiles, ...commands: Command[]): PackageFiles {
  return commands.reduce((now, command) => done(edit(now, command)).files, files)
}
export function done(edited: Edited): Extract<Edited, { ok: true }> {
  if (!edited.ok) throw new Error(`${edited.problem.code}: ${edited.problem.message}`)
  return edited
}
export function refused(edited: Edited) {
  if (edited.ok) throw new Error('This was not refused.')
  return edited.problem
}

/** Every step as `id<waits for`, with those inside others between brackets. */
export function shapeOf(files: PackageFiles, path = REFUND): string {
  const lists = new Map<unknown[], string[]>()
  const all = stepsIn(valueIn(files, path))
  for (const { list, step } of all) lists.set(list, [...(lists.get(list) ?? []), `${String(step.id)}${Array.isArray(step.after) ? `<${step.after.join('+')}` : ''}`])
  return [...lists.values()].map((steps) => steps.join(' ')).join(' | ')
}

/** The lines that are only in one of the two, as `-` and `+`. */
export function difference(before: string, now: string): string[] {
  const [a, b] = [before.split('\n'), now.split('\n')]
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  return [...a.slice(head, a.length - tail).map((line) => `-${line}`), ...b.slice(head, b.length - tail).map((line) => `+${line}`)]
}

export const findings = (files: PackageFiles) => checkPackage(files, { cedar }).findings.map(({ file, code, message }) => `${file} ${code}: ${message}`)
