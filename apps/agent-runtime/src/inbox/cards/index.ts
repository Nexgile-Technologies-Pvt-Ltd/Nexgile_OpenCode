/** What waits in the inbox of a person, for the cards that they get in their chat program (CHN-5). docs/agents/channels.md is the page. */
import type { AskedHere, Asks } from '@nexgile/agent-runtime/channels'
import { isForTests } from '@nexgile/agent-runtime/for-tests'
import { classOfRun, getApproval, getArea, getPersonInArea, getQuestion, rolesInAreas } from '@nexgile/agent-runtime/store'
import type { Runtime } from '../../runtime.ts'
import { answerApproval, lookAtApproval, reasonIn, takeBackThere } from './approval.ts'
import { answerQuestion, lookAtQuestion } from './question.ts'
import { nameWhatWaits } from './name.ts'
import type { AnswersThere } from './settings.ts'
import { CardWriter } from './values.ts'

export { asksThere, NOTHING_THERE, type AnswersThere } from './settings.ts'

/** `there`: what people may answer in this chat program of the area. */
export function asksIn(runtime: () => Runtime, there: (areaId: string, channel: string) => AnswersThere): Asks {
  const writerFor = async ({ areaId, personId, language }: AskedHere): Promise<CardWriter> => {
    const { store, clock } = runtime()
    const now = clock.now()
    const area = (await store.inArea(areaId, (tx) => getArea(tx), 'inbox.area'))!
    const roles = await store.asAdministrator((tx) => rolesInAreas(tx, personId, now), 'inbox.areas')
    return new CardWriter(language, area.timeZone, now, isForTests(area), roles.some((one) => one.area !== areaId) ? area.name : null)
  }
  /** The case of which a card may say something in this chat program. Null: its class does not go there, so the card only names what waits. */
  const caseThere = ({ areaId, channel, personId, about, id }: AskedHere): Promise<string | null> =>
    runtime().store.inArea(areaId, async (tx) => {
      const asked = about === 'approval' ? await getApproval(tx, id) : await getQuestion(tx, { id })
      const found = asked && (await classOfRun(tx, asked.runId))
      const roles = (await getPersonInArea(tx, personId))?.roles ?? []
      return found && (await runtime().classes.mayStandIn(tx, found.caseId, channel, roles)) ? found.caseId : null
    }, 'inbox.class')
  return {
    async look(asked, { looksAgain }) {
      const [writer, allowed, caseId] = [await writerFor(asked), there(asked.areaId, asked.channel), await caseThere(asked)]
      if (asked.onlyName || caseId === null) return nameWhatWaits(runtime(), asked, writer)
      const now = await (asked.about === 'approval' ? lookAtApproval(runtime(), asked, writer, allowed, looksAgain) : lookAtQuestion(runtime(), asked, writer, allowed))
      return now.kind === 'none' ? now : { ...now, caseId }
    },
    async answer(asked, { answer, fields, saw, came }) {
      if (asked.onlyName || (await caseThere(asked)) === null) return { kind: 'late' }
      if (asked.about === 'question') return answer !== 'answer' ? { kind: 'late' } : answerQuestion(runtime(), asked, await writerFor(asked), { fields, saw })
      if (answer === 'back') return takeBackThere(runtime(), asked)
      return answer === 'answer' ? { kind: 'late' } : answerApproval(runtime(), asked, { answer, reason: reasonIn(fields), saw, came })
    },
  }
}
