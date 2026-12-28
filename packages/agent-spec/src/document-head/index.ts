/**
 * What a Markdown file says about itself at its beginning, between two lines of `---`, as fields of the document (../documents/fields.ts). Beside the
 * other functions for documents, because only this one needs a reader of YAML, and the pages that search in documents do not.
 */
import { isMap, isScalar, isSeq, type Node, parseDocument, type YAMLMap } from 'yaml'
import { comparable, FIELD_LIMITS, isFieldName } from '../documents/fields.ts'

/** The title of a document is no field of it. */
const TITLE = 'title'

/**
 * `head`: the lines between the two `---`. Each name with a text, a number, a day, or a list of them. What is something else is left out, such as an
 * object, or a text over several lines: nothing can be compared with it. A mapping `fields`, as a document of a package has it, stands for what is in it.
 */
export function fieldsOfHead(head: string): Record<string, string[]> {
  // without a schema each value stays as it was written: "NO" is Norway and no "false", and 1.10 is not 1.1
  const document = parseDocument(head, { schema: 'failsafe', uniqueKeys: false, logLevel: 'silent' })
  if (document.errors.length > 0 || !isMap(document.contents)) return {}
  const found = new Map<string, string[]>()
  const take = (map: YAMLMap): void => {
    for (const { key, value } of map.items) {
      const name = textOf(key as Node | null)
      if (name === null || comparable(name) === TITLE) continue
      if (name === 'fields' && isMap(value)) {
        take(value)
        continue
      }
      const values = isSeq(value) ? value.items.map((one) => textOf(one as Node | null)) : [textOf(value as Node | null)]
      if (!isFieldName(name) || values.length === 0 || values.length > FIELD_LIMITS.values || values.includes(null)) continue
      if (found.size < FIELD_LIMITS.fields || found.has(name)) found.set(name, values as string[])
    }
  }
  take(document.contents)
  return Object.fromEntries(found)
}

/** One line of text. Null: it is empty, too long, or no text at all. */
function textOf(node: Node | null): string | null {
  if (!isScalar(node) || typeof node.value !== 'string') return null
  const text = node.value.trim()
  return text === '' || text.length > FIELD_LIMITS.value || /[\p{Cc}\p{Cs}]/u.test(text) ? null : text
}
