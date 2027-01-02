/** What the pages say about a recheck and about the runs in it (docs/agents/rechecks.md). */
import type { Answer, ApiError } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { tagOf } from '../runs/lengths.ts'
import { visible } from '../ui/outside.ts'

export type Found = Answer<'rechecks.look'>
export type RecheckPageOf = Answer<'rechecks.get'>
export type Recheck = RecheckPageOf['recheck']
export type RunInRecheck = Answer<'rechecks.runs'>['runs'][number]
export type RunState = RunInRecheck['state']
export type Outcome = Exclude<RunState, 'open' | 'working'>

/** Of a link that stands alone. */
export const WAY = 'inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11'

/** What can come of a case, as the buttons stand beside each other. */
export const OUTCOMES = ['fine', 'repaired', 'stays'] as const satisfies readonly Outcome[]
export const STATES = ['open', 'working', ...OUTCOMES] as const satisfies readonly RunState[]
/** So many runs somebody can say it of at once: an answer comes before anybody thinks that it got lost. A test holds it and the Runtime together (`MOST_DECIDED`). */
export const MOST_TOGETHER = 100
export const LONGEST_NOTE = 2_000

export const isOutcome = (state: string | null): state is Outcome => (OUTCOMES as readonly (string | null)[]).includes(state)
export const isState = (state: string | null): state is RunState => (STATES as readonly (string | null)[]).includes(state)
/** Somebody has said of so many what came of them. */
export const doneOf = ({ counts }: Pick<Recheck, 'counts'>): number => OUTCOMES.reduce((sum, one) => sum + counts[one], 0)
/** Of so many nobody has said anything yet, also of those that go on. */
export const leftOf = ({ counts }: Pick<Recheck, 'counts'>): number => counts.open + counts.working
/** So many this person may see. */
export const seenOf = ({ runs, hidden }: Pick<Recheck, 'runs' | 'hidden'>): number => runs - hidden

export const nameIn = ({ t }: Pick<Texts, 't'>, { name }: { name: string | null }): string => (name === null ? t('shell.somebody') : visible(name))
/** `212 of 312 looked at`. */
export const progressText = ({ t, language }: Texts, recheck: Recheck): string => t('rechecks.progress', { count: seenOf(recheck), done: doneOf(recheck).toLocaleString(tagOf(language)), all: seenOf(recheck).toLocaleString(tagOf(language)) })

/** Why the Runtime did not do it, in words of these pages. */
const REFUSED: Readonly<Record<string, TextKey>> = {
  nothing: 'rechecks.error.nothing', too_many: 'rechecks.error.too_many', over: 'rechecks.error.over', changed_meanwhile: 'rechecks.error.changed', left: 'rechecks.error.left', no_filter: 'rechecks.error.no_filter',
}
export const refusedKey = ({ reason }: Pick<ApiError, 'reason'>): TextKey | null => (reason !== null && Object.hasOwn(REFUSED, reason) ? REFUSED[reason]! : null)
