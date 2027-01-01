/** What the source of a sentence is called (SAF-5). A conversation needs this, and not the words of the story of a run, which `sentenced.ts` has. */
import type { HeldSource } from '@nexgile/agent-runtime/contracts'
import type { SentenceLine } from '@nexgile/agent-spec/claims'
import type { TextKey, Texts } from '../i18n/index.ts'

/** The Runtime names these in English, because they have no name of their own. */
const OWN: Partial<Record<HeldSource['kind'], TextKey>> = { input: 'runs.sentences.source.input', person: 'runs.sentences.source.person', earlier: 'runs.sentences.source.earlier', memory: 'runs.sentences.source.memory' }
/** In a conversation the title is empty: what the instructions say is for whoever builds the agent. */
const INSTRUCTIONS = 'The instructions of the agent'

/** "Refund rules, page 3" */
export function sourceName({ t }: Pick<Texts, 't'>, { kind, title, place }: { kind: string; title: string; place: string }): string {
  const own = OWN[kind as HeldSource['kind']] ?? (kind === 'package' && (title === INSTRUCTIONS || title === '') ? 'runs.sentences.source.package' : null)
  const name = own ? t(own) : title
  const [, what, number] = /^(Page|Line) (\d+)$/.exec(place) ?? []
  const where = what === undefined ? place : t(what === 'Page' ? 'runs.sentences.page' : 'runs.sentences.line', { number: number! })
  return where === '' ? name : t('runs.sentences.place', { title: name, place: where })
}

/** Each source of a sentence once. */
export const sourcesOf = (texts: Pick<Texts, 't'>, { by }: Pick<SentenceLine, 'by'>): string[] => [...new Set(by.map((one) => sourceName(texts, one)))]
