/**
 * A record of any kind was made or changed. Its search is some moments behind, so what is just before is asked for once more, and what came already is
 * known by its name (https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm).
 */
import type { AppFunction } from '../index.ts'
import { changedIn, namedBy, nameFrom, objectOf } from './kinds.ts'
import { filtersOf } from './objects.ts'
import { searched, since } from './shared.ts'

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
export const RUN: Readonly<Record<string, AppFunction>> = { 'new-records': news(false), 'changed-records': news(true) }
