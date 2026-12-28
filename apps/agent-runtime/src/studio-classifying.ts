/**
 * How sure is a step `classify` of cases whose class people have marked (FLW-6, docs/agents/scores.md)? Studio sends the classes and the cases,
 * without the marks, and gets back what the model of this area said, before anything sets it right. Nothing is kept here: an order that comes a
 * second time is asked again.
 */
import { setTimeout } from 'node:timers/promises'
import { type ContentChecksOptions, createContentChecks, MemoryHiddenValues } from '@nexgile/agent-runtime/content-checks'
import type { Json, ModelClient } from '@nexgile/agent-runtime/contracts'
import { classifyCases } from '@nexgile/agent-runtime/scores'
import { OrderFailed, OrderLeft, type OrderRunner } from '@nexgile/agent-runtime/studio-link'
import { ClassesSchema } from '@nexgile/agent-spec/schema'
import type { StudioLinkClassified } from '@nexgile/agent-spec/studio-link'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { Log } from './log.ts'

export interface StudioClassifyingOptions {
  areaSettings: Pick<AreaSettingsNow, 'of'>
  models: Pick<ModelClient, 'call'>
  /** The rules of the areas. */
  content: Omit<ContentChecksOptions, 'values'>
  log: Log
  sleep?: ((ms: number, signal: AbortSignal) => Promise<void>) | undefined
}

export function createStudioClassifying({ areaSettings, models, content, log, sleep = (ms, signal) => setTimeout(ms, undefined, { signal }) }: StudioClassifyingOptions): OrderRunner<'classify'> {
  return async ({ order: { id, area, step: written, cases }, stopped, closing, leaving }) => {
    const over = AbortSignal.any([stopped, closing, leaving])
    const read = ClassesSchema.safeParse(written)
    if (!read.success) throw new OrderFailed('not_understood', `This Runtime cannot read the classes: ${read.error.issues[0]!.message}`)
    const step = read.data
    const model = areaSettings.of(area, 'models')[step.model]?.model
    if (model === undefined) throw new OrderFailed('could_not_run', `The settings of the area "${area}" name no model for the role "${step.model}", which decides. Its administrator adds one.`)
    // the signs of hidden values are for this order alone, so they need no place in the database
    const checks = createContentChecks({ ...content, values: new MemoryHiddenValues() })
    const done = await classifyCases(step, cases.map((one) => ({ id: one.id, of: (one.of ?? null) as Json })), { areaId: area, models, content: checks, sleep }, over).catch((error: unknown) => {
      if (over.aborted) throw new OrderLeft('Looking at the cases was stopped, or this program ends.')
      throw error
    })
    log.info('studio_classified', { order: id, area, cases: cases.length, noResult: done.cases.filter(({ said }) => said === null).length, costUsd: done.costUsd })
    return { model, cost_usd: done.costUsd, cases: done.cases } satisfies StudioLinkClassified
  }
}
