/** Why a question over several sources got no answer. Most reasons are those of any call; a run itself never ends with these, so the list of the runs does not load their words. */
import type { TextKey } from '../i18n/index.ts'
import type { Words } from './words.ts'

const OF_A_QUESTION: Readonly<Record<string, TextKey>> = {
  bad_query: 'runs.story.why.bad_query', canceled: 'runs.story.why.canceled', no_partner: 'runs.story.why.no_partner', no_room: 'runs.story.why.no_room', several_sources: 'runs.story.why.several_sources', too_expensive: 'runs.story.why.too_expensive',
}
export const whyNoAnswer = (words: Words, code: string): string => (Object.hasOwn(OF_A_QUESTION, code) ? words.t(OF_A_QUESTION[code]!) : words.problem({ code, message: '' }))
