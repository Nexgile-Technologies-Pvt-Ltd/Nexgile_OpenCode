/**
 * What two contents of a file say differently, and what others say there (BLD-9). Pure: it runs where whole packages are read (../reading/index.ts).
 *
 * In a YAML file each single value has a place of its own. Paragraphs, statements and lines have none: of those it is only known whether a content has them.
 */
import { piecesOf, readForSingles, singleAt, singlesOf, type Single } from '@nexgile/agent-spec/merge'
import { isYaml } from '../ways/reading.ts'

export type Asked = { places: string[][] } | { pieces: string[] }

export interface DifferencesTask {
  path: string
  /** Null: the file was not there. */
  before: string | null
  after: string
}
/** The values that `after` says otherwise than `before`, or the pieces that `before` does not have. */
export type Differences = { places: string[][] } | { pieces: string[] }

const trimmed = (file: string, text: string | null): Set<string> => new Set(text === null ? [] : piecesOf(file, text).map((piece) => piece.trim()).filter((piece) => piece !== ''))

export function differencesOf({ path, before, after }: DifferencesTask): Differences {
  const [was, is] = isYaml(path) ? [before === null ? null : readForSingles(before), readForSingles(after)] : [null, null]
  if (is && (was || before === null)) return { places: singlesOf(is, { named: true }).filter(({ path: place, value }) => !was || singleAt(was, place) !== value).map(({ path: place }) => place) }
  return { pieces: [...trimmed(path, after).difference(trimmed(path, before))] }
}

export interface SaidTask {
  path: string
  contents: string[]
  asked: Asked
}
/** For each content what it says at each of these places (undefined: no single value), or whether it has each of these pieces. */
export function saidIn({ path, contents, asked }: SaidTask): Array<Array<Single | undefined>> {
  return contents.map((content) => {
    if ('pieces' in asked) {
      const has = trimmed(path, content)
      return asked.pieces.map((piece) => has.has(piece))
    }
    const doc = readForSingles(content)
    return asked.places.map((place) => (doc ? singleAt(doc, place) : undefined))
  })
}
