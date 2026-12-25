/** What the two sources of `draft-map` share: the file with the map, mistakes of the person who called, and how numbers are said. */
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import { ENTRY_KINDS } from '@nexgile/agent-ontology'
import { EMPTY_MAP, type BusinessMap, type MergeReport } from '@nexgile/agent-ontology/entry'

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

export function writeWhole(path: string, text: string): void {
  const beside = `${path}.${process.pid}.tmp`
  try {
    writeFileSync(beside, text, { mode: 0o600 })
    chmodSync(beside, 0o600)
    renameSync(beside, path)
  } catch (error) {
    rmSync(beside, { force: true })
    throw new WrongCall(`${path} cannot be written (${(error as { code?: string }).code ?? 'unknown'}).`)
  }
}

export const sayReport = (report: MergeReport): string => `${report.added.length} new, ${report.updated.length} changed, ${report.unchanged.length} as before, ${report.proposed.length} proposed beside what a person wrote, ${report.stayRemoved.length} stay removed.`

export const number = (value: number): string => value.toLocaleString('en-US')
export const count = (value: number, word: string): string => `${number(value)} ${word}${value === 1 ? '' : 's'}`
