/** What waits in the inbox of a person, for the cards that they get in their chat program (CHN-5). docs/agents/channels.md is the page. */
import type { AskedHere, Asks } from '@nexgile/agent-runtime/channels'
import { getArea } from '@nexgile/agent-runtime/store'
import type { Runtime } from '../../runtime.ts'
import { answerApproval, lookAtApproval, reasonIn } from './approval.ts'
import { answerQuestion, lookAtQuestion } from './question.ts'
import { nameWhatWaits } from './name.ts'
import type { AnswersThere } from './settings.ts'
import { CardWriter } from './values.ts'

export { asksThere, NOTHING_THERE, type AnswersThere } from './settings.ts'

/** `there`: what people may answer in this chat program of the area. */
export function asksIn(runtime: () => Runtime, there: (areaId: string, channel: string) => AnswersThere): Asks {
  const writerFor = async ({ areaId, language }: AskedHere): Promise<CardWriter> => {
    const area = await runtime().store.inArea(areaId, (tx) => getArea(tx), 'inbox.area')
    return new CardWriter(language, area!.timeZone, runtime().clock.now())
  }
  return {
    async look(asked, { looksAgain }) {
      const [writer, allowed] = [await writerFor(asked), there(asked.areaId, asked.channel)]
      if (asked.onlyName) return nameWhatWaits(runtime(), asked, writer)
      return asked.about === 'approval' ? lookAtApproval(runtime(), asked, writer, allowed, looksAgain) : lookAtQuestion(runtime(), asked, writer, allowed)
    },
    async answer(asked, { answer, fields, saw }) {
      if (asked.onlyName) return { kind: 'late' }
      if (asked.about === 'question') return answerQuestion(runtime(), asked, await writerFor(asked), { fields, saw })
      return answer === 'answer' ? { kind: 'late' } : answerApproval(runtime(), asked, { answer, reason: reasonIn(fields), saw })
    },
  }
}
