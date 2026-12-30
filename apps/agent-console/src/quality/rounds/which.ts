/** Which runs a round is about, in the words that the list of the runs has for its filter. */
import type { Texts } from '../../i18n/index.ts'
import { type Filter, filterOf } from '../../runs/filter.ts'
import { type Choices, filterWords } from '../../runs/find-words.ts'
import { tagOf } from '../../runs/lengths.ts'
import { caseInWords } from '../../runs/name.ts'
import { momentIn } from '../../ui/time.ts'
import type { Round } from './words.ts'

/** The filter of a round, as the list of the runs has it. Null: runs were named, or words were searched for that nobody keeps. */
export const filterOfRound = ({ chosen }: Pick<Round, 'chosen'>): Filter | null => (chosen.filter === null ? null : filterOf(new URLSearchParams(chosen.filter)))

/** `Out of the filter “Last 7 days · Failed”: 310 runs, 200 of them by lot.` */
export function whichWords(texts: Texts, { filter, searched, found, able, runs }: { filter: Filter | null; searched: boolean; found: number; able: number; runs: number }, choices: Choices | undefined, timeZone: string): string {
  const { t } = texts
  const byLot = able > runs
  if (filter === null) return t('rounds.which.named', { count: found })
  const what = [filterWords(texts, { ...filter, search: undefined } as Filter, choices, timeZone), ...(filter.search ? [t('runs.quoted', { text: filter.search })] : searched ? [t('rounds.which.searched')] : [])].join(' · ')
  return t(byLot ? 'rounds.which.lot' : 'rounds.which.filter', { filter: what, count: found, runs: runs.toLocaleString(tagOf(texts.language)) })
}

/** What a run is called where only its name stands. Conversations that nobody has given a name are told apart by their time. */
export const workInWords = ({ t, language }: Texts, run: { subject: string | null; caseKey: string; endedAt: string }, isAnswer: boolean, zone: string | undefined): string =>
  isAnswer && run.subject === null ? t('rounds.talk', { at: momentIn(language, Date.parse(run.endedAt), zone) }) : caseInWords(t, run, isAnswer)
