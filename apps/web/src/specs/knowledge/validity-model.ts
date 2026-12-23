/** TRC-4: the words for the days a knowledge file, or one quoted passage, holds from and until, without React. */
import type { KnowledgeFileValidity, KnowledgeValidityMark } from '@nexgile/platform-client'
import { formatDate } from '../../format'

/** The kill switch: while off, no day is shown and nobody can say one. */
export const KNOWLEDGE_VALIDITY_FLAG = 'specs.knowledge_validity'

export interface Days {
  from: string | null
  to: string | null
}

/** A calendar day in the person's language. It is the same day everywhere: no time zone moves it. */
export const dayWords = (day: string): string => formatDate(`${day}T00:00:00Z`, { timeZone: 'UTC' })

export interface Words {
  key: string
  values: Record<string, string>
}

const KEYS = {
  period: { from: 'specs.knowledge.validity.period.from', until: 'specs.knowledge.validity.period.until', both: 'specs.knowledge.validity.period.both' },
  badge: { from: 'specs.knowledge.validity.badge.from', until: 'specs.knowledge.validity.badge.until', both: 'specs.knowledge.validity.badge.both' },
} as const

/** "from 1 Jul 2027", "until 30 Jun 2027" or both; null for days that name nothing. */
export function periodWords({ from, to }: Days, group: keyof typeof KEYS = 'period'): Words | null {
  if (from === null && to === null) return null
  const values = { ...(from === null ? {} : { from: dayWords(from) }), ...(to === null ? {} : { to: dayWords(to) }) }
  return { key: KEYS[group][from === null ? 'until' : to === null ? 'from' : 'both'], values }
}

/** What the badge says: that it is over, from when on it holds, or the period it is in. Null for a file without days. */
export function badgeWords(mark: KnowledgeValidityMark): Words | null {
  if (mark.holds === 'ended' && mark.to !== null) return { key: 'specs.knowledge.validity.badge.ended', values: { to: dayWords(mark.to) } }
  return periodWords(mark, 'badge')
}

/** Who says the days of a file; null while nobody does. */
export function saidWords(v: KnowledgeFileValidity, someone: string): Words | null {
  if (v.by === 'source') return { key: 'specs.knowledge.validity.bySource', values: {} }
  if (v.by !== 'person') return null
  return { key: v.from === null && v.to === null ? 'specs.knowledge.validity.noneByPerson' : 'specs.knowledge.validity.byPerson', values: { name: v.personName ?? someone, date: v.at === null ? '' : formatDate(v.at) } }
}

/** The end is before the start: the form says so, and the server refuses it. */
export const isBackwards = ({ from, to }: Days): boolean => from !== null && to !== null && to < from
