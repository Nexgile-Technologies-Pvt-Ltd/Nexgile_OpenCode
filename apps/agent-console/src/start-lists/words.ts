/** What the pages say about a list of starts and its lines (docs/agents/start-lists.md). */
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { tagOf } from '../runs/lengths.ts'
import { visible } from '../ui/outside.ts'

export type StartList = Answer<'start_lists.get'>['list']
export type LineOfList = Answer<'start_lists.lines'>['lines'][number]
export type LineState = LineOfList['state']
export type Why = NonNullable<StartList['why']>

/** Of a link that stands alone. */
export const WAY = 'inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11'
/** First what somebody has to look at. */
export const STATES = ['waits', 'failed', 'refused', 'working', 'not_begun', 'done', 'canceled', 'left_out'] as const satisfies readonly LineState[]
export const isState = (state: string | null): state is LineState => (STATES as readonly (string | null)[]).includes(state)

/** Nothing more comes of so many lines by itself, and nobody has to do anything about a run of theirs. */
export const throughOf = ({ counts }: Pick<StartList, 'counts'>): number => counts.done + counts.failed + counts.refused + counts.canceled + counts.left_out
/** So many lines this person may see. */
export const seenOf = ({ lines, hidden }: Pick<StartList, 'lines' | 'hidden'>): number => lines - hidden
export const nameIn = ({ t }: Pick<Texts, 't'>, { name }: { name: string | null }): string => (name === null ? t('shell.somebody') : visible(name))
export const numberIn = ({ language }: Pick<Texts, 'language'>, of: number): string => of.toLocaleString(tagOf(language))
/** `212 of 300 lines are through`. */
export const progressText = (texts: Texts, list: StartList): string => texts.t('lists.progress', { count: seenOf(list), through: numberIn(texts, throughOf(list)), all: numberIn(texts, seenOf(list)) })
