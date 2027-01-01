/** Which sentences of an answer have a source (SAF-5), and what opens beside the conversation for each of them. */
import type { Texts } from '../i18n/index.ts'
import { sourceName } from '../runs/source-name.ts'
import { visible } from '../ui/outside.ts'
import type { AnswerMessage, Part } from './talk.ts'

type Held = Part<'held'>
export type Sentence = Held['sentences'][number]
type Source = Part<'source'>

/** What stands beside the conversation: a source, what the person has said themselves, or a sentence that no source says. */
export type Opened =
  | (Omit<Source, 'number'> & { /** Of its sign in the text. Null: it has none. */ number: number | null; /** The passages that say the sentence, by which the page finds them in the text. */ marks?: readonly string[] })
  | { kind: 'words'; title: string; quotes: readonly string[] }
  | { kind: 'unsourced'; is: 'none' | 'unknown'; text: string; missing: readonly string[]; says: string; sources: readonly SourceOfSentence[] }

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
    const { kind, title, tool, receipt, document, number } = held.sources[at]!
    const places = [...new Set(passages.map(({ place }) => place).filter((place) => place !== ''))]
    if (kind === 'person') {
      const quotes = passages.flatMap(({ quote }) => (quote === null ? [] : [quote]))
      const name = texts.t('sentences.source.you')
      return { name, opens: quotes.length === 0 ? null : { kind: 'words', title: name, quotes } }
    }
    const name = visible(sourceName(texts, { kind, title, place: places.length === 1 ? places[0]! : '' }))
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

/** What is said below an answer about all of its sentences. */
export function heldInWords({ t }: Pick<Texts, 't'>, { claims, held, became, without }: Held): string {
  const all = claims === 0 ? t('sentences.state.nothing') : held === claims ? t('sentences.state.all') : t('sentences.state.some', { held, claims })
  return [all, became === 'let_go' && t('sentences.state.letGo'), became === 'taken_out' && t('sentences.state.takenOut'), without !== null && held < claims && t('sentences.state.without')].filter(Boolean).join(' ')
}

export const isUnsourced = ({ is }: Pick<Sentence, 'is'>): boolean => is === 'none' || is === 'unknown'
export const heldOf = ({ parts }: Pick<AnswerMessage, 'parts'>): Held | null => parts.find((part): part is Held => part.kind === 'held') ?? null
