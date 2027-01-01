/**
 * Whether an agent would work on a text that somebody tries (GRD-5, docs/agents/only-these-topics.md): the same program for texts without sense, the same
 * greetings, the same decision and the same sentences as in the step of an agent (`agent-step/fitting-step.ts`), which keeps each part of it in the record.
 * Here nothing is kept, and nobody waits for a model that is away.
 */
import type { AllowedTopic, FitBy, TriedAgent, TriedFit } from '@nexgile/agent-spec/content-rules'
import { decideFits, type Fits, TALK_FITS, topicsOf } from '../fit/decide.ts'
import type { Judged } from '../fit/question.ts'
import { whenForeign, whenSenseless } from '../fit/says.ts'
import { alwaysGoes, answersQuestion, type SaidBefore } from '../fit/talk.ts'
import type { ContentPolicy } from '../policy.ts'
import { judgeSense, senseModel } from '../sense/judge.ts'

/** Says to which topics a text belongs. `problem`: why nobody can, such as `not_here` or `model_unavailable`. */
export type SaysTopics = (topics: readonly AllowedTopic[], before: readonly SaidBefore[], text: string, signal: AbortSignal | undefined) => Promise<{ judged: Judged; by: Extract<FitBy, 'model' | 'meaning'> } | { problem: string }>

export interface FitToTry {
  /** As the person has written it, after the rules for what comes in. */
  text: string
  /** The same with what the small models have hidden (`KINDS_TO_JUDGE`), for whether it has sense and for nothing else. */
  written: () => Promise<string>
  /** As a model reads it. */
  reads: string
  before: readonly SaidBefore[]
  policy: Pick<ContentPolicy, 'onlyTopics' | 'sense'>
  /** Left out: nobody can say it here. */
  topics?: SaysTopics | undefined
  signal?: AbortSignal | undefined
}

/** Undefined: no rule asks for anything. */
export async function tryFit({ text, written, reads, before, policy: { onlyTopics: lists, sense: rule }, topics: says, signal }: FitToTry): Promise<TriedFit | undefined> {
  if (rule === null && lists.length === 0) return undefined
  const seen = rule && judgeSense(await written(), await senseModel())
  const sense: TriedFit['sense'] = rule && seen && { sure: seen.sure, why: seen.why, least: rule.least, then: rule.then }
  const isSenseless = rule !== null && seen !== null && seen.sure >= Number(rule.least)
  if (isSenseless && rule.then !== 'note') return { agent: 'none', sense, topics: null, says: rule.then === 'refuse' ? null : whenSenseless(rule, text, before) }
  if (lists.length === 0) return { agent: 'all', sense, topics: null, says: null }

  const { topics, places } = topicsOf(lists)
  const waits = lists.some(({ away }) => away === 'wait')
  let judged: Judged | null = null
  let by: FitBy = 'program'
  if (!alwaysGoes(text, before)) {
    const said = says ? await says(topics, before, reads, signal) : { problem: 'not_here' }
    if ('problem' in said) return { agent: waits ? 'wait' : 'all', sense, topics: { is: 'unknown', by: null, sure: null, talk: null, parts: [], then: null, without: said.problem }, says: null }
    ;({ judged, by } = said)
  }
  const fits = judged === null ? TALK_FITS : decideFits(judged, lists, places)
  const held = fits.lists.map((at) => lists[at]!)
  const agent: TriedAgent = fits.then === null || fits.then === 'note' ? 'all' : fits.is === 'part' ? 'part' : 'none'
  return {
    agent,
    sense,
    topics: {
      is: fits.is, by, sure: fits.sure, talk: fits.is !== 'talk' ? null : answersQuestion(before) ? 'answer' : 'words',
      parts: judged === null ? [] : partsOf(judged, fits, topics, places), then: fits.then, without: null,
    },
    says: agent === 'all' || (agent === 'none' && fits.then === 'refuse') ? null : whenForeign(held, text, before, agent === 'part' ? 'part' : fits.then!),
  }
}

function partsOf({ parts }: Judged, { foreign, lists }: Fits, topics: readonly AllowedTopic[], places: ReadonlyArray<readonly number[]>): NonNullable<TriedFit['topics']>['parts'] {
  return parts.map((part, at) => {
    // it belongs to a topic of every list that holds something back, so only the doubt holds it back
    const isNamed = part.topics.length > 0 && lists.every((list) => part.topics.some((topic) => places[list]!.includes(topic)))
    return { topics: part.topics.map((topic) => topics[topic]!.name), called: part.called, sure: part.sure, is: !foreign.includes(at) ? 'allowed' : isNamed ? 'not_sure' : 'foreign' }
  })
}
