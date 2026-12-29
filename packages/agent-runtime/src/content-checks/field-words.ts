/**
 * What the name of a field says about its value: in `{ "passport_number": 12345678 }` and `{ "customer": { "name": "Klein" } }` the word that
 * makes the value personal data stands beside it and not in it.
 */
import type { Json } from '../contracts/index.ts'
import { besideWords } from './find-more.ts'
import { labelOf, wordsOfField } from './meaning/labels.ts'

/** A longer value speaks for itself. */
const LONGEST = 300
/** They hold others and say nothing: `{ "data": { "name": … } }`. */
const HOLDERS = /^(?:data|items?|results?|rows?|records?|values?|input|output|body|payload|fields?|list|entries|entry|answers?|content|json|response|request|object|details|properties|attributes|elements?|nodes?)$/i

/** Forms, custom fields and lists of contacts say it beside the value: `{ "label": "Telefon", "value": "0431 1234567" }`, `{ "system": "phone", "value": … }`. */
const SAYS_WHAT = ['label', 'name', 'field', 'key', 'title', 'question', 'type', 'system', 'kind', 'id'] as const
const HOLDS_VALUE = /^(?:values?|val|answers?|content|text|number|response)$/i

/** The words to read before a value, such as `customer name: `, or `''` when its field says nothing that matters here. */
export class FieldWords {
  private readonly known = new Map<string, string>()

  before(fields: readonly string[], value: string): string {
    const field = fields.at(-1)
    if (field === undefined || value.length > LONGEST) return ''
    const holder = fields.at(-2)
    const id = holder === undefined ? field : `${holder}\n${field}`
    let words = this.known.get(id)
    if (words === undefined) this.known.set(id, (words = wordsBefore(field, holder)))
    return words
  }
}

/** The names of the fields around `key` of `node`, or what stands beside it when `key` says nothing. */
export function fieldsAt(words: FieldWords, fields: readonly string[], node: Readonly<Record<string, Json>>, key: string): readonly string[] {
  if (HOLDS_VALUE.test(key))
    for (const beside of SAYS_WHAT) {
      const said = Object.hasOwn(node, beside) ? node[beside] : undefined
      if (beside !== key && typeof said === 'string' && words.before([said], '') !== '') return [said]
    }
  return [...fields.slice(-1), key]
}

function wordsBefore(field: string, holder: string | undefined): string {
  if (field.length > 80) return ''
  const own = wordsOfField(field)
  const whole = holder === undefined || holder.length > 80 || HOLDERS.test(holder) ? own : `${wordsOfField(holder)} ${own}`
  const says = (words: string) => labelOf(words) !== null || besideWords(words)
  return says(whole) ? `${whole}: ` : says(own) && labelOf(own) !== 'maybe_name' ? `${own}: ` : ''
}
