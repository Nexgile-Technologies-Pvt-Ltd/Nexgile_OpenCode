/**
 * The card of a word, a thing or a number of the company map in a document (USE-5, docs/specs/terms.md#words-of-the-company-map): what it means, out of which sources it comes and who answers for it, its
 * value for somebody who presses, and the way to its entry. `term-marks.ts` opens it at the word and hands its element out.
 */
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { SpecMapWord } from '@nexgile/platform-client'
import { numberTargetAt } from '@nexgile/spec-model/number-targets'
import type { Term } from '@nexgile/spec-model/terms'
import { formatList } from '../../format'
import { SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { mapEntryPath } from '../paths'
import { type ProjectMapWords, wordOfTerm } from './map-words'
import { NumberValue } from './NumberValue'
import type { OpenCard } from './term-marks'

/** `number/turnover` */
const partsOf = (entry: string): { kind: string; id: string } => { const at = entry.indexOf('/'); return { kind: entry.slice(0, at), id: entry.slice(at + 1) } }
const KIND_KEYS: Readonly<Record<string, string>> = { word: 'specs.terms.map.kind.word', thing: 'specs.terms.map.kind.thing', number: 'specs.terms.map.kind.number' }

function MapWordCard({ term, word, map, sentence, orgId, orgSlug, api }: { term: Term; word: SpecMapWord; map: ProjectMapWords; sentence: Pick<OpenCard, 'text' | 'from' | 'to'>; orgId: string; orgSlug: string; api: SpecsClient }) {
  const { t } = useTranslation()
  const { kind, id } = partsOf(word.entry)
  const isOwn = term.entry !== undefined
  return (
    <div className="flex min-w-0 flex-col gap-2" data-map-word={word.entry}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 font-semibold wrap-anywhere" dir="auto">{isOwn ? term.term : word.title}</p>
        <span className="rounded-full bg-accent-tint px-2 py-0.5 text-foreground" data-map-kind={kind}>{t(KIND_KEYS[kind] ?? KIND_KEYS.word!)}</span>
      </div>
      <p className="min-w-0 whitespace-pre-line wrap-anywhere" dir="auto">{word.meaning || term.meaning}</p>
      {(word.sources.length > 0 || word.responsible !== null) && (
        <p className="min-w-0 text-muted-foreground wrap-anywhere">
          {word.sources.length > 0 && t('specs.terms.map.outOf', { sources: formatList(word.sources) })}
          {word.sources.length > 0 && word.responsible !== null && ' '}
          {word.responsible !== null && t('specs.terms.map.responsible', { name: word.responsible })}
        </p>
      )}
      {word.also.length > 0 && <p className="min-w-0 text-muted-foreground wrap-anywhere">{t('specs.terms.reading.alsoCalled', { words: word.also.join(', ') })}</p>}
      {(word.asks || map.opens) && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 pt-1">
          {word.asks ? <div className="min-w-0 flex-1 basis-40"><NumberValue key={word.entry} api={api} orgId={orgId} id={id} title={word.title} target={numberTargetAt(sentence.text, sentence.from, sentence.to)} isLarge /></div> : <span />}
          {map.opens && <ShellLink href={mapEntryPath(orgSlug, word.entry)} className={SECONDARY_BUTTON_CLASS} data-open-in-map={word.entry}>{t('specs.terms.map.open')}</ShellLink>}
        </div>
      )}
    </div>
  )
}

export function MapWordCards({ card, map, orgId, orgSlug, api = platform }: { card: OpenCard | null; map: ProjectMapWords; orgId: string; orgSlug: string; api?: SpecsClient }) {
  const word = card && wordOfTerm(card.term, map)
  return card && word ? createPortal(<MapWordCard key={`${word.entry} ${card.from} ${card.text}`} term={card.term} word={word} map={map} sentence={card} orgId={orgId} orgSlug={orgSlug} api={api} />, card.host) : null
}
