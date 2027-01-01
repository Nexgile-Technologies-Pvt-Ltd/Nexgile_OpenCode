/**
 * Tests that a Runtime made out of real runs (EVA-6, docs/agents/test-sets.md). Each of them says what came out of its run. A person says whether that was right, and else what would have been: `withRight` writes that
 * into the test.
 */
import { z } from 'zod'
import { canonical, equal } from '../../changes/values.ts'
import { startOf } from '../../cut/index.ts'
import { checkData } from '../../schema/data-check.ts'
import { PACKAGE_LIMITS } from '../../schema/limits.ts'
import type { AgentPackage } from '../../schema/package.ts'
import { FieldNameSchema, IdSchema, text } from '../../schema/text.ts'
import type { PackageTest } from '../../schema/tests.ts'
import { JsonSchema, type Json } from '../../schema/values.ts'
import { fieldPlaces, type FieldPlace, testedOf } from '../past/reading.ts'

const DoneSchema = z.strictObject({ action: IdSchema, times: z.int().min(0).max(10_000), with: z.record(FieldNameSchema, JsonSchema).optional() })
/** How a run ended: its result, or how it stands when it has none, and each thing that it did, with what and how often. As the right one also with `text`: in a person's words. */
export const EndOfRunSchema = z.strictObject({
  result: IdSchema.optional(),
  state: z.enum(['done', 'failed', 'overdue', 'waiting']).optional(),
  actions: z.array(DoneSchema).max(PACKAGE_LIMITS.expectations).optional(),
  text: text({ max: PACKAGE_LIMITS.reason }).optional(),
})
export type EndOfRun = z.infer<typeof EndOfRunSchema>
export type DoneInRun = z.infer<typeof DoneSchema>

/** What came out of the run of this test, as it came. */
export function endOfRun({ expect: { result, state, actions } }: Pick<PackageTest, 'expect'>): EndOfRun {
  return { ...(result !== undefined ? { result } : state !== undefined && { state }), ...(actions && { actions: actions.map(({ action, times, with: given }) => ({ action, times, ...(given && { with: given }) })) }) }
}

const did = ({ actions = [] }: EndOfRun): string[] => actions.filter(({ times }) => times > 0).map((one) => canonical(one as Json)).sort()
/** The same end, whatever a person wrote beside it. What was done no times was not done. */
export const sameEnd = (one: EndOfRun, other: EndOfRun): boolean => one.result === other.result && (one.result !== undefined || (one.state ?? 'done') === (other.state ?? 'done')) && equal(did(one), did(other))
/** What came out was right, and nobody has more to say. */
export const isAsItCame = (came: EndOfRun, right: EndOfRun): boolean => (right.text ?? '') === '' && sameEnd(came, right)

/**
 * The test that expects what is right. Where only the words of an agent were wrong, a model looks at them: whether what the person wrote came out. What must not happen must not happen with any input.
 */
export function withRight(test: PackageTest, right: EndOfRun): PackageTest {
  const came = endOfRun(test)
  if (isAsItCame(came, right)) return test
  // where the judges of every test look stays: the same agents work on the same case, whatever comes of it
  const { judge: _, result: __, state: ___, actions: ____, ...rest } = test.expect
  const words = right.text ?? ''
  const named = new Set(right.actions?.map(({ action }) => action))
  const actions = [
    ...(right.actions ?? []).map(({ action, times, with: given }) => ({ action, times, ...(times > 0 && given && Object.keys(given).length > 0 && { with: given }) })),
    ...[...new Set(came.actions?.map(({ action }) => action))].filter((action) => !named.has(action)).map((action) => ({ action, times: 0 })),
  ]
  return {
    ...test,
    ...(words !== '' && { description: startOf(words, PACKAGE_LIMITS.description) }),
    expect: {
      ...rest,
      ...(right.result !== undefined ? { result: right.result, state: 'done' as const } : right.state !== undefined && { state: right.state }),
      ...(actions.length > 0 && { actions }),
      ...(words !== '' && sameEnd(came, right) && { judge: [startOf(`A person has said what would have been right in this case: “${words}” Is that what came out of it?`, PACKAGE_LIMITS.reason)] }),
    },
  }
}

const own = <T>(all: Record<string, T>, id: string): T | undefined => (Object.hasOwn(all, id) ? all[id] : undefined)

/** Why no test of this package can expect this end, for a person, or null. What came out of the run itself is always possible. */
export function problemOfEnd(pkg: Pick<AgentPackage, 'workflows' | 'actions' | 'rules' | 'agents'>, test: Pick<PackageTest, 'workflow' | 'expect'>, right: EndOfRun): string | null {
  const came = endOfRun(test)
  const { result, state, actions = [], text: words = '' } = right
  if (result === undefined && state === undefined && actions.length === 0 && words.trim() === '') return 'Say what would have been right: another result, something else that is done, or in your own words.'
  const results = (testedOf(pkg as AgentPackage, { kind: 'workflow', id: test.workflow ?? '' })?.decision.properties.result as { enum?: string[] } | undefined)?.enum
  if (result !== undefined && result !== came.result && !results?.includes(result)) return `This workflow has no result "${result}".`
  for (const { action, with: given = {} } of actions) {
    const known = own(pkg.actions, action)
    const before = came.actions?.filter((one) => one.action === action) ?? []
    if (!known) {
      if (before.length > 0) continue
      return `The package has no action "${action}".`
    }
    for (const [name, value] of Object.entries(given)) {
      if (before.some(({ with: was = {} }) => equal(was[name], value))) continue
      const field = own(known.input.properties, name)
      if (!field) return `The action "${known.title}" has no field "${name}".`
      const [bad] = checkData(field, value)
      if (bad) return `"${field.title ?? name}" of "${known.title}": ${bad.message}`
    }
  }
  return null
}

export interface ChoicesOfRun {
  title: string
  input: FieldPlace[]
  results: string[]
  /** Everything that the package can do, with the fields of each. */
  actions: Array<{ id: string; title: string; fields: FieldPlace[] }>
}
/** What a run of this workflow can end with. Null when the package has no such workflow any more. */
export function choicesOfRun(pkg: AgentPackage, workflow: string): ChoicesOfRun | null {
  const tested = testedOf(pkg, { kind: 'workflow', id: workflow })
  if (!tested) return null
  const { result } = tested.decision.properties
  return {
    title: tested.title, input: fieldPlaces(tested.input), results: result?.type === 'string' ? [...(result.enum ?? [])] : [],
    actions: Object.values(pkg.actions).map(({ id, title, input }) => ({ id, title, fields: Object.entries(input.properties).flatMap(([name, one]) => fieldPlaces({ type: 'object', properties: { [name]: one } })) })),
  }
}

/** Characters of one text, tried one after the other until everything together is short enough. */
const SHOWN = [20_000, 4_000, 500, 100]
/** What went in, short enough for a page and for a search. The test itself keeps the whole texts. */
export function inputToShow(input: Record<string, unknown>, bytes: number): { input: Record<string, unknown>; isCut: boolean } {
  const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
  for (const most of SHOWN) {
    let isCut = false
    const cut = (value: unknown): unknown => {
      if (typeof value === 'string' && value.length > most) return (isCut = true), `${value.slice(0, most).toWellFormed()}…`
      if (Array.isArray(value)) return value.map(cut)
      return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, cut(one)])) : value
    }
    const short = cut(input) as Record<string, unknown>
    if (size(short) <= bytes) return { input: short, isCut }
  }
  return { input: {}, isCut: true }
}
