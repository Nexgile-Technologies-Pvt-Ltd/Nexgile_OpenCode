/** What is not right yet in an entry, for people who write it in a form (CMP-4): a field without a value is missing, an entry that is not there is named, and the rest is a sentence of the format. */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import { fieldLabel } from '../studio/ontology/entry-words'
import type { MapKind } from '../studio/ontology/map-entry'

export interface EntryProblem { path: readonly string[]; message: string }

const valueAt = (content: unknown, path: readonly string[]): unknown => path.reduce<unknown>((value, name) => (typeof value === 'object' && value !== null ? (value as Readonly<Record<string, unknown>>)[name] : undefined), content)
/** Places in a list have numbers that the form does not show. */
const placeWords = (t: TFunction, kind: MapKind, [first, ...rest]: readonly string[]): string => [fieldLabel(t, kind, first!), ...rest.filter((part) => !/^\d+$/.test(part))].join(', ')

export function problemWords(t: TFunction, kind: MapKind, content: Readonly<Record<string, unknown>>, { path, message }: EntryProblem) {
  if (path.length === 0) return written(message)
  const value = valueAt(content, path)
  if (value === undefined || value === '') return t('companyMap.write.isMissing', { field: placeWords(t, kind, path) })
  const says = typeof value === 'string' && /^The map has no [a-z ]+ "/.test(message) ? t('companyMap.write.notInMap', { name: written(value) }) : written(message)
  return <><span className="font-medium">{placeWords(t, kind, path)}: </span>{says}</>
}
