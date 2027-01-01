/**
 * What the values of a step need from the words of files (BLD-9, docs/agents/ways.md). Pure: it runs where whole packages are read (../reading/index.ts).
 *
 * A value of a step is named by its file and the fields that lead there. Only one that stands in both branches is kept: a place that one of them does not
 * have is a change like every other.
 */
import { readForSingles, singleAt, singlesOf, withSingle, type Single } from '@nexgile/agent-spec/merge'
import { secretsInWords } from '@nexgile/agent-spec/secrets'
import { lookedFor } from '@nexgile/agent-spec/signs'
import type { Texts } from '../reading/tasks.ts'

export const isYaml = (path: string): boolean => path.endsWith('.yaml') || path.endsWith('.yml')
export const isSecret = (value: Single): boolean => typeof value === 'string' && secretsInWords(value).length > 0

/** One file as three sides have it, with the places in it whose value stays as `theirs` says. `base` null: it was not there. */
export interface KeptFile {
  path: string
  places: string[][]
  theirs: string
  mine: string
  base: string | null
}
export interface KeepSinglesTask {
  files: KeptFile[]
}
/** The other two with the values of `theirs`. `differ`: where `mine` said something else. */
export interface KeptSingles {
  path: string
  mine: string
  base: string | null
  differ: string[][]
}
export function keepSingles({ files }: KeepSinglesTask): KeptSingles[] {
  return files.map(({ path, places, theirs, mine, base }) => {
    const [there, comes] = [readForSingles(theirs), readForSingles(mine)]
    const values = places.flatMap((place) => {
      const [value, other] = [there ? singleAt(there, place) : undefined, comes ? singleAt(comes, place) : undefined]
      // a place that one of the two does not have is a change like every other
      return value === undefined || other === undefined ? [] : [{ place, value, differs: value !== other }]
    })
    const withValues = (text: string): string => values.reduce((said, { place, value }) => withSingle(said, place, value) ?? said, text)
    return { path, mine: withValues(mine), base: base === null ? null : withValues(base), differ: values.filter(({ differs }) => differs).map(({ place }) => place) }
  })
}

export interface SinglesTask {
  files: Array<{ path: string; content: string; places: string[][] }>
}
/** Null: there is no single value. */
export type SingleSaid = { value: Single } | null
/** What stands at these places of these files, in their order. */
export function readSingles({ files }: SinglesTask): SingleSaid[][] {
  return files.map(({ content, places }) => {
    const doc = readForSingles(content)
    return places.map((place) => {
      const value = doc ? singleAt(doc, place) : undefined
      return value === undefined ? null : { value }
    })
  })
}

export interface PutSingleTask {
  content: string
  place: string[]
  value: Single
}
export const putSingle = ({ content, place, value }: PutSingleTask): string | null => withSingle(content, place, value)

export interface Setting {
  file: string
  path: string[]
  state: 'value' | 'file'
  value: Single
}
export interface SettingsTask {
  files: Texts
  search: string
  named: Array<{ file: string; path: string[] }>
  limit: number
}
export interface FoundSettings {
  settings: Setting[]
  total: number
}
/** What most often is another one in tests than in the real work: how much, by which model, over which connection, to whom. */
const OFTEN = /(?:^|_|[a-z])(?:limits?|max(?:imum)?|most|budget|amount|model|connection|address(?:es)?|url|account|recipients?|to|from|sender|currency)$/i
/** Tests, notes and what the package says about itself are the same in every step. */
const NEVER = /^(?:tests|notes)\//

/** What can be a value of a step and has these words in its file, its place or its value: the likely ones first, then by file. */
export function settingsOf({ files, search, named, limit }: SettingsTask): FoundSettings {
  const words = lookedFor(search).split(/\s+/).filter((word) => word !== '')
  const known = new Set(named.map(({ file, path }) => JSON.stringify([file, ...path])))
  const whole = new Set(named.flatMap(({ file, path }) => (path.length === 0 ? [file] : [])))
  const found = files.filter(([file]) => !NEVER.test(file) && !whole.has(file)).flatMap(([file, content]): Array<Setting & { rank: number }> => {
    const singles = isYaml(file) ? singlesOf(content).filter(({ path, value }) => !isSecret(value) && !(typeof value === 'string' && value.length > 4_000) && !known.has(JSON.stringify([file, ...path]))) : []
    return [
      ...singles.map(({ path, value }) => ({ file, path, state: 'value' as const, value, rank: OFTEN.test(path.findLast((name) => !/^\d+$/.test(name)) ?? '') ? 0 : 1 })),
      { file, path: [], state: 'file' as const, value: null, rank: 2 },
    ]
  })
  const fit = found.filter(({ file, path, value }) => {
    const said = lookedFor(`${file} ${path.join(' ')} ${value ?? ''}`)
    return words.every((word) => said.includes(word))
  })
  return { settings: fit.toSorted((a, b) => a.rank - b.rank).slice(0, limit).map(({ rank: _, ...setting }) => setting), total: fit.length }
}
