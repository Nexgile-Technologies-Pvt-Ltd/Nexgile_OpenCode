/** What the sources of `map draft` share: a service, a database, documents. */
import type { MergeReport } from '@nexgile/agent-ontology/entry'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import type { MapOnDisk, Said } from '../map/state.ts'
import { wrongUse } from './exit.ts'
import type { MapFolder } from './map-folder.ts'
import type { Surroundings } from './command.ts'

export const BY = { kind: 'program', name: 'nexgile-agents map draft' } as const
/** So many lines of one kind are shown. `--json` has all of them. */
export const SHOWN = 20

/** Says how far a long work is, in one line after so much time. `eachStep`: for a work that is long in any case, also at the beginning of each step. */
export function saySteps<Step extends string>(names: Record<Step, string>, { tell }: Pick<Surroundings, 'tell'>, { everyMs, eachStep = false }: { everyMs: number; eachStep?: boolean }): (step: Step, done: number, of: number) => void {
  let last: Step | null = null
  let at = Date.now()
  return (step, done, of) => {
    if (Date.now() - at < everyMs && !(eachStep && step !== last)) return
    last = step
    at = Date.now()
    tell?.(`${names[step]}: ${done.toLocaleString('en-US')} of ${of.toLocaleString('en-US')}`)
  }
}

/** What there is, from which a person chooses. */
export interface Listed {
  list: Array<{ place: string; says: string }>
  /** What to do next. */
  next: string
}
export interface LeftOut {
  place: string
  title: string
  code: string
  text: string
}
/** A map with its drafts. */
export interface Drafted {
  disk: MapOnDisk
  reports: MergeReport[]
  leftOut: LeftOut[]
  questions: string[]
  notes: string[]
  /** Printed before everything else: what was found, for a person who compares it with its source. */
  found?: string[]
  /** Only for `--json`. */
  json?: Record<string, unknown>
}

export interface Source {
  /** What it is called in the sources of the entries. */
  name: string
  draft(folder: MapFolder, said: Said, choose: readonly string[], at: string): Promise<Listed | Drafted>
}

export function nameOf(text: string): string {
  if (text.trim() === '' || text.length > PACKAGE_LIMITS.title || /[\p{Cc}\p{Cf}]/u.test(text)) throw wrongUse(`--name is one line of at most ${PACKAGE_LIMITS.title} characters.`)
  return text
}
export const WHO_OWNS = (source: string): string => `Who is responsible for what the map says about ${source}? Give --owner role:… or --owner person:….`
export const FROM_WHEN = 'From which day do these entries hold? Give --from-day, such as --from-day 2027-01-01.'
