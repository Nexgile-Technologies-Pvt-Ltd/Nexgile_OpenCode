/**
 * What a decision table says in its variants (STP-2), as lines: all of them on the page of the rule, and what is different in one of them on its own
 * page. Whoever approves reads it here, so nothing that a variant says is left out.
 */
import type { Json } from '@nexgile/agent-spec/expr'
import { formatList } from '../../format'
import * as v from '../changes/values'
import type { Phrase, Speaker } from '../changes/values'

type Fields = { [name: string]: Json | undefined }
const fieldsOf = (value: unknown): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {})
const itemsOf = (value: unknown): Json[] => (Array.isArray(value) ? (value as Json[]) : [])
const has = (value: unknown): value is Json => value !== undefined && value !== null
const sentence = (words: string): string => words.replace(/[.!?。]?$/, (end) => end || '.')
const noted = (words: string, note: Json | undefined, say: Speaker): string => (has(note) ? `${sentence(words)} ${v.plain(note, say)}` : sentence(words))

/** Which field chooses the variant, and what holds when none fits. */
export const choosing = (by: Json | undefined, whenNone: Json | undefined, say: Speaker): string[] =>
  [say.t('studio.map.say.variantsBy', { by: v.plain(by, say) }), ...(whenNone === undefined ? [] : [v.word('whenNone')(whenNone, say)])]
export const holdsFor = (values: Json | undefined, say: Speaker): string => say.t('studio.map.say.variantValues', { values: formatList(itemsOf(values).map((one) => v.any(one, say))) })

const otherwiseLine: Phrase = (value, say) => {
  const { then, basis } = fieldsOf(value)
  if (value === null) return say.t('studio.map.say.variantNoOtherwise')
  return `${say.t('studio.map.say.otherwise', { value: v.any(then, say).replace(/\.$/, '') })}${basisWords(basis, say)}`
}
/** What the basis said in the same cells when somebody last looked at them. */
const basisWords = (basis: Json | undefined, say: Speaker): string => (has(basis) ? ` ${say.t('studio.map.say.variantBasis', { value: v.variantRow(basis, say) })}` : '')

/** What is different in one variant, a line for each row. */
export function ownLines(value: Json, say: Speaker): string[] {
  const { note, cells, rows, without, otherwise } = fieldsOf(value)
  return [
    ...(has(note) ? [sentence(v.plain(note, say))] : []),
    ...Object.entries(fieldsOf(cells)).map(([row, own]) => {
      const { when, then, note: why, basis } = fieldsOf(own)
      const words = when === undefined && then === undefined ? say.t('studio.map.say.variantNote', { row }) : say.t('studio.map.say.variantCells', { row, value: v.variantRow(own!, say) })
      return `${noted(words, why, say)}${basisWords(basis, say)}`
    }),
    ...itemsOf(rows).map((row) => {
      const { id, before, note: why } = fieldsOf(row)
      const at = has(before) ? say.t('studio.map.say.variantAbove', { row: v.plain(id, say), before: v.plain(before, say), value: v.row(row, say) }) : say.t('studio.map.say.variantAtEnd', { row: v.plain(id, say), value: v.row(row, say) })
      return noted(at, why, say)
    }),
    ...(without === undefined ? [] : [say.t('studio.map.say.variantWithout', { rows: v.names(without, say) })]),
    ...(otherwise === undefined ? [] : [otherwiseLine(otherwise, say)]),
  ]
}

/** Who said yes, and what exactly to: the file says it, and nobody else has to be believed. */
const approvedLines = (value: Json, say: Speaker): string[] => {
  const { by: _by, at: _at, ...others } = fieldsOf(value)
  return [sentence(say.t('studio.map.say.variantApproved', { value: v.approved(value, say) })), ...Object.entries(others).map(([field, one]) => `${field}: ${v.any(one, say)}`)]
}

/** What a variant says, field by field, for its own page: for whom it holds, and everything that is different there. */
export function variantFields(content: Readonly<Record<string, unknown>>, say: Speaker): { field: string; lines: string[] }[] {
  const { by, values, ...said } = content as Fields
  const own = ownLines(content as Json, say)
  const others = Object.entries(said).filter(([field, value]) => !ON_ITS_PAGE.has(field) && value !== undefined)
  return [
    { field: 'values', lines: [holdsFor(values, say), ...choosing(by, undefined, say)] },
    { field: 'own', lines: own.length > 0 ? own : [say.t('studio.map.say.variantSame')] },
    // what only a newer version of the app knows is called as in the file
    ...others.map(([field, value]) => ({ field, lines: [v.any(value, say)] })),
  ]
}
/** The title stands above it, a link leads to the rule, and the owner stands below as with every entry. */
const ON_ITS_PAGE = new Set(['id', 'title', 'rule', 'note', 'cells', 'rows', 'without', 'otherwise', 'owner', 'owner_of_rule', 'source'])

const HEAD = new Set(['id', 'title', 'values', 'note', 'cells', 'rows', 'without', 'otherwise', 'owner', 'source', 'state', 'approved'])

/** Everything that a table says about its variants: how one is chosen, and for each of them for whom it holds, who approves it, and what is different. */
export function variantsLines(value: Json, say: Speaker): string[] {
  const { by, when_none: whenNone, of } = fieldsOf(value)
  return [
    ...choosing(by, whenNone ?? 'basis', say),
    ...itemsOf(of).flatMap((one) => {
      const { id, title, values, owner, source, state, approved } = fieldsOf(one)
      const name = has(title) && title !== id ? say.t('studio.map.say.variantName', { title: v.plain(title, say), id: v.plain(id, say) }) : v.plain(id, say)
      const lines = [
        holdsFor(values, say),
        ...ownLines(one, say),
        ...(has(owner) ? [say.t('studio.map.say.variantOwner', { who: v.who(owner, say) })] : []),
        ...(has(source) ? [say.t('studio.map.say.variantSource', { source: v.sources(source, say) })] : []),
        ...(has(state) ? [sentence(v.word('state')(state, say))] : []),
        ...(approved === undefined ? [] : approvedLines(approved, say)),
        // what only a newer version of the app knows is called as in the file
        ...Object.entries(fieldsOf(one)).flatMap(([field, other]) => (HEAD.has(field) ? [] : [`${field}: ${v.any(other, say)}`])),
      ]
      return lines.map((words) => say.t('studio.map.say.inVariant', { variant: name, words }))
    }),
  ]
}
