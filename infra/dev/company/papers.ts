/** What Lumina Lamps has written down about its words (`papers/`), and the models that it made in other programs (`models/`), each with the list of what stands in it (PRV-1, #2476). */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { A_TEXT, type Is, oneOf, readList } from './lists.ts'

export const PAPERS = join(import.meta.dir, 'papers')
export const MODELS = join(import.meta.dir, 'models')

/** A meaning that stands in a paper. */
export interface Meaning {
  id: string
  /** Of the right map: `number/turnover`. */
  of: string
  paper: string
  /** The words of the paper, exactly. */
  sentence: string
  /** An old paper that says something else about the same. */
  old?: { paper: string; sentence: string }
}
const OLD: Is = ['a paper and a sentence', (value) => typeof value === 'object' && value !== null && Object.keys(value).sort().join() === 'paper,sentence' && Object.values(value).every((one) => typeof one === 'string' && one !== '')]
export const readMeanings = (): Meaning[] => readList('papers/meanings.yaml', { id: A_TEXT, of: A_TEXT, paper: A_TEXT, sentence: A_TEXT, 'old?': OLD })

/** A number of a model that the company has. */
export interface NumberOfModel {
  name: string
  in: 'dbt' | 'power-bi'
  /** The number of the right map that means the same. */
  map?: string
  /** Why it gives another value than the one of the map. */
  differs?: string
  /** Why no formula of the map says it. */
  cannot?: string
}
export const readNumbersOfModels = (): NumberOfModel[] => readList('models/numbers.yaml', { name: A_TEXT, in: oneOf('dbt', 'power-bi'), 'map?': A_TEXT, 'differs?': A_TEXT, 'cannot?': A_TEXT }, undefined, 'in')

/** The files of a model with their paths, as somebody hands them in. */
export const filesOfModel = (which: NumberOfModel['in']): { path: string; text: string }[] =>
  readdirSync(join(MODELS, which), { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)).sort().map((file) => ({ path: file.slice(join(MODELS, which).length + 1).replaceAll('\\', '/'), text: readFileSync(file, 'utf8') }))
