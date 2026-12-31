/**
 * What of the results of a step `data` came out of opened values (STP-1). The types of the package say it wherever they know it. Two things they do not
 * know: a workflow that another one has started gets an opened value in its input, and a run is given a file that a step before it had opened. So the
 * values themselves are looked at too, and what was calculated out of a sign is one again.
 */
import type { DataStep } from '@nexgile/agent-spec/schema'
import { behindResult, type ResultPath } from '@nexgile/agent-spec/data-step'
import { type CheckedExpression, type ExprType, type ExprValues, hidesSomething, jsonBehind, referencesOf, writeReference } from '@nexgile/agent-spec/expr'
import { howColumn } from '@nexgile/agent-spec/places'
import { openedIn } from '../content-checks/opened.ts'
import type { ContentOpened, Json } from '../contracts/index.ts'
import type { OpenedMark } from '../store/index.ts'
import { type HowOpened, openedByType } from './hidden.ts'

/** Agents may read what came of several values when they may read all of them. */
const stricter = (a: ContentOpened | undefined, b: ContentOpened): ContentOpened => (a === 'opened' || b === 'opened' ? 'opened' : 'readable')
const holdsUnknown = (type: ExprType): boolean =>
  type.kind === 'unknown' || (type.kind === 'list' ? holdsUnknown(type.of) : type.kind === 'object' && Object.values(type.fields).some((field) => holdsUnknown(field.type)))

export interface OpenedResults {
  step: Pick<DataStep, 'id' | 'results'>
  /** What the step gives, as the package says it. */
  type: ExprType
  places: readonly ResultPath[]
  checkedAt(path: ResultPath): CheckedExpression
  /** With the signs in them. */
  values: ExprValues
  /** By the name of the result that has the rows of the file. */
  files: ReadonlyMap<string, OpenedMark>
}

export function openedByValues({ step, type, places, checkedAt, values, files }: OpenedResults): HowOpened {
  const byType = openedByType(type)
  const behind = behindResult(step)
  const found = new Map<string, ContentOpened>()
  const note = (name: string, kind: ContentOpened): void => {
    for (const one of behind(name)) found.set(one, stricter(found.get(one), kind))
  }
  for (const path of places) {
    const name = path[1]!
    const { expr, types } = checkedAt(path)
    for (const reference of referencesOf(expr)) {
      if (reference.root === 'steps' && reference.step === step.id) continue
      const said = types.get(writeReference(reference))
      if (said && hidesSomething(said) && !holdsUnknown(fieldOf(type, name))) continue
      const signs = openedIn((jsonBehind(reference, values) ?? null) as Json)
      if (signs.length > 0) note(name, signs.some((sign) => sign.startsWith('[opened')) ? 'opened' : 'readable')
    }
  }
  const columns = new Map<string, HowOpened>()
  for (const [name, { agents }] of files) {
    const result = step.results[name]
    const how = { isHidden: agents === true ? 'readable' as const : 'opened' as const, readable: Array.isArray(agents) ? agents : [] }
    if (typeof result === 'object' && 'rows_of' in result) columns.set(name, ([, field]) => howColumn(how, result.columns[field!]?.heading ?? field!))
    for (const one of behind(name)) if (one !== name) found.set(one, stricter(found.get(one), how.isHidden))
  }
  // yes and no say little, and stand everywhere
  return (path, value) => byType(path, value) ?? (typeof value === 'boolean' ? null : (columns.get(path[0]!)?.(path, value) ?? found.get(path[0]!) ?? null))
}

const fieldOf = (type: ExprType, name: string): ExprType => (type.kind === 'object' && Object.hasOwn(type.fields, name) ? type.fields[name]!.type : { kind: 'unknown' })
