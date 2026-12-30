/**
 * What has some words in it, whatever kind of record it is.
 * https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/resources_search_parameterized_post.htm
 */
import { BadInput } from '../../calls/fill.ts'
import type { JsonObject } from '../../json.ts'
import type { AppFunction } from '../index.ts'
import { NAMES } from './kinds.ts'
import { listOf, NAME } from './records.ts'

const USUAL = ['Account', 'Contact', 'Lead', 'Opportunity', 'Case']
/**
 * "Reserved characters: ? & | ! { } [ ] ( ) ^ ~ * : \ " ' + -", and somebody who writes "Müller-Lüdenscheidt (GmbH)" means none of them.
 * A star at the end of a word is meant: "Druck*".
 */
export function wordsOf(text: string): string {
  const words = text.split(/\s+/).flatMap((word) => {
    const isBegun = /[\p{L}\p{N}]\*+$/u.test(word)
    const parts = word.split(/[?&|!{}[\]()^~*:\\"'+\-\p{Cc}]+/u).filter((part) => /[\p{L}\p{N}]/u.test(part))
    return parts.map((part, at) => (isBegun && at === parts.length - 1 ? `${part}*` : part))
  })
  // "To include the words 'and', 'or', and 'and not' in your search results, surround those words in double quotes."
  const all = words.map((word) => (/^(?:and|or|not)$/i.test(word) ? `"${word}"` : word))
  if (!words.some((word) => word.replace('*', '').length >= 2)) throw new BadInput('Give at least one word of two letters or more.')
  if (all.length > 20) throw new BadInput('These are more than 20 words.')
  // for files and products, one of the words is enough when nothing stands between them
  return all.join(' AND ')
}
const byWords: AppFunction = async ({ input, ask, fields, limit }) => {
  const q = wordsOf(String(input.words))
  const named = [...new Set(listOf<string>(input.kinds))]
  const kinds: Array<{ name: string; title: string; called: string | undefined }> = []
  for (const name of named.length > 0 ? named : USUAL) {
    if (!NAME.test(name)) throw new BadInput(`"${name}" is no kind of record.`)
    try {
      const there = await fields(name)
      kinds.push({ name, title: there.title, called: NAMES.find((one) => there.fields.some((field) => field.name === one)) })
    } catch (error) {
      // nobody has asked for this kind by its name: an account that sees no leads finds none
      if (named.length > 0 || !(error instanceof BadInput)) throw error
    }
  }
  if (kinds.length === 0) throw new BadInput('The account of the connection may see no records of the usual kinds. Say in "kinds" which ones it should look through.')
  const most = Math.min(limit + 1, 2_000)
  const sobjects = kinds.map(({ name, called }) => ({ name, fields: ['Id', ...(called === undefined ? [] : [called])], limit: most }))
  const { value } = await ask({ method: 'POST', path: '/parameterizedSearch', body: { q: '${input.q}', in: '${input.where}', sobjects: '${input.sobjects}', overallLimit: '${input.most}' } }, { q, where: input.onlyInNames === true ? 'NAME' : 'ALL', sobjects, most }, { mayRepeat: true })
  const { searchRecords: rows } = value as { searchRecords: JsonObject[] }
  return {
    found: rows.map((row) => {
      const kind = kinds.find(({ name }) => name === (row.attributes as JsonObject).type)
      return { record: row.Id!, kind: kind?.name ?? (row.attributes as JsonObject).type!, kindTitle: kind?.title ?? null, name: kind?.called === undefined ? null : (row[kind.called] ?? null) }
    }),
  }
}
export const RUN: Readonly<Record<string, AppFunction>> = { 'find-by-words': byWords }
