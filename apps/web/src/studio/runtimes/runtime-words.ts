/** What a connected Runtime said about itself, in words (STU-12). It sends kinds and ids only, so the words are made here. */
import type { TFunction } from 'i18next'
import type { StudioRuntime, StudioRuntimeState } from '@nexgile/platform-client'
import { activeLanguage, formatDateTime, formatRelative, numberFormat } from '../../format'

export const STATES: Readonly<Record<StudioRuntimeState, string>> = {
  waiting: 'studio.runtimes.state.waiting',
  connected: 'studio.runtimes.state.connected',
  silent: 'studio.runtimes.state.silent',
  taken_back: 'studio.runtimes.state.takenBack',
}

/** What the state means now, and what to do. */
export function stateLine(t: TFunction, { state, codeExpiresAt, lastSeenAt, pairedAt, takenBackAt }: StudioRuntime, now: number): string {
  switch (state) {
    case 'waiting': return codeExpiresAt ? t('studio.runtimes.line.codeUntil', { time: formatDateTime(codeExpiresAt) }) : t('studio.runtimes.line.codeOver')
    case 'connected': return t('studio.runtimes.line.lastContact', { when: formatRelative(lastSeenAt ?? pairedAt!, now) })
    case 'silent': return lastSeenAt ? t('studio.runtimes.line.silentSince', { time: formatDateTime(lastSeenAt) }) : t('studio.runtimes.line.neverHeard')
    case 'taken_back': return t('studio.runtimes.line.takenBack', { time: formatDateTime(takenBackAt!) })
  }
}

/** "The clock of its server is 10 minutes behind." Null as long as it is right. */
export function clockLine(t: TFunction, behindMs: number | null): string | null {
  if (behindMs === null) return null
  const count = Math.max(1, Math.round(Math.abs(behindMs) / 60_000))
  return behindMs > 0 ? t('studio.runtimes.clock.behind', { count }) : t('studio.runtimes.clock.ahead', { count })
}

/** The first word of a kind says what it is about. A newer Runtime may have others: they are shown as they come. */
const TROUBLES: Readonly<Record<string, string>> = {
  identity: 'studio.runtimes.trouble.identity',
  model: 'studio.runtimes.trouble.model',
  record: 'studio.runtimes.trouble.record',
  release: 'studio.runtimes.trouble.release',
  start: 'studio.runtimes.trouble.start',
  studio: 'studio.runtimes.trouble.studio',
  tools: 'studio.runtimes.trouble.tools',
}

/** What operators have to repair, with how many of each. */
export function troubleLines(t: TFunction, troubles: readonly { code: string; count: number }[]): { about: string; count: number; text: string }[] {
  const counts = new Map<string, number>()
  for (const { code, count } of troubles) {
    const word = code.split('.')[0]!
    const about = Object.hasOwn(TROUBLES, word) ? word : code
    counts.set(about, (counts.get(about) ?? 0) + count)
  }
  return [...counts].map(([about, count]) => ({ about, count, text: Object.hasOwn(TROUBLES, about) ? t(TROUBLES[about]!) : about }))
}

const TAKES: Readonly<Record<StudioRuntime['takes'][number], string>> = {
  releases: 'studio.runtimes.takes.releases', try: 'studio.runtimes.takes.try', tests: 'studio.runtimes.takes.tests',
}
export const takesWords = (t: TFunction, takes: StudioRuntime['takes']): string[] => takes.map((one) => t(TAKES[one]))

/** Dollars as models are billed. Under a dollar the parts of a cent count too. */
export function dollars(amount: string | number): string {
  const value = Number(amount)
  return numberFormat(activeLanguage(), { style: 'currency', currency: 'USD', maximumFractionDigits: value > 0 && value < 1 ? 4 : 2 }).format(value)
}
