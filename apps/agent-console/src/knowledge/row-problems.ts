/** Why a row of a table of questions did not come. A file of its own, because whoever takes in a saved base needs no other sentence about questions and measurements. */
import type { TextKey } from '../i18n/index.ts'
import type { BroughtTable } from './testing.ts'

export const ROW_PROBLEMS: Record<BroughtTable['problems'][number]['why'], TextKey> = {
  broken: 'bases.known.bring.broken', not_right_or_wrong: 'bases.known.bring.notRightOrWrong', no_question: 'bases.known.bring.noQuestion', too_long: 'bases.known.bring.tooLong', no_words: 'bases.known.bring.noQuestion', no_document: 'bases.known.bring.noDocument', no_text: 'bases.known.bring.noText', too_many: 'bases.known.bring.tooMany',
}
