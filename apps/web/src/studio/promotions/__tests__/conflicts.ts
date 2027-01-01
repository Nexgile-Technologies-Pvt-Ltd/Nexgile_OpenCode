/** The example "refund", and the conflicts of the samples as the service would say them. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { readPackage } from '@nexgile/agent-spec/files'
import { joinPackages } from '@nexgile/agent-spec/merge'
import type { StudioPromotionConflict } from '@nexgile/platform-client'
import { SAMPLES, type Sample } from './samples'

const ROOT = fileURLToPath(new URL('../../../../../../packages/agent-runtime/examples/refund/', import.meta.url))
export const FILES = new Map<string, string>()
const walk = (folder: string) => {
  for (const name of readdirSync(ROOT + folder)) {
    if (statSync(ROOT + folder + name).isDirectory()) walk(`${folder}${name}/`)
    else if (/\.(?:ya?ml|md|py|js|sql|cedar)$/.test(name)) FILES.set(folder + name, readFileSync(ROOT + folder + name, 'utf8'))
  }
}
walk('')

/** The package with what one of the two did to it. Null: another sample has changed these words already. */
export function withSample(sample: Sample, text: string | null): Map<string, string>
export function withSample(sample: Sample, text: string | null, before: ReadonlyMap<string, string>): Map<string, string> | null
export function withSample([file, was, , , whole]: Sample, text: string | null, before: ReadonlyMap<string, string> = FILES): Map<string, string> | null {
  const files = new Map(before)
  if (!files.has(file) || (!whole && !files.get(file)!.includes(was))) return null
  if (!whole) files.set(file, files.get(file)!.replace(was, () => text!))
  else if (text === null) files.delete(file)
  else files.set(file, files.get(file)! + text)
  return files
}
export const seen = (at: number): string => String(at).padStart(43, 's')
export function conflictsOf(sample: Sample, at = 0): StudioPromotionConflict[] {
  const joined = joinPackages(FILES, withSample(sample, sample[2]), withSample(sample, sample[3]))
  if (joined.kind === 'joined') return []
  return joined.conflicts.map(({ file, path, what, theirs, mine, nth }, place) => ({ file, path: [...path], what, ...(nth && { nth }), ...(theirs !== undefined && { theirs }), ...(mine !== undefined && { mine }), seen: seen(at * 100 + place) }) as StudioPromotionConflict)
}
export interface Round {
  /** The numbers of the samples. */
  of: number[]
  theirs: Map<string, string>
  mine: Map<string, string>
  /** The places that the two changed. */
  places: number
}
/** All samples in as few pairs of branches as they fit in: in each, every sample is still a question of its own. */
export function inRounds(): Round[] {
  const rounds: Round[] = []
  const placesOf = (theirs: Map<string, string>, mine: Map<string, string>): number => {
    const joined = joinPackages(FILES, theirs, mine)
    return joined.kind === 'joined' ? 0 : joined.conflicts.length
  }
  SAMPLES.forEach((sample, at) => {
    const alone = conflictsOf(sample).length
    for (const round of [...rounds, { of: [], theirs: new Map(FILES), mine: new Map(FILES), places: 0 } satisfies Round]) {
      const [theirs, mine] = [withSample(sample, sample[2], round.theirs), withSample(sample, sample[3], round.mine)]
      if (!theirs || !mine || placesOf(theirs, mine) !== round.places + alone) continue
      Object.assign(round, { of: [...round.of, at], theirs, mine, places: round.places + alone })
      if (!rounds.includes(round)) rounds.push(round)
      return
    }
  })
  return rounds
}
export const bytesOf = (files: ReadonlyMap<string, string>) => new Map([...files].map(([path, text]) => [path, new TextEncoder().encode(text)]))
export const modelOf = (files: ReadonlyMap<string, string>) => readPackage(bytesOf(files)).package.model
export { SAMPLES }
