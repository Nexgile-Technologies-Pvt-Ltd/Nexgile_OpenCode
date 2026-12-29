/** Questions with a known answer and their measurements in words (KBS-5). They stand beside `testing.ts`, because whoever only searches needs none of these texts. */
import type { TextKey } from '../i18n/index.ts'
import { type BroughtTable, type Drafting, type MeasuredQuestion, wordIn } from './testing.ts'

/** Why a question does not count in a measurement. */
export const WHY_NOT: Record<NonNullable<NonNullable<MeasuredQuestion['ways'][number]>['why']>, TextKey> = { gone: 'bases.measured.why.gone', text_gone: 'bases.measured.why.textGone', not_marked: 'bases.measured.why.notMarked' }

/** Why a model wrote fewer questions than somebody wanted. */
const DRAFTING_ENDS: Readonly<Record<string, TextKey>> = { no_text: 'bases.known.drafting.noText', stopped: 'bases.known.drafting.stopped', no_model: 'bases.known.drafting.noModel', no_price: 'bases.known.drafting.noModel', no_money: 'bases.known.drafting.noMoney', kept: 'bases.known.drafting.kept', away: 'bases.known.drafting.away' }
export const draftingEnd = ({ why }: Pick<Drafting, 'why'>): TextKey | null => wordIn(DRAFTING_ENDS, why, 'bases.known.drafting.away')

export const ROW_PROBLEMS: Record<BroughtTable['problems'][number]['why'], TextKey> = {
  broken: 'bases.known.bring.broken', not_right_or_wrong: 'bases.known.bring.notRightOrWrong', no_question: 'bases.known.bring.noQuestion', too_long: 'bases.known.bring.tooLong', no_words: 'bases.known.bring.noQuestion', no_document: 'bases.known.bring.noDocument', no_text: 'bases.known.bring.noText', too_many: 'bases.known.bring.tooMany',
}
