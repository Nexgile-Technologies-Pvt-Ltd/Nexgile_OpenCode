/** The files that a step or an agent writes (FIL-4, BLD-5), in the words of a change and of a side page: what they are made of, and how they are written. */
import type { Json } from '@nexgile/agent-spec/expr'
import { formatList } from '../../format'
import { apart } from '../../shell/display'
import { shapeLines } from '../data-words'
import * as v from './values'
import type { Phrase, Speaker } from './values'

const MISSING = '…'
const fieldsOf = (value: Json | undefined): { [name: string]: Json | undefined } => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {})
const itemsOf = (value: Json | undefined): readonly Json[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value])
const has = (value: Json | undefined): value is Json => value !== undefined && value !== null

/** A template that an agent fills: what the file is called, its kind, and what a program puts in. */
export const filled: Phrase = (value, say) => {
  const { template, name, with: values, as, html } = fieldsOf(value)
  const said = say.t(has(as) ? 'studio.changes.value.filledAs' : 'studio.changes.value.filled', { template: v.plain(template, say), name: v.any(name, say), ...(has(as) && { kind: v.word('written')(as, say) }) })
  return `${said}${v.given(values, say)}${has(html) ? `, ${pageRules(html, say)}` : ''}`
}
/** What a page of HTML may have beside its words. */
export const pageRules: Phrase = (value, say) => {
  const { scripts, pictures_from: from } = fieldsOf(value)
  return formatList([...(scripts === true ? [say.t('studio.changes.value.pageScripts')] : []), ...(itemsOf(from).length > 0 ? [say.t('studio.changes.value.pagePictures', { sites: v.names(from, say) })] : [])]) || say.t('studio.changes.value.pageNothing')
}
/** A file for the next program: its shape, and how it is written. */
export const dataFile: Phrase = (value, say) => {
  const { id, name, description, shape, with: values, as, amounts, layout } = fieldsOf(value)
  const how = [has(amounts) && v.word('amounts')(amounts, say), has(layout) && v.word('layout')(layout, say), has(description) && v.plain(description, say)].filter((one) => typeof one === 'string')
  return `${say.t('studio.changes.value.dataFile', { id: v.plain(id, say), kind: v.word('written')(as ?? 'json', say), name: v.any(name, say), shape: shapeLines(shape, say).join(' ') })}${v.given(values, say)}${how.map((one) => `, ${one}`).join('')}`
}
/** What stands in a document, from the top to the bottom. */
export const block: Phrase = (value, say) => {
  const { heading, level, text, figures, table, columns: shown, picture, alt } = fieldsOf(value)
  if (has(heading)) return say.t('studio.changes.value.blockHeading', { text: v.any(heading, say), level: v.plain(level ?? 1, say) })
  if (has(figures)) return say.t('studio.changes.value.blockFigures', { figures: formatList(itemsOf(figures).map(fieldsOf).map((one) => `${apart(v.any(one.label, say))}: ${v.any(one.value, say)}`)) })
  if (has(table)) return has(shown) ? say.t('studio.changes.value.blockTableOf', { list: v.any(table, say), columns: v.columns(shown, say) }) : say.t('studio.changes.value.blockTable', { list: v.any(table, say) })
  if (has(picture)) return say.t('studio.changes.value.blockPicture', { picture: v.any(picture, say), alt: v.any(alt, say) })
  return say.t('studio.changes.value.blockText', { text: v.any(text, say) })
}
/** One on each line, so that a page marks what is different. */
export const blockLines = (value: Json | undefined, say: Speaker): string | null => (value === undefined ? null : itemsOf(value).map((one) => block(one, say)).join('\n'))
/** The files that an agent writes. */
export const writes: Phrase = (value, say) => {
  const { kinds, templates, data } = fieldsOf(value)
  return formatList([...itemsOf(kinds).map((one) => v.word('written')(one, say)), ...itemsOf(templates).map((one) => filled(one, say)), ...itemsOf(data).map((one) => dataFile(one, say))]) || MISSING
}
/** What the next program expects of a file. */
export const shape: Phrase = (value, say) => shapeLines(value, say).join(' ') || MISSING
