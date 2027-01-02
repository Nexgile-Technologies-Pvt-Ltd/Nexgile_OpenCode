/**
 * A search that takes only some of the documents of a knowledge base (KBS-4): "only what holds in the country of this case". Here the field of the
 * case and the day of the search become fixed values, in the gateway and before any connector hears of it. Both come from the workflow and from the
 * clock, so no model can say them or leave them out, and a case that does not say it finds nothing: never documents of all countries. Pure.
 */
import { FIELD_LIMITS, valuesOf } from '@nexgile/agent-spec/documents'
import { type DocumentCondition, DocumentConditionSchema } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/index.ts'
import type { NowAndHere } from './found.ts'

/** `operation`: as the package writes the read. `problem`: why nothing may be searched for this case, as a sentence that names no value. */
export function operationFor(operation: JsonObject, here: NowAndHere): { operation: JsonObject } | { problem: string } {
  const { where, holds_on: asked, ...rest } = operation
  // the day as the read has named it, or none at all
  const operationThen = asked === undefined ? operation : { ...rest, ...(where !== undefined && { where }), ...(here.on && { holds_on: here.on }) }
  if (!Array.isArray(where)) return { operation: operationThen }
  const fixed: DocumentCondition[] = []
  for (const condition of where as DocumentCondition[]) {
    const { case: path, today, ...rest } = condition
    if (today) fixed.push({ ...rest, value: here.on ?? here.day })
    else if (path === undefined) fixed.push(condition)
    else {
      const found = ofCase(path, here.about)
      if ('problem' in found) return found
      const [one, ...more] = found.values
      const said = { ...rest, value: more.length === 0 ? one! : found.values }
      if (!DocumentConditionSchema.safeParse(said).success) return { problem: `The field "${path}" of this case cannot be compared with the field "${rest.field}" of the documents: only one number, or one day such as 2027-01-31, can be smaller or larger. So nothing was searched.` }
      fixed.push(said)
    }
  }
  return { operation: { ...operationThen, where: fixed as unknown as Json } }
}

function ofCase(path: string, about: JsonObject): { values: string[] } | { problem: string } {
  let at: Json | undefined = about
  for (const name of path.split('.')) at = at !== null && typeof at === 'object' && !Array.isArray(at) && Object.hasOwn(at, name) ? at[name] : undefined
  const values = valuesOf(at)
  if (values === null) return { problem: `The field "${path}" of this case is no text, no number and no list of them, so nobody knows which documents may be searched. Nothing was searched.` }
  if (values.length === 0) return { problem: `The field "${path}" of this case is empty, and it says which documents may be searched. So nothing was searched. A person has to fill it in.` }
  if (values.length > FIELD_LIMITS.values || values.some((value) => value.length > FIELD_LIMITS.value)) return { problem: `The field "${path}" of this case has more than ${FIELD_LIMITS.values} values, or a value of more than ${FIELD_LIMITS.value} letters, so it says nothing about which documents may be searched. Nothing was searched.` }
  return { values }
}
