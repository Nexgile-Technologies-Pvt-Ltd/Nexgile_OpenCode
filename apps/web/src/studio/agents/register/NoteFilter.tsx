/** The filter of one note (BLD-3): the values that agents have there, words in it, two ends of numbers or days, and that it is empty, is there or does not fit. */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { noteFilter, noteFilterOf, type StudioNoteAsk, type StudioNoteOffer, type StudioRegistryList } from '@nexgile/platform-client'
import { useKeptAnswer, useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { Problem } from '../../changes/parts'
import { BetweenForm } from './Between'
import type { Option } from './FilterMenu'
import { askWords, noteValueWords } from './filter-words'
import { ManyMenu } from './ManyMenu'

/** After the last letter, in milliseconds. */
const PAUSE = 250

export interface NoteFilterProps {
  client: StudioClient
  orgId: string
  label: string
  offer: StudioNoteOffer
  people: StudioRegistryList['people']
  /** What the list asks of this note now, as `StudioNoteFilter`. */
  asked: readonly string[]
  onAsk(next: string[]): void
  onClose(): void
  onOutside(): void
}

export function NoteFilter({ client, orgId, label, offer, people, asked, onAsk, onClose, onOutside }: NoteFilterProps) {
  const { t } = useTranslation()
  const id = useId()
  const { note, kind } = offer
  const [words, setWords] = useState('')
  const [search, setSearch] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setSearch(words.trim()), PAUSE)
    return () => clearTimeout(timer)
  }, [words])
  const answer = useRead(useCallback((signal: AbortSignal) => client.call('studio.registry.offerValues', { params: { orgId }, query: { note, search } }, { signal }), [client, orgId, note, search]))
  const { value, error } = useKeptAnswer(answer)
  const ofNote = (ask: StudioNoteAsk): string => noteFilter(note, ask)
  // The same question can be written with the name of the note or with the id of its field
  const now = asked.map((filter) => ofNote(noteFilterOf(filter).ask))
  const between = now.map((filter) => noteFilterOf(filter).ask).find((ask) => ask.is === 'between')
  const isPair = kind === 'number' || kind === 'day'
  const typed = words.trim()
  const special: Option[] = typed !== '' ? [] : [
    { key: ofNote({ is: 'there' }), label: t('studio.registry.ask.there'), count: offer.filled }, { key: ofNote({ is: 'empty' }), label: t('studio.registry.ask.empty'), count: offer.empty },
    ...(offer.misfits > 0 || now.includes(ofNote({ is: 'misfit' })) ? [{ key: ofNote({ is: 'misfit' }), label: t('studio.registry.ask.misfit'), count: offer.misfits }] : []),
  ]
  const found: Option[] = [
    ...(kind === 'text' && typed !== '' ? [{ key: ofNote({ is: 'words', text: typed }), label: t('studio.registry.ask.words', { words: typed }) }] : []),
    ...(value?.values ?? []).map((one) => ({ key: ofNote({ is: 'exactly', text: one.value }), label: kind === 'person' ? one.label : noteValueWords(one.value, kind), count: one.count })),
  ]
  // What is chosen can be let go, also when no agent has it any more
  const gone = typed === '' ? now.filter((filter) => noteFilterOf(filter).ask.is !== 'between' && ![...special, ...found].some(({ key }) => key === filter)).map((key) => ({ key, label: askWords(t, key, offer, people) })) : []
  const menu = { id, label, chosen: new Set(now), onTake: (key: string) => onAsk(now.includes(key) ? now.filter((one) => one !== key) : [...now, key]), onClose, onOutside }
  const problem = error !== null && <div className="p-3"><Problem error={error} reading={answer.reading} onRetry={answer.again} /></div>
  if (isPair) {
    return (
      <ManyMenu {...menu} options={[...special, ...gone]}>
        <div className="border-b border-border">
          <BetweenForm
            way={kind === 'day' ? 'days' : 'number'} now={between ? [between.from, between.to] : [null, null]}
            onSet={([from, to]) => onAsk([...now.filter((filter) => noteFilterOf(filter).ask.is !== 'between'), ...((from ?? to) !== null ? [ofNote({ is: 'between', from, to })] : [])])}
          />
        </div>
      </ManyMenu>
    )
  }
  return (
    <ManyMenu
      {...menu} options={[...special, ...gone, ...found]} find={{ words, onWords: setWords, isReading: answer.reading || words.trim() !== search }}
      foot={problem || (value?.isCut ? <p className="border-t border-border px-3 py-2 text-label-sm text-secondary">{t('studio.registry.ask.cut')}</p> : null)}
    />
  )
}
