/**
 * The words by which a number chooses its rows: `state == "open"`, `kind != "internal"`, `status == 3`. When a source begins to write them in another way, no column is gone and no type is another
 * one, and still whoever counts the open complaints counts none (CMP-8, docs/cloud/company-map-changes.md).
 */
import type { Expr } from '@nexgile/agent-spec/expr'
import { partsOf, rightsOf } from '@nexgile/agent-spec/meanings'
import type { AgentPackage } from '@nexgile/agent-spec/schema'

type Objects = AgentPackage['objects']

/** One of them, with the column in which it has to stand. */
export interface ChosenWord {
  object: string
  /** As the object calls the column. */
  field: string
  column: string
  /** A whole number that stands for something is one too. */
  word: string
  isNumber?: true
}

/** Out of the conditions of a number. `at`: which field of which object a name in them means. An amount is not chosen by what stands for something: that nothing costs 0 any more says nothing. */
export function wordsIn(conditions: readonly Expr[], objects: Objects, at: (path: readonly string[]) => readonly [object: string, field: string] | null): ChosenWord[] {
  const found = new Map<string, ChosenWord>()
  for (const one of conditions.flatMap((expr) => [...partsOf(expr)])) {
    if (one.kind !== 'compare' || (one.op !== '==' && one.op !== '!=')) continue
    const [name, word] = one.left.kind === 'reference' ? [one.left, one.right] : [one.right, one.left]
    if (name.kind !== 'reference' || name.reference.root !== 'row' || word.kind !== 'literal' || (word.type !== 'text' && word.type !== 'whole') || word.value === '') continue
    const [object, field] = at(name.reference.path) ?? []
    const schema = object === undefined || field === undefined ? undefined : objects[object]?.fields[field]
    if (object === undefined || field === undefined || schema === undefined || (word.type === 'whole' && rightsOf(schema).includes('add_up'))) continue
    const chosen: ChosenWord = { object, field, column: schema.column ?? field, word: word.value, ...(word.type === 'whole' && { isNumber: true as const }) }
    found.set(JSON.stringify([object, field, word.value]), chosen)
  }
  return [...found.values()]
}
