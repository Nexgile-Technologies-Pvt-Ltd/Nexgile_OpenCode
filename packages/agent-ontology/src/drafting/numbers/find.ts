/** A number that was found where the company counts it today, as a draft for the map: with its places, and with what a person has to look at before it counts (DRF-2). */
import type { Source } from '@nexgile/agent-spec/schema'
import { idFrom } from '../../entry/map.ts'
import type { Find } from '../../entry/merge.ts'
import type { OpenPoint } from '../../entry/open.ts'
import { NOTES_OF_LOW_RISK, sayNote, type Note } from '../../from-models/why.ts'
import type { InMap } from '../../from-queries/index.ts'
import type { CountingPlace } from './places.ts'

/** The words of a person, or those of a model about it. */
export interface NumberWords { title: string; description?: string; also?: string[] }
export interface NumberToPut extends NumberWords {
  said: InMap['said']
  instead: InMap['instead']
  notes: readonly Note[]
  places: ReadonlyArray<{ place: Pick<CountingPlace, 'id' | 'kind' | 'name' | 'connection'>; column: string }>
  /** What came out of the try, in one sentence without any value: whoever reads an entry may see fewer rows than whoever tried it. */
  tried: string
  /** Tables whose entry somebody approved without what this number needs of it, by their titles. The change waits beside each. */
  waitsFor?: readonly string[]
  /** When the places were read. */
  at: string
}
/** Places that an entry names. */
const MOST_PLACES = 5

/** What everybody may read about a place. The words of somebody's answer or question are theirs. */
export function sayPlace({ place: { id, kind, name }, column }: NumberToPut['places'][number]): string {
  if (name !== null) return kind === 'procedure' ? `${name}: ${column}` : `${name}.${column}`
  const last = id.slice(id.lastIndexOf(' ') + 1)
  return kind === 'answer' ? `a kept answer (${last}): ${column}` : `a question that is asked often (${last}): ${column}`
}

export function numberToFind({ title, description, also, said, instead, notes, places, tried, waitsFor = [], at }: NumberToPut): Find {
  const source = places.slice(0, MOST_PLACES).map((one): Source => ({ kind: 'database', ref: one.place.connection, place: short(sayPlace(one), 480), read_at: at }))
  const open: OpenPoint[] = [
    { kind: 'guess', code: 'guessed_number', field: 'formula', risk: 'high', text: `Is this what your company means by "${title}"? It is counted like this in ${listed(places.slice(0, MOST_PLACES).map(sayPlace))}.`, value: said.where === undefined ? said.formula : `${said.formula} where ${said.where}`, reason: tried },
    ...notes.map((note): OpenPoint => ({ kind: 'warning', code: note.code, field: 'formula', risk: NOTES_OF_LOW_RISK.has(note.code) ? 'low' : 'middle', text: ofQuery(sayNote(note)) })),
    ...(instead ? [{ kind: 'warning', code: 'other_column', field: 'formula', risk: 'low', text: `There ${instead.from} is added up, and here ${instead.to}: the map changes an amount only with the currency that stands beside it. In the try both gave the same.` } satisfies OpenPoint] : []),
    ...(waitsFor.length > 0 ? [{ kind: 'warning', code: 'waits_for_table', field: 'formula', risk: 'middle', text: `It can be worked out when the change that waits at ${listed(waitsFor.map((title) => `"${title}"`))} is taken: an amount may be added up, or has a currency, only when its table says so.` } satisfies OpenPoint] : []),
    { kind: 'question', code: 'known_answer', field: 'known', risk: 'low', text: `What was "${title}" in a time that is over? With an answer that somebody knows to be right, each check works the number out and compares.` },
  ]
  return { kind: 'number', content: { id: idFrom(title, 'number'), title, ...(description !== undefined && { description }), ...said, ...(also && also.length > 0 && { also }), source: source.length === 1 ? source[0]! : source }, open }
}
/** The notes were written for models of other programs, and here a query of the database says it. */
const ofQuery = (text: string): string => text.replaceAll('The model', 'The query there').replaceAll('the model', 'the query there')
const short = (text: string, most: number): string => ([...text].length > most ? `${[...text].slice(0, most - 1).join('')}…` : text)
const listed = (all: readonly string[]): string => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`)
