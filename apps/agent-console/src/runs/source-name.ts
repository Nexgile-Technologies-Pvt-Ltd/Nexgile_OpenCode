/** What the source of a sentence is called (SAF-5). A conversation needs this, and not the words of the story of a run, which `sentenced.ts` has. */
import type { DeedState, HeldSource } from '@nexgile/agent-runtime/contracts'
import type { SentenceLine } from '@nexgile/agent-spec/claims'
import type { TextKey, Texts } from '../i18n/index.ts'

/** The Runtime names these in English, because they have no name of their own. */
const OWN: Partial<Record<HeldSource['kind'], TextKey>> = { input: 'runs.sentences.source.input', person: 'runs.sentences.source.person', earlier: 'runs.sentences.source.earlier', memory: 'runs.sentences.source.memory' }
/** In a conversation the title is empty: what the instructions say is for whoever builds the agent. */
const INSTRUCTIONS = 'The instructions of the agent'

/** An action or a step that an answer is held against: what was done needs no more words. */
const STATES: Partial<Record<DeedState, TextKey>> = {
  failed: 'runs.sentences.source.state.failed', unknown: 'runs.sentences.source.state.unknown', approved: 'runs.sentences.source.state.approved', refused: 'runs.sentences.source.state.refused', over: 'runs.sentences.source.state.over',
  withdrawn: 'runs.sentences.source.state.withdrawn', open: 'runs.sentences.source.state.open', comes: 'runs.sentences.source.state.comes', may_come: 'runs.sentences.source.state.may_come', with_it: 'runs.sentences.source.state.with_it',
}

/** "Refund rules, page 3", "Book a refund, waits for the yes of a person" */
export function sourceName({ t }: Pick<Texts, 't'>, { kind, title, place, state }: { kind: string; title: string; place: string; state?: string | null | undefined }): string {
  const own = OWN[kind as HeldSource['kind']] ?? (kind === 'package' && (title === INSTRUCTIONS || title === '') ? 'runs.sentences.source.package' : null)
  const name = own ? t(own) : title
  const [, what, number] = /^(Page|Line) (\d+)$/.exec(place) ?? []
  const stands = STATES[state as DeedState]
  const where = stands ? t(stands) : what === undefined ? place : t(what === 'Page' ? 'runs.sentences.source.page' : 'runs.sentences.source.line', { number: number! })
  return where === '' ? name : t('runs.sentences.source.place', { title: name, place: where })
}

/** Each source of a sentence once. */
export const sourcesOf = (texts: Pick<Texts, 't'>, { by }: Pick<SentenceLine, 'by'>): string[] => [...new Set(by.map((one) => sourceName(texts, one)))]
