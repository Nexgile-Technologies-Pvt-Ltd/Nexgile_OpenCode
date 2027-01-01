/**
 * Does a judge of Studio say what people say (QUA-1, docs/agents/judges.md)? Studio sends the judge and the answers, without the marks of
 * people, and gets back what the model of this area said. Nothing is kept here: an order that comes a second time is judged again. A judge that is a program
 * (EVA-5) comes with its text, and runs in the sealed box where the area lets code run. What it printed goes back too, because whoever writes it has to see that.
 */
import { type ContentChecksOptions, createContentChecks, MemoryHiddenValues } from '@nexgile/agent-runtime/content-checks'
import type { ModelClient } from '@nexgile/agent-runtime/contracts'
import { CodeDesk, judgeInBox } from '@nexgile/agent-runtime/code'
import { type AnswerToJudge, judgeAnswers, modelJudge } from '@nexgile/agent-runtime/evals'
import { OrderFailed, OrderLeft, type OrderRunner } from '@nexgile/agent-runtime/studio-link'
import { startOf } from '@nexgile/agent-spec/cut'
import { judgeOf } from '@nexgile/agent-spec/judges'
import { JudgeSchema } from '@nexgile/agent-spec/schema'
import { STUDIO_LINK_LIMITS, type StudioLinkJudged } from '@nexgile/agent-spec/studio-link'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { Log } from './log.ts'

export interface StudioJudgingOptions {
  areaSettings: Pick<AreaSettingsNow, 'of'>
  models: Pick<ModelClient, 'call'>
  /** The rules of the areas. */
  content: Omit<ContentChecksOptions, 'values'>
  code: CodeDesk
  log: Log
}

export function createStudioJudging({ areaSettings, models, content, code, log }: StudioJudgingOptions): OrderRunner<'judge'> {
  return async ({ order: { id, area, judge: file, program, answers, times }, stopped, closing, leaving }) => {
    const over = AbortSignal.any([stopped, closing, leaving])
    const read = JudgeSchema.safeParse(file)
    if (!read.success) throw new OrderFailed('not_understood', `This Runtime cannot read the judge: ${read.error.issues[0]!.message}`)
    const judge = judgeOf(read.data)
    if (!judge) throw new OrderFailed('not_supported', `This Runtime does not know version ${read.data.version} of the ready judge "${read.data.ready}". Install a newer version of it.`)
    const modelOf = (role: string): string | null => areaSettings.of(area, 'models')[role]?.model ?? null
    if (judge.kind === 'model' && modelOf(judge.role) === null) throw new OrderFailed('could_not_run', `The settings of the area "${area}" name no model for the role "${judge.role}", which judges. Its administrator adds one.`)
    // the signs of hidden values are for this order alone, so they need no place in the database
    const checks = createContentChecks({ ...content, values: new MemoryHiddenValues() })
    const desk = new CodeDesk({ ...code.options, content: checks })
    if (judge.kind === 'code') {
      if (program === undefined) throw new OrderFailed('not_understood', `The order holds no program for the judge "${judge.title}".`)
      const off = await desk.whyOff(area)
      if (off) throw new OrderFailed('could_not_run', `No program can judge in the area "${area}". ${off.message}`)
    }
    const inBox = program === undefined ? undefined : {
      program,
      run: (asked: Parameters<typeof judgeInBox>[1], answer: string, signal: AbortSignal) => judgeInBox(desk, asked, { scope: { areaId: area, runId: id, caseId: answer, releaseDigest: '' }, workflowId: 'judge', key: `judge:${id}:${answer}` }, signal),
    }
    const done = await judgeAnswers(judge, answers as AnswerToJudge[], { areaId: area, times, judge: modelJudge(models, () => area, modelOf), content: checks, inBox }, over).catch((error: unknown) => {
      if (over.aborted) throw new OrderLeft('The judging was stopped, or this program ends.')
      throw error
    })
    log.info('studio_judged', { order: id, area, answers: answers.length, times, noResult: done.answers.filter(({ said }) => said.some(({ result }) => result === null)).length, costUsd: done.costUsd })
    return { model: judge.kind === 'model' ? modelOf(judge.role) : null, cost_usd: done.costUsd, answers: done.answers.map(({ id: of, said }) => ({ id: of, said: said.map((one) => ({ ...one, reason: startOf(one.reason, STUDIO_LINK_LIMITS.messageChars), ...(one.ran && { ran: { ...one.ran, printed: beginAndEnd(one.ran.printed) } }) })) })) } satisfies StudioLinkJudged
  }
}

/** A program can print more than anybody reads. Its beginning says what it did, and its end what it did last. */
function beginAndEnd(printed: string): string {
  const most = STUDIO_LINK_LIMITS.judgePrinted
  return printed.length <= 2 * most ? printed : `${printed.slice(0, most).toWellFormed()}\n… (${printed.length - 2 * most} characters are left out here) …\n${printed.slice(-most).toWellFormed()}`
}
