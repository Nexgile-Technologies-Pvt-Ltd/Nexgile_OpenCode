/** The web in the catalogue of ready connections (CNX-10): it is no system with actions, so it has a card of its own, which leads to its form or to its settings. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import type { Answer } from '../api/client.ts'
import type { Card } from './catalogue.ts'
import type { SystemState } from './state.ts'

type Listed = Answer<'connections.list'>['connections'][number]
export type WebState = Exclude<SystemState, 'people' | 'waits'> | 'no_key'
/** Of several, the one that somebody has to know about first. */
const IN_ORDER = ['bad', 'no_key', 'ready', 'untested', 'paused'] as const

export const websIn = (all: readonly Listed[]): Listed[] => all.filter(({ kind }) => kind === 'web')

export function webState(webs: readonly Listed[]): WebState {
  const states = new Set(webs.map(({ pausedAt, secret, lastTest }): (typeof IN_ORDER)[number] =>
    pausedAt !== null ? 'paused' : secret?.source === 'stored' && secret.kept === null ? 'no_key' : !lastTest ? 'untested' : lastTest.ok ? 'ready' : 'bad'))
  return IN_ORDER.find((one) => states.has(one)) ?? 'off'
}

const wordsOf = (text: string): string[] => lookedFor(text).split(/[\s,.]+/).filter(Boolean)
/** Whether it is what somebody looks for: each word begins one of its own. `own`: its name and what people call its tasks. */
export function isWebFound(text: string, own: string): boolean {
  const known = wordsOf(own)
  return wordsOf(text).every((word) => known.some((one) => one.startsWith(word)))
}

/** Where its card stands among the others: with those that the area uses, or with the rest, by its name. For somebody who looks for something, it comes behind them. */
export function placeOfWeb(cards: readonly Card[], { name, isUsed, inUse, isSearch }: { name: string; isUsed: boolean; inUse: ReadonlySet<string>; isSearch: boolean }): number {
  const at = isSearch ? -1 : cards.findIndex(({ app }) => (inUse.has(app.id) === isUsed ? app.name.localeCompare(name, 'en') > 0 : isUsed))
  return at < 0 ? cards.length : at
}
