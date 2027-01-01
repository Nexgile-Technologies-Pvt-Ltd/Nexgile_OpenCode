/**
 * "100 * cancelled_orders / orders" (DRF-2, docs/cloud/company-map-drafts.md). The number of orders leaves out what was cancelled, because a sentence or a person says so, and from then on the
 * cancelled ones are not among them: the share would be one of the cancelled to all others. So a share whose one part counts what the other leaves out counts both by itself, out of all rows.
 */
import { idOfName, namesInText, type MapForNumbers } from '@nexgile/agent-spec/meanings'
import { conditionsIn } from './parts.ts'
import type { ModelNumber } from './said.ts'
import { homeOf, measureIn } from './same.ts'

type Part = Pick<ModelNumber, 'id' | 'said' | 'objects' | 'tables'>
const conditionsOf = ({ said: { where } }: Part): readonly string[] => (where === undefined ? [] : conditionsIn(where) ?? [])

/** `count()` of these rows alone, and the same of different values. Null: it is more than that. */
function inOnePiece(formula: string, rows: string): string | null {
  if (formula === 'count()') return `count(${rows})`
  const column = /^count_different\(\s*([\w.]+)\s*\)$/.exec(formula)?.[1]
  if (column !== undefined) return rows === '' ? formula : `count_different(${column}, ${rows})`
  return rows === '' && /^count(?:_different)?\([^()]*\)$/.test(formula) ? formula : null
}

/** The share as it is when nothing is wrong with it. Null: it cannot be said in one piece, and it is none. */
export function shareOfAll(share: ModelNumber, numbers: readonly Part[], map: MapForNumbers): ModelNumber | null {
  const { formula, day: ownDay, thing: _thing, object: _object, ...rest } = share.said
  const parts = formula.includes('/') ? share.needs.flatMap((id) => numbers.find((one) => one.id === id) ?? []) : []
  if (parts.length < 2) return share
  const isCounted = (condition: string, part: Part): boolean => condition.includes(' != "') && parts.some((other) => other !== part && `${other.said.formula} ${other.said.where ?? ''}`.includes(condition.replace(' != ', ' == ')))
  if (!parts.some((part) => conditionsOf(part).some((one) => isCounted(one, part)))) return share

  // a share of two numbers stands where it can name both, and in one piece it stands over their rows
  const { thing, object } = parts[0]!.said
  const home = homeOf({ thing, object })
  if (parts.some(({ said }) => homeOf(said) !== home) || (rest.where !== undefined && homeOf(share.said) !== home)) return null
  const inOne = new Map<string, string>()
  for (const part of parts) {
    const rows = conditionsOf(part).filter((one) => !isCounted(one, part)).join(' and ')
    const counted = inOnePiece(part.said.formula.trim(), rows)
    if (counted === null) return null
    inOne.set(part.id, counted)
  }
  const days = new Set([...(ownDay === undefined ? [] : [ownDay]), ...parts.map(({ said }) => said.day)])
  if (days.size > 1) return null
  const [day] = days
  const names = namesInText(formula, { over: share.said.thing === undefined ? 'object' : 'thing', isFormula: true }) ?? []
  const said = { ...rest, ...(thing === undefined ? { object } : { thing }), formula: names.toReversed().reduce((now, { name, from, isNumber }) => (isNumber ? `${now.slice(0, from)}${inOne.get(idOfName(name)) ?? name}${now.slice(from + name.length)}` : now), formula), ...(day !== undefined && { day }) }
  const objects = [...new Map([...parts, share].flatMap((one) => one.objects.map((object) => [object.id, object] as const))).values()]
  const measure = measureIn(said, { ...map, objects: { ...map.objects, ...Object.fromEntries(objects.map((one) => [one.id, one])) } })
  return measure && { ...share, said, measure, objects, tables: [...new Set([...share.tables, ...parts.flatMap(({ tables }) => tables)])], needs: [] }
}
