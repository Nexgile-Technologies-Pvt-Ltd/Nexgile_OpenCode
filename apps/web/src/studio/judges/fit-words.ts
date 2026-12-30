/** Which judges fit the agents of a project (EVA-2), in sentences: the platform gives the reason as a word, and what it is about out of the package. */
import type { TFunction } from 'i18next'
import type { ProposalReason } from '@nexgile/agent-spec/judges'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioJudgeProposal } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { dollars } from '../runtimes/runtime-words'

const WHY: Readonly<Record<ProposalReason, string>> = {
  has_tools: 'studio.judges.fit.why.hasTools', changes: 'studio.judges.fit.why.changes', searches_one: 'studio.judges.fit.why.searchesOne', searches_many: 'studio.judges.fit.why.searchesMany',
  answers_from_documents: 'studio.judges.fit.why.answersFromDocuments', has_to_name_sources: 'studio.judges.fit.why.hasToNameSources', sees_people: 'studio.judges.fit.why.seesPeople',
  knows_who_writes: 'studio.judges.fit.why.knowsWhoWrites', outside_and_acts: 'studio.judges.fit.why.outsideAndActs', outside_and_decides: 'studio.judges.fit.why.outsideAndDecides',
  outside_and_writes: 'studio.judges.fit.why.outsideAndWrites', open_to_outsiders: 'studio.judges.fit.why.openToOutsiders', people_talk: 'studio.judges.fit.why.peopleTalk', can_call_person: 'studio.judges.fit.why.canCallPerson',
  has_instructions: 'studio.judges.fit.why.hasInstructions', gets_questions: 'studio.judges.fit.why.getsQuestions', writes_whole_texts: 'studio.judges.fit.why.writesWholeTexts',
  writes_to_people: 'studio.judges.fit.why.writesToPeople', many_tools_free: 'studio.judges.fit.why.manyToolsFree',
  closer_ones: 'studio.judges.fit.why.closerOnes', only_reads: 'studio.judges.fit.why.onlyReads', one_tool_free: 'studio.judges.fit.why.oneToolFree', after_used: 'studio.judges.fit.why.afterUsed',
  read_something: 'studio.judges.fit.why.readSomething', no_people_known: 'studio.judges.fit.why.noPeopleKnown', only_insiders: 'studio.judges.fit.why.onlyInsiders', long_talks: 'studio.judges.fit.why.longTalks',
  acts_on_words: 'studio.judges.fit.why.actsOnWords', acts_alone: 'studio.judges.fit.why.actsAlone', has_known: 'studio.judges.fit.why.hasKnown', fails_on_purpose: 'studio.judges.fit.why.failsOnPurpose',
  needs_your_number: 'studio.judges.fit.why.needsYourNumber', own_data: 'studio.judges.fit.why.ownData', not_named_tools: 'studio.judges.fit.why.notNamedTools',
  no_tools: 'studio.judges.fit.why.noTools', one_tool: 'studio.judges.fit.why.oneTool', no_search: 'studio.judges.fit.why.noSearch', no_talk: 'studio.judges.fit.why.noTalk', no_person: 'studio.judges.fit.why.noPerson',
  no_text: 'studio.judges.fit.why.noText', nothing_from_outside: 'studio.judges.fit.why.nothingFromOutside', no_known: 'studio.judges.fit.why.noKnown', shape_is_checked: 'studio.judges.fit.why.shapeIsChecked',
  acts_on_nothing: 'studio.judges.fit.why.actsOnNothing',
}

/** Null: a newer platform has a reason that this page does not know. */
export function whyWords(t: TFunction, { why, what, count }: Pick<StudioJudgeProposal, 'why' | 'what' | 'count'>): string | null {
  const key = Object.hasOwn(WHY, why) ? WHY[why as ProposalReason] : null
  return key && t(key, { count, number: formatNumber(count), what: what === null ? '' : written(what) })
}

/** What 100 runs cost with it. */
export function hundredWords(t: TFunction, cost: StudioJudgeProposal['cost']): string {
  if (cost === null) return t('studio.judges.fit.costUnknown')
  if (Number(cost.usd) === 0) return t('studio.judges.fit.costNothing')
  return cost.isAbout ? t('studio.judges.fit.costAbout', { cost: dollars(cost.usd) }) : dollars(cost.usd)
}

/** The same for several: "about $0.78 for 100 runs", and how many of them nobody has measured. */
export function togetherWords(t: TFunction, these: ReadonlyArray<Pick<StudioJudgeProposal, 'cost'>>): string {
  const known = these.flatMap(({ cost }) => (cost === null ? [] : [cost]))
  const sum = known.reduce((all, { usd }) => all + Number(usd), 0)
  const left = these.length - known.length
  if (known.length === 0) return t('studio.judges.fit.togetherUnknown')
  if (sum === 0 && left === 0) return t('studio.judges.fit.togetherNothing')
  const cost = sum === 0 ? t('studio.judges.fit.costNothing') : known.some(({ isAbout }) => isAbout) ? t('studio.judges.fit.costAbout', { cost: dollars(sum) }) : dollars(sum)
  return left === 0 ? t('studio.judges.fit.together', { cost }) : t('studio.judges.fit.togetherSome', { count: left, number: formatNumber(left), cost })
}
