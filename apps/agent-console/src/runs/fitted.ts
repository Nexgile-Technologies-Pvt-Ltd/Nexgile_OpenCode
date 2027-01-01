/** Whether a text was something for its agent (GRD-5), in the story of a run: whether it said anything, what it is about, and what became of it. */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { inWords } from '../i18n/in-words.ts'
import type { TextKey } from '../i18n/index.ts'
import type { Fact, Words } from './words.ts'

type Event = Extract<RunEvent, { type: 'fit.checked' }>
type Topics = NonNullable<Event['topics']>

const WHY: Record<NonNullable<Event['sense']>['why'], TextKey> = { random: 'runs.fit.why.random', repeated: 'runs.fit.why.repeated', broken: 'runs.fit.why.broken', signs: 'runs.fit.why.signs', pictures: 'runs.fit.why.pictures' }
const BY: Record<NonNullable<Topics['by']>, TextKey> = { program: 'runs.fit.by.program', model: 'runs.fit.by.model', meaning: 'runs.fit.by.meaning' }

const WITHOUT: Readonly<Record<string, TextKey>> = { not_set_up: 'runs.fit.without.none', only_in_file: 'runs.fit.without.file', stopped: 'runs.fit.without.stopped' }

const percentOf = (sure: string): string => String(Math.round(Number(sure) * 100))

function topicsText({ is, names }: Topics, became: Event['became'], agent: string, words: Words): string {
  const values = { agent, topics: words.list(names) }
  if (is === 'unknown') return words.sentence(became === 'held' ? 'runs.fit.unknownHeld' : 'runs.fit.unknown', values)
  if (is === 'talk') return words.sentence('runs.fit.talk', values)
  if (is === 'all') return words.sentence('runs.fit.all', values)
  if (became === 'part') return words.sentence('runs.fit.part', values)
  return words.sentence(became === 'held' ? 'runs.fit.none' : 'runs.fit.noted', values)
}

export function fitText({ sense, topics, became }: Event, agent: string, words: Words): string {
  if (sense && !topics) return words.sentence(became === 'held' ? 'runs.fit.senseless' : 'runs.fit.senselessNoted', { agent, why: inWords(words.t, WHY, sense.why) })
  return topics ? topicsText(topics, became, agent, words) : words.sentence('runs.fit.fine', { agent })
}

export function fitFacts({ sense, topics }: Event, words: Words): Array<Fact | null> {
  const one = (label: TextKey, value: string | null): Fact | null => (value === null ? null : { label: words.t(label), values: [{ name: '', value }] })
  const sure = topics?.sure ?? sense?.sure ?? null
  return [
    // beside the topics, that it says nothing is a second finding
    sense && topics ? one('runs.fact.fitSense', inWords(words.t, WHY, sense.why)) : null,
    one('runs.fact.fitSure', sure === null ? null : words.t('runs.fit.percent', { percent: percentOf(sure) })),
    one('runs.fact.fitBy', topics?.by ? inWords(words.t, BY, topics.by) : null),
    one('runs.fact.fitWithout', topics?.without ? words.t(WITHOUT[topics.without] ?? 'runs.fit.without.away', { code: topics.without }) : null),
  ]
}
