/** What is not right yet in an entry, for people who write it in a form (CMP-4): a field without a value is missing, an entry that is not there is named, and the rest is a sentence of the format. */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { CompanyMapKind } from '@nexgile/platform-client'
import { formatNumber } from '../format'
import { fieldWord } from '../studio/form/labels'
import { fieldLabel, placeInText } from '../studio/ontology/entry-words'
import type { MapKind } from '../studio/ontology/map-entry'
import { dataFieldsOf, fieldWords } from './write/data-fields'
import { partOfKind } from './write/package'

export interface EntryProblem { path: readonly string[]; message: string; at?: number | undefined }

export const valueAt = (content: unknown, path: readonly (string | number)[]): unknown => path.reduce<unknown>((value, name) => (typeof value === 'object' && value !== null ? (value as Readonly<Record<string, unknown>>)[name] : undefined), content)
/** A line of an input or an output by what people call it, such as "Amount of the order". */
function lineWords(t: TFunction, shape: unknown, name: string): string {
  const lines = dataFieldsOf(shape) ?? []
  const at = lines.findIndex((line) => line.name === name)
  return at < 0 ? name : fieldWords(t, lines[at]!, at + 1)
}
/** Where it is in the entry, as the form calls it. Places in a list have numbers that the form does not show, but each case of a rule has one. */
function placeWords(t: TFunction, kind: MapKind, content: Readonly<Record<string, unknown>>, [first, ...rest]: readonly string[]): string {
  if (kind === 'rule' && first === 'table' && rest.length > 0) {
    const [place, ...inside] = rest[0] === 'rows' && rest.length > 1 ? [t('companyMap.write.rule.case', { number: formatNumber(Number(rest[1]) + 1) }), ...rest.slice(2)] : rest[0] === 'otherwise' ? [t('companyMap.write.rule.otherwise'), 'then', ...rest.slice(1)] : [fieldLabel(t, kind, first), ...rest]
    const [side, name] = inside
    return [place, ...(name === undefined ? [] : side === 'when' ? [lineWords(t, content.input, name)] : side === 'then' ? [lineWords(t, content.output, name)] : inside)].join(', ')
  }
  const part = partOfKind(kind as CompanyMapKind)
  const word = (path: readonly string[]) => (part === null || first === 'input' || first === 'output' ? path.at(-1)! : fieldWord(t, part, [...path]))
  return [fieldLabel(t, kind, first!), ...rest.flatMap((name, index) => (/^\d+$/.test(name) ? [] : [word([first!, ...rest.slice(0, index + 1)])]))].join(', ')
}

export function problemWords(t: TFunction, kind: MapKind, content: Readonly<Record<string, unknown>>, { path, message, at }: EntryProblem) {
  if (path.length === 0) return written(message)
  const value = valueAt(content, path)
  if (value === undefined || value === '') return t('companyMap.write.isMissing', { field: placeWords(t, kind, content, path) })
  const says = typeof value === 'string' && /^The map has no [a-z ]+ "/.test(message) ? t('companyMap.write.notInMap', { name: written(value) }) : typeof value === 'string' && message.startsWith('Agents are not asked about the business object') ? t('companyMap.write.notAsked', { name: written(value) }) : written(message)
  return <><span className="font-medium">{placeWords(t, kind, content, path)}: </span>{says}{placeInText(t, at)}</>
}
