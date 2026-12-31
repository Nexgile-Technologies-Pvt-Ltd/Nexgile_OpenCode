/**
 * What the cases of a set touch of their package (EVA-6): its rules, what its agents and steps can ask and do in other systems, and the ways in which a
 * workflow can end. What no case touches, no test of the set looks after.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { CaseShape } from './build.ts'
import type { SeenCase } from './seen.ts'
import { endsOf } from './shown.ts'

/** `read:order`, `action:refund`, `rule:refund-allowed`, `result:refunded`: what one case touched, so that a list of many is quickly put together. */
export type Touched = string

export function touchedBy(pkg: AgentPackage, { runs }: Pick<SeenCase, 'runs'>, { expect: { result } }: Pick<CaseShape, 'expect'>): Touched[] {
  const out = new Set<Touched>()
  const add = (kind: 'rule' | 'read' | 'action', id: string): void => {
    if (Object.hasOwn({ rule: pkg.rules, read: pkg.reads, action: pkg.actions }[kind], id)) out.add(`${kind}:${id}`)
  }
  for (const { events } of runs) {
    for (const { event } of events) {
      if (event.type === 'rule.decided') add('rule', event.rule)
      if (event.type === 'action.asked') add(event.tool.kind, event.tool.id)
    }
  }
  if (result !== undefined) out.add(`result:${result}`)
  return [...out].sort()
}

type Named = { id: string; title: string }
/** What a package has that a case can touch. `workflows`: those of the cases. A result of another one is no business of this set. */
export interface CanCover {
  rules: Named[]
  tools: Array<Named & { kind: 'read' | 'action' }>
  results: Named[]
}
export function canCover(pkg: AgentPackage, workflows: Iterable<string>): CanCover {
  const own = [...new Set(workflows)].filter((id) => Object.hasOwn(pkg.workflows, id))
  const named = (of: Readonly<Record<string, { title: string }>>): Named[] => Object.entries(of).map(([id, { title }]) => ({ id, title }))
  return {
    rules: named(pkg.rules), tools: (['read', 'action'] as const).flatMap((kind) => named({ read: pkg.reads, action: pkg.actions }[kind]).map((one) => ({ kind, ...one }))),
    results: [...new Set(own.flatMap((id) => endsOf(pkg, id)))].map((id) => ({ id, title: id })),
  }
}

/** Of so many, so many are touched by a case. `left`: those that none touches. */
export interface CoveredPart {
  all: number
  touched: number
  left: Named[]
}
export type Covered = Record<keyof CanCover, CoveredPart>
export function coveredBy({ rules, tools, results }: CanCover, touched: ReadonlySet<Touched>): Covered {
  const part = (all: ReadonlyArray<Named & { kind?: string }>, kindOf: string): CoveredPart => {
    const left = all.filter(({ id, kind = kindOf }) => !touched.has(`${kind}:${id}`))
    return { all: all.length, touched: all.length - left.length, left: left.map(({ id, title }) => ({ id, title })) }
  }
  return { rules: part(rules, 'rule'), tools: part(tools, ''), results: part(results, 'result') }
}
