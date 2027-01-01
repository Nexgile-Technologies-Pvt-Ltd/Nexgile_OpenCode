/** What an agent and the record hear of a search that went by the settings of a knowledge base (KBS-4): what was held back, and what did not work. Pure. */
import type { NotDrafted } from '../knowledge-bases/drafts.ts'
import type { NotSorted, SearchAnswer } from '../search/index.ts'

export const WHY_NO_MODEL: Record<NotSorted, string> = {
  no_model: 'no model is set up for that',
  away: 'the model that does it did not answer',
  stopped: 'somebody has stopped the model that does it',
  late: 'the model that does it did not answer in time',
  kept: 'the rules of this area keep the question or the texts from the model that does it',
}
/** `for_decision` is no trouble: nobody wants a draft there. */
const NOT_DRAFTED: Record<Exclude<NotDrafted, 'for_decision'>, string> = {
  no_model: 'no model is set up for that',
  no_price: 'the settings name no price for the model that writes it',
  no_money: 'the money of this knowledge base for drafts is used up for today',
  away: 'the model that writes it did not answer',
  late: 'the model that writes it did not answer in time',
  kept: 'the rules of this area keep the question from the model that writes it',
}

type Went = Pick<SearchAnswer, 'parts' | 'under' | 'underCount' | 'alike' | 'notSorted'>

/** Everything that was found fits less than the lowest score. */
export const isAllUnder = (answer: Went | null): boolean => answer !== null && answer.parts.length === 0 && answer.underCount > 0
/** `least`: null where several have a lowest score each. */
export const nothingFits = (system: string, least: number | null): string =>
  `Nothing in ${system} fits this question well enough: what comes nearest lies under ${least === null ? 'the lowest score there' : `its lowest score of ${least}`}, so you do not get it. Ask once more in a whole sentence and in other words. When that finds nothing either, say that you do not know.`

export const inFirstOrder = (notSorted: NotSorted | null): string[] => (notSorted === null ? [] : [`The parts stand in their first order, because they were not read again: ${WHY_NO_MODEL[notSorted]}.`])

export function howItWent(answer: Went, { least, notDrafted }: { least: number; notDrafted: NotDrafted | null }): string[] {
  const { underCount, alike, notSorted } = answer
  const [isOne, wasAlike] = [underCount === 1, alike.length === 1]
  return [
    ...(underCount > 0 && !isAllUnder(answer) ? [`${isOne ? 'One more part lies' : `${underCount} more parts lie`} under the lowest score of ${least}, so you do not get ${isOne ? 'it' : 'them'}.`] : []),
    ...(alike.length > 0 ? [`${wasAlike ? 'One part made' : `${alike.length} parts made`} room for others because a better one says nearly the same.`] : []),
    ...inFirstOrder(notSorted),
    ...(notDrafted !== null && notDrafted !== 'for_decision' ? [`The question was searched without a drafted answer: ${NOT_DRAFTED[notDrafted]}.`] : []),
  ]
}
