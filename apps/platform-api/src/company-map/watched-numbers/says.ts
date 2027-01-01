/** USE-6 (#2470): what a watched number that is not as it should be says in a channel, and its rule in one line. English, like the rest of what Nexgile writes into other systems. */
import { plain } from '@nexgile/agent-runtime/chat'
import type { NumberWatchIs } from '@nexgile/platform-client'
import { said } from '../../data-connections/answer-says.ts'
import type { WatchRow } from './store.ts'

const IS: Readonly<Record<NumberWatchIs, readonly [now: string, still: string]>> = {
  under: ['is under its limit', 'is still under its limit'],
  over: ['is over its limit', 'is still over its limit'],
  changes: ['has changed a lot since the last look', 'has changed a lot again since the last look'],
  no_value: ['has no value', 'still has no value'],
}
/** A channel is nobody in particular, so neither the value nor the limit is there. */
export const channelHears = (title: string, is: NumberWatchIs, by: string, isStill: boolean): string =>
  [`**${said(title)}** ${plain(`${IS[is][isStill ? 1 : 0]}.`)}`, plain(`${by ? `${by.replace(/\s+/g, ' ').trim()} watches this number.` : 'Somebody watches this number.'} Its value is for those who may ask for it.`)].join('\n\n')

/** In one line, beside the name of the number. */
export const ruleInWords = ({ is, limit }: Pick<WatchRow, 'is' | 'limit'>): string => (is === 'no_value' ? 'no value' : is === 'changes' ? `changes by more than ${limit} %` : `${is} ${limit}`)
