/**
 * A record of any kind was made or changed. Its search is some moments behind, so what is just before is asked for once more, and what came already is
 * known by its name (https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm).
 */
import type { JsonObject } from '../../json.ts'
import type { AppFunction } from '../index.ts'
import { changedIn, namedBy, nameFrom, objectOf } from './kinds.ts'
import { filtersOf } from './objects.ts'
import { CRM, inParts, QUESTION, type Row, searched, since } from './shared.ts'

const SEARCH_BEHIND_MS = 2 * 60_000
const news = (isChange: boolean): AppFunction => async (parts) => {
  const { input, run, limit } = parts
  const object = objectOf(input.object)
  const sort = isChange ? changedIn(object) : 'createdate'
  const filters = [since(sort, String(Date.parse(run.since!) - SEARCH_BEHIND_MS)), ...(await filtersOf(parts, object, input.conditions))]
  const named = await namedBy(parts, object)
  const found = await searched(parts, object, { filters, names: named, sort, isOldestFirst: true }, limit)
  return { records: found.map(({ id, properties, createdAt, updatedAt }) => ({ object, record: id, name: nameFrom(properties, named), madeAt: createdAt, changedAt: updatedAt })) }
}
/** The numbers that were given up for a record. */
const GONE = 'hs_merged_object_ids'
/** "A maximum of 50 inputs" with the history of a property: https://developers.hubspot.com/docs/api-reference/latest/crm/using-object-apis */
const WITH_HISTORY = 50
type Past = Row & { propertiesWithHistory?: Record<string, Array<{ value: string; timestamp: string }>> }
const numbersIn = (value: string): string[] => value.split(';').map((one) => one.trim()).filter((one) => one !== '')
/** Two were made one since then. The record that is left names all that were ever given up for it, and only the history of this property says when. */
const merges: AppFunction = async (parts) => {
  const { input, run, limit, ask } = parts
  const object = objectOf(input.object)
  const from = Date.parse(run.since!) - SEARCH_BEHIND_MS
  const named = await namedBy(parts, object)
  const found = await searched(parts, object, { filters: [since(changedIn(object), String(from)), { propertyName: GONE, operator: 'HAS_PROPERTY' }], names: named, sort: changedIn(object), isOldestFirst: true }, limit)
  const names = new Map(found.map(({ id, properties }) => [id, nameFrom(properties, named)]))
  const merged: JsonObject[] = []
  for (const some of inParts([...names.keys()], WITH_HISTORY)) {
    const { value } = await ask({ method: 'POST', path: `${CRM}/{object}/batch/read`, body: { properties: [], propertiesWithHistory: [GONE], inputs: '${input.inputs}' } }, { object, inputs: some.map((id) => ({ id })) }, QUESTION)
    for (const { id, propertiesWithHistory: past } of (value as unknown as { results: Past[] }).results) {
      const known = new Set<string>()
      for (const { value: all, timestamp: at } of (past?.[GONE] ?? []).toSorted((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))) {
        for (const gone of numbersIn(all)) if (!known.has(gone)) {
          known.add(gone)
          if (Date.parse(at) >= from) merged.push({ object, gone, record: id, name: names.get(id) ?? null, mergedAt: new Date(at).toISOString() })
        }
      }
    }
  }
  return { merges: merged.sort((a, b) => Date.parse(String(a.mergedAt)) - Date.parse(String(b.mergedAt))) }
}
export const RUN: Readonly<Record<string, AppFunction>> = { 'new-records': news(false), 'changed-records': news(true), 'records-merged': merges }
