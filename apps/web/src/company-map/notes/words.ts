/** What the pages say of a note on a database and of a term of Specs beside the company map (CMP-6, docs/cloud/company-map-notes.md). Its words are those of docs/cloud/company-map-words.md. */
import type { TFunction } from 'i18next'
import type { COMPANY_NOTE_ROUTES, CompanyNote, CompanyNoteChoice, PlatformClient } from '@nexgile/platform-client'
import { dataProblem, type DataProblem, type Tone } from '../../cloud/data/words'
import { codeOf, reasonOf, statusOf } from '../../shell/errors'

export type NotesClient = Pick<PlatformClient<typeof COMPANY_NOTE_ROUTES>, 'call'>

/** The word, or the table, that it is about. */
export const aboutWords = ({ about }: Pick<CompanyNote, 'about'>): string => ('word' in about ? about.word : about.table)

/** Where it stands and who wrote it: `Note on the database sales, Mia Member`. */
export function whereWords(t: TFunction, { from, place, writer }: Pick<CompanyNote, 'from' | 'place' | 'writer'>): string {
  const name = writer === null || writer.name === '' ? t('companyMap.notes.somebody') : writer.name
  return from === 'note' ? t('companyMap.notes.from.note', { place: place?.name ?? '', name }) : place === null ? t('companyMap.notes.from.termOfAll', { name }) : t('companyMap.notes.from.term', { place: place.name, name })
}

export interface Chip { text: string; tone: Tone }
/** In a few words, what became of it. Of a contradiction its own words say the most: "Says 12 months". */
export function stateWords(t: TFunction, { state, differsBy, isCompared }: Pick<CompanyNote, 'state' | 'differsBy' | 'isCompared'>): Chip {
  if (state === 'differs') return { text: differsBy ? t('companyMap.notes.state.says', { words: differsBy }) : t(isCompared ? 'companyMap.notes.state.differs' : 'companyMap.notes.state.notCompared'), tone: isCompared ? 'bad' : 'warn' }
  return { text: t(`companyMap.notes.state.${state}`), tone: state === 'taken_over' ? 'good' : state === 'proposed' ? 'warn' : 'quiet' }
}

/** What each answer to "Which one is right?" does, where the note stands. */
export function choiceWords(t: TFunction, choice: CompanyNoteChoice, { from, place, writer }: Pick<CompanyNote, 'from' | 'place' | 'writer'>): { label: string; means: string } {
  const name = writer === null || writer.name === '' ? null : writer.name
  if (choice === 'entry') return { label: t('companyMap.notes.choice.entry'), means: t(from === 'note' ? 'companyMap.notes.choice.entryOverNote' : 'companyMap.notes.choice.entryOverTerm') }
  if (choice === 'this') return { label: t(from === 'note' ? 'companyMap.notes.choice.note' : 'companyMap.notes.choice.term'), means: name === null ? t('companyMap.notes.choice.draft') : t('companyMap.notes.choice.draftOf', { name }) }
  return { label: t('companyMap.notes.choice.both'), means: from === 'note' ? t('companyMap.notes.choice.bothNote', { place: place?.name ?? '' }) : place === null ? t('companyMap.notes.choice.bothTermOfAll') : t('companyMap.notes.choice.bothTerm', { place: place.name }) }
}

const CONFLICTS: Readonly<Record<string, DataProblem>> = {
  version_conflict: { key: 'companyMap.notes.refused.changed', isOld: true },
  out: { key: 'companyMap.notes.refused.out', isOld: true },
  asked: { key: 'companyMap.notes.refused.asked', isOld: true },
  gone: { key: 'companyMap.notes.refused.writerGone', isOld: true },
}
/** Why a decision or a question did not go through. What goes for every page (no line, too many requests) has the words of the databases. */
export function noteProblem(error: unknown): DataProblem {
  const [code, status, reason] = [codeOf(error), statusOf(error), reasonOf(error)]
  if (code === 'conflict' && reason && Object.hasOwn(CONFLICTS, reason)) return CONFLICTS[reason]!
  if (code === 'forbidden' || (status === 403 && code !== 'feature_disabled')) return { key: 'companyMap.notes.refused.notAllowed', notAllowed: true, isOld: true }
  if (code === 'not_found' || status === 404) return { key: 'companyMap.notes.refused.notThere', gone: true, isOld: true }
  return dataProblem(error)
}
