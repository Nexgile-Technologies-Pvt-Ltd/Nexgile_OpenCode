/**
 * TRC-9: the words for text that rests on restricted sources (docs/specs/restricted-sources.md), without React. They say how many
 * people may read the files and the strictest label, never a file's name.
 */
import { HELD_TEXTS_WAITING_MAX, type HeldText, type HeldTextDecision, type RestrictedQuestion, type RestrictedSources } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { formatNumber } from '../../format'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** The kill switch of asking. While off, nothing new waits; what waits can still be decided, and documents keep their marks. */
export const RESTRICTED_FLAG = 'specs.restricted_sources'

export type Translate = (key: string, values?: Record<string, unknown>) => string

/** Who would see the text: the people the numbers are about. */
export type Audience = 'project' | 'organisation' | 'list'

const LIMITED: Record<Audience, string> = {
  project: 'specs.restricted.says.project',
  organisation: 'specs.restricted.says.organisation',
  list: 'specs.restricted.says.list',
}

/** "This text rests on a file that 5 of the 23 people of this project may read.", then the strictest label. */
export function restsOn(sources: RestrictedSources, audience: Audience, t: Translate, locale: string): string[] {
  const n = (value: number) => formatNumber(value, { locale })
  const { files: count, readers, people } = sources
  // opened to everybody since the text was written
  if (!sources.limited && sources.label === null) return [t('specs.restricted.says.open')]
  const first = !sources.limited
    ? t('specs.restricted.says.labelled', { count, n: n(count) })
    : readers === null
      ? t('specs.restricted.says.closed', { count, n: n(count) })
      // its source can say nobody who may read it, or the file is gone
      : readers === 0 ? t('specs.restricted.says.nobody', { count, n: n(count) })
      : t(LIMITED[audience], { count, n: n(count), readers: n(readers), people: n(people) })
  return sources.label === null ? [first] : [first, t('specs.restricted.says.strictest', { label: sources.label })]
}

/** The name of the strictest label; a file that only some may read has one too when nobody gave it any. */
export const labelOf = (sources: Pick<RestrictedSources, 'label'>, t: Translate): string => sources.label ?? t('specs.restricted.internal')

type Way = RestrictedQuestion['way']

/** What happens when the person goes on, the words of the button that does it, and whose people count. */
export const WAYS: Readonly<Record<Way, { then: string; go: string; audience: Audience }>> = {
  text: { then: 'specs.restricted.then.text', go: 'specs.restricted.go.text', audience: 'project' },
  share: { then: 'specs.restricted.then.share', go: 'specs.restricted.go.share', audience: 'organisation' },
  guest: { then: 'specs.restricted.then.guest', go: 'specs.restricted.go.guest', audience: 'organisation' },
  pull_request: { then: 'specs.restricted.then.repository', go: 'specs.restricted.go.repository', audience: 'organisation' },
  download: { then: 'specs.restricted.then.download', go: 'specs.restricted.go.download', audience: 'organisation' },
  shared_requirement: { then: 'specs.restricted.then.published', go: 'specs.restricted.go.publish', audience: 'organisation' },
  skill: { then: 'specs.restricted.then.published', go: 'specs.restricted.go.publish', audience: 'organisation' },
  chat: { then: 'specs.restricted.then.chat', go: 'specs.restricted.go.share', audience: 'project' },
  demands: { then: 'specs.restricted.then.demands', go: 'specs.restricted.go.demands', audience: 'list' },
}

/** Who the text is from. */
export function writtenBy(text: Pick<HeldText, 'origin' | 'by'>, t: Translate): string {
  if (text.origin === 'chat') return t('specs.restricted.by.chat')
  if (text.origin === 'job') return t('specs.restricted.by.job')
  const name = text.by ?? t('specs.restricted.by.unnamed')
  return t(text.origin === 'automation' ? 'specs.restricted.by.automation' : 'specs.restricted.by.program', { name })
}

/** What the agent wants to write, with the names of its files in place of their ids: `fileId` says nothing to a person. */
export function withFileNames(value: unknown, files: HeldText['files']): unknown {
  if (Array.isArray(value)) return value.map((item) => withFileNames(item, files))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, of]) => {
      const file = key === 'fileId' ? files.find((f) => f.id === of) : undefined
      return file ? ['file', file.name] : [key, withFileNames(of, files)]
    }),
  )
}

/** An id that stands for something with a name on the project's pages, as that name. */
export function withNames(value: unknown, names: HeldText['names']): unknown {
  if (typeof value === 'string') return names.find((n) => n.id === value.toLowerCase())?.name ?? value
  if (Array.isArray(value)) return value.map((item) => withNames(item, names))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, of]) => [key, withNames(of, names)]))
}

export const isWaiting = (text: Pick<HeldText, 'state'>): boolean => text.state === 'waiting' || text.state === 'sending'

/**
 * "Send all" is for all that the list shows, which can be more than one request takes. `error`: a request was refused; those
 * before it are decided, and `decision` has them.
 */
export async function decideInParts(ids: readonly string[], decide: (part: string[]) => Promise<HeldTextDecision>): Promise<{ decision: HeldTextDecision; error: unknown }> {
  const decision: HeldTextDecision = { texts: [], jobIds: [] }
  try {
    for (let at = 0; at < ids.length; at += HELD_TEXTS_WAITING_MAX) {
      const part = await decide(ids.slice(at, at + HELD_TEXTS_WAITING_MAX))
      decision.texts.push(...part.texts)
      decision.jobIds.push(...part.jobIds)
    }
  } catch (error) {
    return { decision, error }
  }
  return { decision, error: null }
}

export interface Outcome {
  said: string
  /** Why it could not be written; `id`: of a text that is lost with it, and does not wait any more. */
  failed: Array<{ why: string; id: string | null }>
}

/** What became of texts that the person has decided on: a sentence for all of them, and why any could not be written. */
export function outcomeOf(texts: readonly HeldText[], t: Translate, locale: string): Outcome {
  const count = (states: ReadonlyArray<HeldText['state']>) => texts.filter((text) => states.includes(text.state)).length
  const parts: Array<[number, string]> = [
    [count(['sent']), 'specs.restricted.outcome.sent'],
    [count(['left_out']), 'specs.restricted.outcome.leftOut'],
    [count(['canceled']), 'specs.restricted.outcome.canceled'],
    [count(['expired']), 'specs.restricted.outcome.expired'],
    [count(['failed']), 'specs.restricted.outcome.failed'],
    // a passing refusal: it waits as before
    [count(['waiting', 'sending']), 'specs.restricted.outcome.waits'],
  ]
  return {
    said: parts.flatMap(([n, key]) => (n > 0 ? [t(key, { count: n, n: formatNumber(n, { locale }) })] : [])).join(' '),
    failed: texts.flatMap((text) => (text.result && text.state !== 'sent' && text.result.text ? [{ why: text.result.text, id: text.state === 'failed' ? text.id : null }] : [])),
  }
}

/** Why the mark could not be taken away: another source came meanwhile, or as for any call. */
export function removalProblem(error: unknown): SpecsProblem {
  return codeOf(error) === 'stale' ? { key: 'specs.restricted.mark.stale' } : specsProblem(error)
}
