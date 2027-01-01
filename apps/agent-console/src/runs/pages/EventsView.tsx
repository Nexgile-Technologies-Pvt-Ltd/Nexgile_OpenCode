/** The third depth: every event as it stands in the record, with what went in and came out, the models and their tokens. */
import { useEffect, useState } from 'react'
import { usePageSearch } from '@nexgile/ui/page-search'
import { GivenFiles } from '../../inbox/pages/GivenFiles.tsx'
import { useTexts } from '../../state/console.tsx'
import type { RunIndex } from '../run-index.ts'
import { sentenceOf } from '../sentence.ts'
import type { RunEventView } from '../types.ts'
import type { Words } from '../words.ts'
import { ButtonLink } from '../../ui/Button.tsx'
import { sizeOf } from '../../ui/size.ts'
import { LongList } from './LongList.tsx'
import { useWanted } from './StoryView.tsx'

/** `fileOf`: the address of one event with all of its values, by its number. `run`: its number stands in the name of that file. `wanted`: the number of the one that somebody was sent to. */
export function EventsView({ events, run, index, words, fileOf, wanted }: { events: readonly RunEventView[]; run: string; index: RunIndex; words: Words; fileOf: (number: number) => string; wanted?: number }) {
  return (
    <LongList items={events} keyOf={({ number }) => number} upTo={wanted === undefined ? 0 : events.findIndex(({ number }) => number === wanted) + 1} className="max-w-5xl divide-y divide-subtle rounded-lg border bg-paper">
      {(view) => (
        <li className="list-none">
          <Event view={view} isWanted={view.number === wanted} file={fileOf(view.number)} fileName={`run-${run}-event-${view.number}.json`} text={sentenceOf(view, index, words).text} at={words.times.moment(view.at)} accessKey={view.actor.kind === 'agent' && view.actor.key !== undefined ? words.accessKey(view.actor.key) : null} />
        </li>
      )}
    </LongList>
  )
}

/** `accessKey`: the name of the key of the call, for an event of an agent of another kit. */
function Event({ view, isWanted, file, fileName, text, at, accessKey }: { view: RunEventView; isWanted: boolean; file: string; fileName: string; text: string; at: string; accessKey: string | null }) {
  const { t, language } = useTexts()
  const [isOpen, setOpen] = useState(isWanted)
  // the browser opens a fold by itself when its search finds something in it
  const isSearched = usePageSearch()
  const box = useWanted<HTMLElement>(isWanted)
  useEffect(() => {
    if (isWanted) setOpen(true)
  }, [isWanted])
  const { number, actor, event, values, bytes = 0 } = view
  const isThere = isOpen || isSearched
  const whole = isThere ? JSON.stringify(event, null, 2) : ''
  return (
    <details open={isOpen} onToggle={(browserEvent) => setOpen(browserEvent.currentTarget.open)}>
      <summary ref={box} {...(isWanted && { 'data-wanted': number })} className={`flex cursor-pointer flex-wrap gap-x-3 px-4 py-2 text-label ${isWanted ? 'bg-fill-selected' : 'hover:bg-fill-hover'}`}>
        <span className="text-secondary tabular-nums">{number}</span>
        <time dateTime={view.at} className="text-secondary tabular-nums">
          {at}
        </time>
        <span className="min-w-0 flex-1 basis-64 break-words">{text}</span>
        <code className="font-mono text-mono-ui text-secondary">{event.type === 'newer' ? event.wrote.type : event.type}</code>
      </summary>
      {isThere && (
        <div className="px-4 pb-3 text-label">
          <p className="text-secondary">
            {t('runs.event.by', { actor: actor.kind === 'system' ? 'system' : `${actor.kind} ${actor.id}` })}
            {actor.kind === 'agent' && actor.calledBy !== undefined && ` · ${t('runs.event.askedBy', { agent: actor.calledBy })}`}
            {accessKey !== null && ` · ${t('runs.event.withKey', { key: accessKey })}`}
            {values !== 'shown' && ` · ${t(`runs.values.${values}`, { size: sizeOf(language, bytes) })}`}
          </p>
          {values === 'too_large' && (
            // a browser stands still for seconds over so much text, and nobody reads it there
            <ButtonLink href={file} download={fileName} className="mt-2">
              {t('runs.values.file')}
            </ButtonLink>
          )}
          <pre tabIndex={0} aria-label={t('runs.event.whole')} className="mt-1 max-h-96 overflow-auto rounded-md bg-sunken p-3 font-mono text-mono-ui whitespace-pre-wrap">
            {whole}
          </pre>
          <GivenFiles text={whole} />
        </div>
      )}
    </details>
  )
}
