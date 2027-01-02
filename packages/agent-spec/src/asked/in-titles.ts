/**
 * For people: a formula or a condition with the titles of the map in place of its names, where a name cannot say what the title says. A name has only Latin letters, so `税抜金額` is `field_7`, and
 * nobody who reads `sum(field_7) where field_6 != "取消"` knows what was counted. Whoever writes a formula or a question still writes the names.
 */
import type { Askable } from './askable.ts'
import { NO_COLUMN, WORD } from './names-in-text.ts'

type Named = Pick<Askable, 'tables' | 'overThings'>
/** Letters that no name has: Japanese, Greek, Arabic. "Größe" has its name `Groesse`, which says the same. */
const OTHER_LETTERS = /(?=\p{L})\P{Script=Latin}/u
const titleOr = (title: string | undefined, name: string): string => (title !== undefined && OTHER_LETTERS.test(title) ? title : name)

interface Place { title: string; fields: Readonly<Record<string, { title?: string | undefined }>> }
function placeOf(is: (id: string, name: string) => boolean, { tables, overThings }: Named): Place | undefined {
  const objects = overThings?.map.objects ?? {}
  return tables.find(({ id, name }) => is(id, name)) ?? Object.entries(objects).flatMap(([id, { title, fields }]) => (is(id, id.replaceAll('-', '_')) ? [{ title, fields }] : []))[0]
}

/** `table`: the one of which a name without a table in front of it is. Null: there is none, and every name has its table. */
export function inTitles(text: string, table: string | null, askable: Named): string {
  const own = table === null ? undefined : placeOf((id) => id === table, askable)
  const fieldOf = (place: Place | undefined, name: string): string => (place !== undefined && Object.hasOwn(place.fields, name) ? titleOr(place.fields[name]!.title, name) : name)
  return text.replace(WORD, (word) => {
    if (/^["']/.test(word) || NO_COLUMN.has(word.toLowerCase())) return word
    const at = word.indexOf('.')
    if (at < 0) return fieldOf(own, word)
    const place = placeOf((_, name) => name === word.slice(0, at), askable)
    return `${titleOr(place?.title, word.slice(0, at))}.${fieldOf(place, word.slice(at + 1))}`
  })
}
/**
 * The end of a sentence that a model gets with the names and people read too: the same condition in titles. Empty when the names say it. `name`: the sentence names the table as well.
 * The sentences are taken apart again in `@nexgile/shared/databases/answer-notes`.
 */
export function inOwnWords({ id, name }: { id: string; name?: string }, where: string, askable: Named): string {
  const named = name === undefined ? '' : `${name} with `
  const its = `${name === undefined ? '' : `${titleOr(placeOf((one) => one === id, askable)?.title, name)} with `}${inTitles(where, id, askable)}`
  return its === `${named}${where}` ? '' : ` In the words of the company: ${its}.`
}
