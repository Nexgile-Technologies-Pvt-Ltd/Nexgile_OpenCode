/** Which sentences of an answer have a source (SAF-5), and what opens beside the conversation for each of them. */
import type { Texts } from '../i18n/index.ts'
import { sourceName } from '../runs/source-name.ts'
import { isAboutAsks, isAboutWork } from '../sentences/share.ts'
import { visible } from '../ui/outside.ts'
import type { AnswerMessage, Part } from './talk.ts'

type Held = Part<'held'>
export type Sentence = Held['sentences'][number]
type Source = Part<'source'>

/** What stands beside the conversation: a source, what the person has said themselves, or a sentence that no source says. */
export type Opened =
  | (Omit<Source, 'number'> & { /** Of its sign in the text. Null: it has none. */ number: number | null; /** The passages that say the sentence, by which the page finds them in the text. */ marks?: readonly string[] })
  | { kind: 'words'; title: string; quotes: readonly string[] }
  | { kind: 'unsourced'; is: 'none' | 'unknown'; /** It says that something was done, or that somebody is going to do it. */ deed: Sentence['deed']; text: string; missing: readonly string[]; says: string; sources: readonly SourceOfSentence[] }

export interface SourceOfSentence {
  name: string
  /** Null: there is nothing to open, such as the instructions of the agent. */
  opens: Opened | null
}

/** The sources of one sentence, each once, with the places in it that belong to the sentence. */
export function sourcesOfSentence(texts: Pick<Texts, 't'>, held: Held, { by }: Pick<Sentence, 'by'>, cited: readonly Source[]): SourceOfSentence[] {
  const own = new Map<number, Held['passages'][number][]>()
  for (const number of by) {
    const passage = held.passages[number]
    if (passage && held.sources[passage.source]) own.set(passage.source, [...(own.get(passage.source) ?? []), passage])
  }
  return [...own].map(([at, passages]): SourceOfSentence => {
    const { kind, title, tool, receipt, document, number, state } = held.sources[at]!
    const places = [...new Set(passages.map(({ place }) => place).filter((place) => place !== ''))]
    if (kind === 'person') {
      const quotes = passages.flatMap(({ quote }) => (quote === null ? [] : [quote]))
      const name = texts.t('sentences.source.you')
      return { name, opens: quotes.length === 0 ? null : { kind: 'words', title: name, quotes } }
    }
    const name = visible(sourceName(texts, { kind, title, place: places.length === 1 ? places[0]! : '', state }))
    if (receipt === null) return { name, opens: null }
    const same = cited.find((one) => one.number === number) ?? cited.find((one) => one.receipt === receipt && (one.document?.page ?? null) === (document?.page ?? null))
    return {
      name,
      opens: {
        kind: 'source', number: same?.number ?? null, title, tool: tool ?? '', receipt,
        document: document ? { ...document, changedAt: same?.document?.changedAt ?? null, places } : null,
        marks: passages.map(({ mark }) => mark),
      },
    }
  })
}

/** What was asked and is not in the answer, in a few words each. */
export const leftOutOf = (held: Pick<Held, 'asked'> | null): string[] => (held?.asked ?? []).flatMap(({ is, says, quote }) => (is === 'left_out' ? [visible(says || quote)] : []))

/** What is said below an answer about all of its sentences. Empty: it says nothing of its own work, and nobody had to look at the others. */
export function heldInWords({ t }: Pick<Texts, 't'>, { claims, held, least, became, without, deeds, asks }: Held): string {
  const isOfAsks = isAboutAsks({ claims, deeds, asks })
  const isOfWork = isOfAsks || isAboutWork({ claims, least, deeds })
  if (claims === 0 && isOfWork && !isOfAsks) return ''
  const sourced = claims === 0 ? t('sentences.state.nothing') : held === claims ? t('sentences.state.all') : t('sentences.state.some', { held, claims })
  const ofWork = !deeds || deeds.said === 0 ? '' : deeds.held === deeds.said ? t('sentences.work.all') : t('sentences.work.some', { count: deeds.said, held: deeds.held })
  const ofAsks = asks === undefined || asks?.asked === 0 ? '' : asks === null ? t('sentences.asked.nobody') : asks.answered === asks.asked ? t('sentences.asked.all') : t('sentences.asked.some', { count: asks.asked, answered: asks.answered })
  return [
    !isOfWork && sourced, ofWork, ofAsks, became === 'let_go' && t('sentences.state.letGo'), became === 'taken_out' && t(isOfAsks ? 'sentences.asked.takenOut' : isOfWork ? 'sentences.work.takenOut' : 'sentences.state.takenOut'),
    without !== null && held < claims && t('sentences.state.without'),
  ].filter(Boolean).join(' ')
}

export const isUnsourced = ({ is }: Pick<Sentence, 'is'>): boolean => is === 'none' || is === 'unknown'
export const heldOf = ({ parts }: Pick<AnswerMessage, 'parts'>): Held | null => parts.find((part): part is Held => part.kind === 'held') ?? null
