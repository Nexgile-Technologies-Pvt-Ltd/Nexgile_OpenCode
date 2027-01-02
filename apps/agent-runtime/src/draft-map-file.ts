/** What the sources of `draft-map` share: the file with the map, what is kept during a break, mistakes of the person who called, and how numbers are said. */
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import { ENTRY_KINDS } from '@nexgile/agent-ontology'
import { EMPTY_MAP, type BusinessMap, type MergeReport } from '@nexgile/agent-ontology/entry'
import type { Output } from './main.ts'

/** A mistake of the person who called it: one sentence, and the exit code 2. */
export class WrongCall extends Error {}

const mapFile = z.object({
  entries: z.array(z.object({ kind: z.enum(ENTRY_KINDS), content: z.looseObject({ id: z.string() }), state: z.string(), writtenBy: z.looseObject({ kind: z.string() }), writtenAt: z.string() }).loose()),
  removed: z.array(z.looseObject({ kind: z.enum(ENTRY_KINDS), id: z.string() })),
})

export function readMap(path: string): BusinessMap {
  if (!existsSync(path)) return EMPTY_MAP
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'))
    mapFile.parse(value)
    return value as BusinessMap
  } catch {
    throw new WrongCall(`${path} is there and is no business map. It was not changed. Name another file with --out.`)
  }
}

/** Puts it in the place of what was there. Half a file is never there, also on a full disk. `isSecret`: only its owner can read it. */
export function writeWhole(path: string, text: string | Uint8Array, { isSecret = true }: { isSecret?: boolean } = {}): void {
  const beside = `${path}.${process.pid}.tmp`
  try {
    const there = statSync(path, { throwIfNoEntry: false })
    // `/dev/null` is no file, and the renaming would put one in its place for every program of the machine
    if (there && !there.isFile() && !there.isDirectory()) return writeFileSync(path, text)
    writeFileSync(beside, text, { mode: isSecret ? 0o600 : 0o666 })
    if (isSecret) chmodSync(beside, 0o600)
    renameSync(beside, path)
  } catch (error) {
    rmSync(beside, { force: true })
    throw new WrongCall(`${path} cannot be written (${(error as { code?: string }).code ?? 'unknown'}).`)
  }
}

export const sayReport = (report: MergeReport): string => `${report.added.length} new, ${report.updated.length} changed, ${report.unchanged.length} as before, ${report.proposed.length} proposed beside what a person wrote, ${report.stayRemoved.length} stay removed.`

export const number = (value: number): string => value.toLocaleString('en-US')
export const count = (value: number, word: string): string => `${number(value)} ${word}${value === 1 ? '' : 's'}`

/** What was read before a break is used again for this long. After it, the source may have changed. */
const GOES_ON_FOR_MS = 24 * 3_600_000
const WRITE_EVERY_MS = 5_000

export interface Reading<Progress> {
  path: string
  progress: Progress
  save(): void
  write(): void
  remove(): void
}

/** What was read is written every few seconds and when something breaks. It can hold example values or words of a document, so only its owner may read it. */
export function openProgress<Progress extends { version: number }>(path: string, about: Record<string, unknown>, empty: Progress, output: Output): Reading<Progress> {
  let progress = empty
  let begun = new Date().toISOString()
  if (existsSync(path)) {
    try {
      const file = JSON.parse(readFileSync(path, 'utf8')) as { at: string; about: typeof about; progress: Progress }
      const age = Date.now() - Date.parse(file.at)
      if (file.progress.version === progress.version && JSON.stringify(file.about) === JSON.stringify(about) && age >= 0 && age < GOES_ON_FOR_MS) {
        progress = file.progress
        begun = file.at
        output.out(`Going on from what was read at ${file.at}.`)
      }
    } catch {
      // It was cut while it was written: everything is read again
    }
  }
  let written = Date.now()
  const write = () => { writeWhole(path, JSON.stringify({ at: begun, about, progress })); written = Date.now() }
  return { path, progress, write, save: () => { if (Date.now() - written >= WRITE_EVERY_MS) write() }, remove: () => rmSync(path, { force: true }) }
}

/** One line for each step, and one more every ten seconds. */
export function saySteps<Step extends string>(names: Record<Step, string>, output: Output): (step: Step, done: number, of: number) => void {
  let last: Step | null = null
  let said = 0
  return (step, done, of) => {
    if (step === last && Date.now() - said < 10_000) return
    last = step
    said = Date.now()
    output.out(`${names[step]}: ${number(done)} of ${number(of)}`)
  }
}
