/**
 * A number that a model proposes, as a draft: "Turnover" as `sum(net_amount)` over the orders that were not cancelled. It becomes one only
 * when it can be worked out over the table as the map has it. Whether it is what the company means by the word, a person says.
 */
import { checkNumber } from '@nexgile/agent-spec/meanings'
import { PACKAGE_PARTS, readPart, type BusinessObject, type ObjectField, type PackageNumber } from '@nexgile/agent-spec/schema'
import type { EntryContent } from '../entry/entry.ts'
import { idFrom } from '../entry/map.ts'
import type { Find } from '../entry/merge.ts'
import { textInFull } from '../from-models/kept.ts'
import { placeOf, type DatabaseReader } from './describe.ts'
import type { NumberGuess } from './model.ts'
import { fieldForColumn } from './objects.ts'

/** Null when the table of the map cannot give this number: a column that is not there, an amount that may not be added up, two currencies. */
export function numberFind(reader: Pick<DatabaseReader, 'name'>, guess: NumberGuess, object: EntryContent, at: string): Find | null {
  const day = guess.day === undefined ? undefined : fieldForColumn(object, guess.day)
  if (day === null) return null
  // the model read what the database keeps, and the map has the amounts in full
  const fields = (object.fields ?? {}) as Record<string, ObjectField>
  const [formula, where] = [textInFull(guess.formula, fields), guess.where === undefined ? undefined : textInFull(guess.where, fields)]
  const said = {
    object: object.id, formula,
    ...(where === undefined ? {} : { where }), ...(guess.unit === undefined ? {} : { unit: guess.unit }), ...(day === undefined ? {} : { day }), ...(guess.also === undefined ? {} : { also: guess.also }),
  }
  const howIt = `${formula}${where === undefined ? '' : ` where ${where}`}`
  const content = {
    id: idFrom(guess.title, 'number'), title: guess.title, ...(guess.description === undefined ? {} : { description: guess.description }), ...said,
    source: { kind: 'database' as const, ref: reader.name, place: `${placeOf(guess.table)}: ${howIt}`, read_at: at, found_by: { method: 'model' as const, model: guess.model, prompt: guess.prompt } },
  }
  const number = readPart(PACKAGE_PARTS.numbers.schema, { ...content, state: 'draft' })
  // who answers for it and since when, a person says
  if (!number.ok && number.problems.some(({ path }) => path[0] !== 'owner' && path[0] !== 'valid')) return null
  if (checkNumber(content as Pick<PackageNumber, 'formula'>, object as unknown as BusinessObject).problems.some(({ severity }) => severity === 'error')) return null
  return {
    kind: 'number',
    content,
    open: [
      { kind: 'guess', code: 'guessed_number', field: 'formula', risk: 'high', text: `Is this what your company means by "${guess.title}"?`, value: howIt, reason: 'A model proposed it from the names of the columns.' },
      { kind: 'question', code: 'known_answer', field: 'known', risk: 'middle', text: `What was "${guess.title}" in a time that is over, such as last year? With an answer that somebody knows to be right, each check works the number out and compares.` },
    ],
  }
}
