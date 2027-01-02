/** Which rules ask people most, and what a limit would take away (docs/agents/approvals.md, "A rule that asks too often"). */
import { type AmountStep, askedOften, MOST_COUNTED } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Time } from '../http/fields.ts'
import type { Runtime } from '../runtime.ts'
import { packageOf } from '../runs/packages.ts'

const Count = z.int().min(0)
export const AskedOften = z.object({
  from: Time,
  to: Time,
  /** There were more in this time than are counted: these are the newest `counted`. */
  isCut: z.boolean(),
  counted: Count,
  /** The one that asked most first. */
  rules: z.array(z.object({
    package: z.string(),
    packageTitle: z.string().nullable(),
    workflow: z.string(),
    workflowTitle: z.string().nullable(),
    /** `action:<name>` or `rule:<name>` of the package, or a check of the Runtime such as `content-check`. */
    rule: z.string(),
    /** Of that action, or of the rule of the package. */
    title: z.string().nullable(),
    /** When the package asks, as it stands there now: `decimal(${input.amount}) > 50`. Null: each time, or this is no rule of the package. */
    when: z.string().nullable(),
    asked: Count,
    yes: Count,
    no: Count,
    /** Of `no`: somebody wanted something else instead. */
    wanted: Count,
    /** Nobody answered in time. */
    nobody: Count,
    /** Nobody had to decide any more. */
    withdrawn: Count,
    waiting: Count,
    /** For each currency: up to this amount so many were decided, and to so many of them somebody said no. Each step has what is below it too, and the last one has all. */
    amounts: z.array(z.object({ currency: z.string(), steps: z.array(z.object({ upTo: z.string(), decided: Count, no: Count })) })),
  })),
})
export type AskedOften = z.input<typeof AskedOften>

/** A table of thirty lines helps nobody to choose a limit. */
const MOST_STEPS = 5
/** A limit that takes away less than this part of them is not worth a line. */
const WORTH = 0.1

/** Those steps that take away a good part more than the one before, and the last one, which has all. Where two take away the same, the lower one: it lets less through. */
export function stepsToRead(steps: readonly AmountStep[]): AmountStep[] {
  const last = steps.at(-1)
  if (!last) return []
  const shown: AmountStep[] = []
  for (const step of steps.slice(0, -1)) if (step.decided - (shown.at(-1)?.decided ?? 0) >= Math.max(1, last.decided * WORTH)) shown.push(step)
  // with more than fit, the ones that take away most: a limit is there so that people are asked less
  return [...shown.slice(-(MOST_STEPS - 1)), last]
}

export async function askedOftenIn(runtime: Runtime, area: string, days: number): Promise<AskedOften> {
  const to = runtime.clock.now()
  const from = new Date(to.getTime() - days * 86_400_000)
  const { counted, rules } = await runtime.store.inArea(area, (tx) => askedOften(tx, { from, to: new Date(to.getTime() + 1) }), 'approvals.asked_often')
  const packages = new Map(await Promise.all([...new Set(rules.map(({ release }) => release))].map(async (digest) => [digest, await packageOf(runtime, area, digest)] as const)))
  return {
    from, to, counted, isCut: counted >= MOST_COUNTED,
    rules: rules.map(({ release, amounts, ...one }) => {
      const pack = packages.get(release)
      const [kind, id = ''] = one.rule.split(/:(.*)/s)
      const action = pack && kind === 'action' && Object.hasOwn(pack.actions, id) ? pack.actions[id] : undefined
      const rule = pack && kind === 'rule' && Object.hasOwn(pack.rules, id) ? pack.rules[id] : undefined
      const when = action?.approval?.when
      return {
        ...one, packageTitle: pack?.manifest.title ?? null, workflowTitle: pack && Object.hasOwn(pack.workflows, one.workflow) ? pack.workflows[one.workflow]!.title : null, title: (action ?? rule)?.title ?? null,
        when: when === undefined || when === 'always' ? null : when, amounts: amounts.map(({ currency, steps }) => ({ currency, steps: stepsToRead(steps) })),
      }
    }),
  }
}
