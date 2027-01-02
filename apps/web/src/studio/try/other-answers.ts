/**
 * What flows and agents of other packages answered in a try, as a test of it says it under `others` (docs/agents/other-packages.md#tests). A test
 * starts none of them, so without these lines it could never pass.
 */
import { startOfMaybe } from '@nexgile/agent-spec/cut'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { SaidByOthers } from '@nexgile/agent-spec/make-tests'
import { PACKAGE_LIMITS, type Json, type OtherAnswer } from '@nexgile/agent-spec/schema'
import type { TryStep } from '@nexgile/agent-spec/studio-link'
import type { StudioTryStart } from '@nexgile/platform-client'
import { standingsIn } from './standing'

type JsonObject = { [name: string]: Json }
const isGroup = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

/** `credit-check/credit-expert`: a helper of another package says both names. One of the same package has only its own. */
function helperOf({ kind, id }: TryStep): { package: string; agent: string } | null {
  const [name, agent, more] = id.split('/')
  return kind === 'agent' && name && agent && more === undefined ? { package: name, agent } : null
}

/** The first one that fits counts in a test, so the one that asks for more comes first. `given`: what no model wrote. All that comes back is added to it. */
export function othersOf(model: PackageModel, start: StudioTryStart, steps: readonly TryStep[], given: SaidByOthers): OtherAnswer[] {
  const standing = standingsIn(model, start)
  const heard = steps.flatMap((step) => {
    if (step.state !== 'done' && step.state !== 'failed') return []
    const own = step.kind === 'workflow' ? standing(step.key).step : null
    const of = own?.kind === 'workflow' && own.package !== undefined ? { package: own.package, workflow: own.workflow } : helperOf(step)
    // what was too long to be shown whole is no answer, and the test says what it misses
    return of === null || (step.output && 'cut' in step.output) ? [] : [{ of, step, gave: step.output && 'value' in step.output ? step.output.value : null }]
  })
  for (const { gave } of heard) given.add(gave as Json)
  const byQuestion = new Map<string, OtherAnswer>()
  for (const { of, step: { state, input, problem }, gave } of heard) {
    const asked = input && 'value' in input && isGroup(input.value) ? given.sameAgain(input.value) : {}
    const question = JSON.stringify([of, asked])
    // an answer counts more than a failure, which was tried again
    if (state === 'failed' && byQuestion.has(question) && byQuestion.get(question)!.refused === undefined) continue
    byQuestion.set(question, {
      ...of, ...(Object.keys(asked).length > 0 && { with: asked }),
      ...(state === 'failed' ? { refused: { code: startOfMaybe(problem?.code, PACKAGE_LIMITS.title) || 'run_failed', message: startOfMaybe(problem?.message, PACKAGE_LIMITS.reason) || problem?.code || 'It failed.' } } : isGroup(gave) ? { gave } : {}),
    })
  }
  return [...byQuestion.values()].sort((a, b) => Object.keys(b.with ?? {}).length - Object.keys(a.with ?? {}).length)
}
