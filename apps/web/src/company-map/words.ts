/**
 * Where the company map says something else than the business map of a project, though the same part shows it (CMP-4): a sentence of Studio that
 * speaks about the project, its files or its agents, and what only the company map knows.
 */
import type { OtherWords } from '../studio/ontology/map-text'
import { roleWord } from './graph/words'

export const COMPANY_WORDS: OtherWords = {
  'studio.changes.value.role': ({ name }) => roleWord(String(name)),
  'studio.changes.word.source.person': ({ name }) => String(name),
  'studio.map.kind.object': 'companyMap.kind.object',
  'studio.map.kind.number': 'companyMap.kind.number',
  'studio.map.kind.example': 'companyMap.kind.example',
  'studio.map.state.draft': 'companyMap.state.toDecide',
  'studio.map.state.tested': 'companyMap.state.toDecide',
  'studio.map.empty.map': 'companyMap.find.nothingYet',
  'studio.map.alone.access': 'companyMap.alone.access',
  'studio.map.decide.inUse': 'companyMap.decide.inUse',
  'studio.map.decide.inUseBack': 'companyMap.decide.inUseBack',
  'studio.map.give.roleHint': 'companyMap.give.roleHint',
  'studio.map.did.write': 'companyMap.did.write',
  'studio.map.did.area': 'companyMap.did.area',
  'studio.map.did.take_out': 'companyMap.did.take_out',
  'studio.map.done.area': 'companyMap.done.area',
  'studio.map.done.take_out': 'companyMap.done.take_out',
  'studio.map.history.write': 'companyMap.history.write',
  'studio.map.history.area': 'companyMap.history.area',
  'studio.map.history.back': 'companyMap.history.back',
  'studio.map.history.take_out': 'companyMap.history.take_out',
  'studio.map.history.outdated': 'companyMap.history.outdated',
  'studio.map.part.uses': 'companyMap.part.uses',
  'studio.map.refused.no_right': 'companyMap.refused.no_right',
  'studio.map.refused.more': 'companyMap.refused.more',
  'studio.map.refused.more_people': 'companyMap.refused.more_people',
  'studio.map.refused.full': 'companyMap.refused.full',
  'studio.map.refused.you_wrote': 'companyMap.refused.you_wrote',
  'studio.map.refused.taken': 'companyMap.refused.taken',
  'studio.map.refused.taken_out': 'companyMap.refused.taken_out',
  'studio.map.refused.not_taken_out': 'companyMap.refused.not_taken_out',
  'studio.map.refused.nothing_to_reject': 'companyMap.refused.nothing_to_reject',
  'studio.map.refused.same_text': 'companyMap.refused.same_text',
  'studio.map.refused.no_such_owner': 'companyMap.refused.no_such_owner',
  'studio.map.questions.everything': 'companyMap.questions.everything',
  'studio.map.questions.condition.textHint': 'companyMap.questions.condition.textHint',
  'studio.map.questions.form.formulaHint': 'companyMap.questions.form.formulaHint',
  'studio.map.questions.form.knownHint': 'companyMap.questions.form.knownHint',
  'studio.map.questions.column.may': 'companyMap.questions.column.may',
  'studio.map.together.about': 'companyMap.together.about',
}
