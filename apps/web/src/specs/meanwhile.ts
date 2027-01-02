/**
 * Two people write in the same field (#2523): what a form says when somebody else was faster. `specsProblem` says it for every form with the words
 * that stand there now; a form that shows them one by one (`BothChanged`) says `CHANGED_MEANWHILE` above them.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { written } from '@nexgile/agent-spec/signs'
import { writtenMeanwhile } from '../shell/opened'
import type { SpecsProblem } from './specs-errors'

/** More of it than that is no sentence any more. */
const WORDS_SHOWN = 200

/** What stands there now, and that the next save puts this person's words in its place. Null: the refusal is about something else. */
export function changedTo(error: unknown, field: string, wordsOf: (now: unknown) => string = String): SpecsProblem | null {
  const now = writtenMeanwhile(error)
  if (now === null || !(field in now)) return null
  const there = now[field] ?? ''
  if (there === '') return { key: 'specs.meanwhile.takenBack' }
  return says(wordsOf(there))
}
const says = (words: string) => ({ key: 'specs.meanwhile.changedTo', values: { now: written(words.length > WORDS_SHOWN ? `${startOf(words, WORDS_SHOWN)}…` : words) }, stale: true }) as const

/** The fields whose words a person wrote. Of the others a form says by itself what they are now. */
const WRITTEN = ['title', 'name', 'word', 'nameRule', 'description', 'note', 'how', 'answer'] as const
function wordsIn(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null
  if (Array.isArray(value)) return value.flatMap((one) => wordsIn(one) ?? []).join(', ') || null
  if (typeof value !== 'object' || value === null) return null
  return WRITTEN.flatMap((field) => wordsIn((value as Record<string, unknown>)[field]) ?? []).join(' · ') || null
}
/** The sentence about the refusal, with what somebody else wrote in whichever field it was. `wordsOf`: what stands there now, where only the form knows how to say it. Null: it is about something else. */
export function saidMeanwhile(error: unknown, wordsOf: (now: Record<string, unknown>) => string | null = wordsIn): { key: string; values?: Record<string, string>; /** What the page shows is old: it reads again. */ stale: true } | null {
  const now = writtenMeanwhile(error)
  if (now === null) return null
  const words = wordsOf(now)
  if (words) return says(words)
  const isEmpty = Object.keys(now).length > 0 && Object.values(now).every((value) => value === null || (typeof value === 'string' && value.trim() === ''))
  return { key: isEmpty ? 'specs.meanwhile.takenBack' : 'specs.meanwhile.changed', stale: true }
}
